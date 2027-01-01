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

// 5. Partial feeds are served stale for up to an hour while a background
//    refresh retries. Offline: a fresh Worker instance, fake caches and fake
//    feed fetches; no live network.
{
  const { default: staleWorker } = await import("../site/worker.js?partial-stale-test");
  const realFetch = globalThis.fetch;
  const hadCaches = Object.prototype.hasOwnProperty.call(globalThis, "caches");
  const savedCaches = globalThis.caches;
  const feedKey = "https://daily-game-feed.internal/news:game";
  const store = new Map();
  let feedPut = null;
  let fetchGate = null;
  let gate1 = null;
  let gate2 = null;
  const feedCalls = [];

  const deferred = () => {
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    return { promise, resolve };
  };
  const settleWithin = async (promise, ms) => {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true }), ms);
    });
    const result = await Promise.race([promise.then((value) => ({ value })), timeout]);
    clearTimeout(timer);
    return result;
  };
  const ctxOf = () => {
    const tasks = [];
    return { tasks, waitUntil(promise) { tasks.push(promise); } };
  };

  const fakeCache = {
    async match(key) {
      const hit = store.get(String(key));
      return hit ? hit.clone() : undefined;
    },
    async put(key, res) {
      const body = await res.clone().text();
      if (String(key) === feedKey) {
        const cc = res.headers.get("cache-control") || "";
        let partial = null;
        try { partial = JSON.parse(body).partial; } catch { /* keep null */ }
        feedPut = { cc, partial };
      }
      store.set(String(key), new Response(body, { headers: res.headers }));
    }
  };
  globalThis.caches = { default: fakeCache };
  globalThis.fetch = async (input) => {
    const u = typeof input === "string" ? input : input.url;
    feedCalls.push(u);
    if (fetchGate) await fetchGate;
    // One source fails, so the refreshed feed stays partial.
    if (u === "https://rpgamer.com/feed/") throw new Error("simulated feed outage");
    const n = feedCalls.length;
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>Test</title><item><title>Refreshed story ${n}</title><link>https://example.test/refreshed-${n}</link><pubDate>${new Date().toUTCString()}</pubDate><description>Refreshed summary ${n}</description></item></channel></rss>`;
    return new Response(xml, { status: 200, headers: { "content-type": "application/rss+xml" } });
  };

  try {
    const now = Date.now();
    const partialEdge = {
      generatedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      items: [{
        id: "stale-edge-1",
        title: "Stale edge story",
        link: "https://example.test/stale-edge-1",
        source: "Test",
        kind: "news",
        date: new Date(now).toISOString(),
        summary: "Stale summary",
        tags: ["news"],
        content: ""
      }],
      hiddenSwitch2: 0,
      hiddenSports: 0,
      hiddenNotAi: 0,
      partial: true,
      sources: [{ name: "Test", count: 1, ok: false, error: "simulated" }]
    };
    store.set(feedKey, new Response(JSON.stringify(partialEdge), { headers: { "Content-Type": "application/json" } }));

    // (a) A partial edge copy older than 2 minutes is served at once, and
    // (b) the stale answer starts a background refresh.
    gate1 = deferred();
    fetchGate = gate1.promise;
    const ctx1 = ctxOf();
    const before = feedCalls.length;
    const first = await settleWithin(staleWorker.fetch(new Request("https://daily.test/api/news"), {}, ctx1), 500);
    ok("partial edge feed served immediately", !first.timedOut && first.value.status === 200, first.timedOut ? "timed out" : "");
    if (!first.timedOut) {
      const firstBody = await first.value.json();
      ok(
        "partial edge feed keeps partial flag",
        firstBody.partial === true && firstBody.items.length === 1 && firstBody.items[0].id === "stale-edge-1",
        `partial=${firstBody.partial} items=${firstBody.items.length}`
      );
    }
    ok(
      "partial edge stale serve starts a background refresh",
      feedCalls.length > before && ctx1.tasks.length === 1,
      `fetches=${feedCalls.length - before} tasks=${ctx1.tasks.length}`
    );

    // The same stale feed is now in memory. While the background refresh is
    // still running, a second stale request is served at once and must not
    // start a duplicate refresh.
    const callsBeforeSecond = feedCalls.length;
    const second = await settleWithin(staleWorker.fetch(new Request("https://daily.test/api/news"), {}, ctx1), 500);
    ok("partial memory feed served immediately while refreshing", !second.timedOut && second.value.status === 200, second.timedOut ? "timed out" : "");
    ok(
      "no duplicate background refresh while refreshing",
      feedCalls.length === callsBeforeSecond && ctx1.tasks.length === 1,
      `newFetches=${feedCalls.length - callsBeforeSecond} tasks=${ctx1.tasks.length}`
    );

    // Let the background refresh finish. The partial result must be stored in
    // the edge cache with the full 1-hour lifetime.
    gate1.resolve();
    gate1 = null;
    fetchGate = null;
    await Promise.allSettled(ctx1.tasks);
    ok(
      "partial feed edge copy stored for the full hour",
      !!feedPut && feedPut.partial === true && /max-age=3600/.test(feedPut.cc),
      feedPut ? feedPut.cc + " partial=" + feedPut.partial : "no feed put"
    );

    // (c) ?refresh=1 waits for a fresh refresh instead of returning the cache.
    gate2 = deferred();
    fetchGate = gate2.promise;
    const ctx2 = ctxOf();
    const beforeForce = feedCalls.length;
    let forceDone = false;
    const forcePromise = staleWorker.fetch(new Request("https://daily.test/api/news?refresh=1"), {}, ctx2).then((res) => {
      forceDone = true;
      return res;
    });
    await new Promise((r) => setTimeout(r, 100));
    ok(
      "?refresh=1 waits for the refresh",
      !forceDone && feedCalls.length > beforeForce && ctx2.tasks.length === 0,
      `done=${forceDone} fetches=${feedCalls.length - beforeForce} tasks=${ctx2.tasks.length}`
    );
    gate2.resolve();
    gate2 = null;
    fetchGate = null;
    const forceRes = await forcePromise;
    const forceBody = await forceRes.json();
    ok(
      "?refresh=1 returns the refreshed feed",
      forceRes.status === 200 && forceBody.items.length > 0 && forceBody.generatedAt > partialEdge.generatedAt,
      `items=${forceBody.items.length} partial=${forceBody.partial}`
    );
    await Promise.allSettled(ctx2.tasks);
  } finally {
    if (gate1) gate1.resolve();
    if (gate2) gate2.resolve();
    fetchGate = null;
    globalThis.fetch = realFetch;
    if (hadCaches) globalThis.caches = savedCaches;
    else delete globalThis.caches;
  }
}

console.log(out.join("\n"));
console.log(out.some((l) => l.startsWith("FAIL")) ? "RESULT: FAIL" : "RESULT: PASS");
