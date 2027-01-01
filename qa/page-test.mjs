// Offline tests for the Worker page/asset path and the warm cron branch.
// No live network is used: ASSETS and fetch are fake.
import worker from "../site/worker.js";

const out = [];
const ok = (name, cond, extra = "") => {
  out.push((cond ? "PASS " : "FAIL ") + name + (extra ? " :: " + extra : ""));
  if (!cond) process.exitCode = 1;
};

const indexHtml = `<!DOCTYPE html>
<html lang="en"><head>
<link rel="preload" href="/style.css" as="style" />
<link rel="stylesheet" href="/style.css" />
</head><body><div id="app">starter</div><script src="/app.js" defer></script></body></html>`;
const styleCss = "body {\n  color: red;\n}\n";
const appJs = "// comment\n(  function () {\n    console.log('min');\n  } )();\n";

// 1. Page request starts the CSS asset fetch together with the page fetch.
{
  let pageStarted = false;
  let cssStarted = false;
  let releasePage, releaseCss;
  const pageGate = new Promise((r) => { releasePage = r; });
  const cssGate = new Promise((r) => { releaseCss = r; });
  const env = {
    ASSETS: {
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/") {
          pageStarted = true;
          return pageGate;
        }
        if (path === "/style.css") {
          cssStarted = true;
          return cssGate;
        }
        return Promise.resolve(new Response("missing", { status: 404 }));
      }
    }
  };
  const pending = worker.fetch(new Request("https://daily.test/"), env);
  await new Promise((r) => setTimeout(r, 40));
  ok("page and CSS asset fetches start in parallel", pageStarted && cssStarted, `page=${pageStarted} css=${cssStarted}`);
  releasePage(new Response(indexHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate" } }));
  releaseCss(new Response(styleCss, { status: 200, headers: { "content-type": "text/css" } }));
  const res = await pending;
  const html = await res.text();
  ok("page 200 HTML", res.status === 200 && (res.headers.get("content-type") || "").includes("text/html"));
  ok("CSS is inlined", html.includes("<style>") && html.includes("color: red") && !html.includes('href="/style.css"'));
  const link = res.headers.get("link") || "";
  ok("page preloads app.js and /api/news", link.includes("</app.js>") && link.includes("</api/news>"), link);
  ok("page does not preload style.css", !link.includes("style.css"), link);
  ok("page has ETag", !!res.headers.get("etag"));
}

// 2. Conditional page request returns 304 and reuses the same ETag.
{
  let calls = 0;
  const env = {
    ASSETS: {
      async fetch(req) {
        calls++;
        const path = new URL(req.url).pathname;
        if (path === "/") return new Response(indexHtml, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0, must-revalidate" } });
        if (path === "/style.css") return new Response(styleCss, { status: 200, headers: { "content-type": "text/css" } });
        return new Response("missing", { status: 404 });
      }
    }
  };
  const first = await worker.fetch(new Request("https://daily.test/"), env);
  await first.text();
  const etag = first.headers.get("etag");
  const second = await worker.fetch(new Request("https://daily.test/", { headers: { "if-none-match": etag } }), env);
  ok("conditional page 304", second.status === 304 && second.headers.get("etag") === etag, `status=${second.status} calls=${calls}`);
}

// 3. Script minification and conditional script request.
{
  const env = {
    ASSETS: {
      async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/app.js") return new Response(appJs, { status: 200, headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=60, stale-while-revalidate=604800" } });
        return new Response("missing", { status: 404 });
      }
    }
  };
  const first = await worker.fetch(new Request("https://daily.test/app.js"), env);
  const text = await first.text();
  const etag = first.headers.get("etag");
  ok("app.js minified and safe", first.status === 200 && !text.includes("// comment") && text.includes("console.log"), text.length + "B");
  const second = await worker.fetch(new Request("https://daily.test/app.js", { headers: { "if-none-match": etag } }), env);
  ok("conditional app.js 304", second.status === 304 && second.headers.get("etag") === etag, `status=${second.status}`);
}

// 4. Warm cron refreshes one feed per invocation (18 gaming / 22 AI) instead
//    of running the daily health check for both feeds.
{
  const realFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (input) => {
    const u = typeof input === "string" ? input : input.url;
    fetched.push(u);
    const n = fetched.length;
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><item><title>Story ${n}</title><link>https://example.test/${n}</link><pubDate>${new Date().toUTCString()}</pubDate><description>Test summary ${n}</description></item></channel></rss>`;
    return new Response(xml, { status: 200, headers: { "content-type": "application/rss+xml" } });
  };
  try {
    const ctx = { waitUntil() {} };
    await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.UTC(2027, 0, 1, 0, 0) }, {}, ctx);
    const gameCalls = fetched.length;
    await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.UTC(2027, 0, 1, 0, 30) }, {}, ctx);
    const aiCalls = fetched.length - gameCalls;
    ok("warm cron Gaming fetches 18 feeds", gameCalls === 18, "calls=" + gameCalls);
    ok("warm cron AI fetches 22 feeds", aiCalls === 22, "calls=" + aiCalls);
    const cachedRes = await worker.fetch(new Request("https://daily.test/api/news"), {}, ctx);
    const cached = await cachedRes.json();
    ok("light feed keeps the partial flag", cachedRes.status === 200 && cached.partial === false && cached.items.length > 0, `items=${cached.items.length} partial=${cached.partial}`);
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log(out.join("\n"));
console.log(out.some((l) => l.startsWith("FAIL")) ? "RESULT: FAIL" : "RESULT: PASS");
