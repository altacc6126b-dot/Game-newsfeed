// Local tests for site/worker.js in Node (fake ASSETS, real network).
import worker from "../site/worker.js";

const realFetch = globalThis.fetch;
const calls = [];
const hookCalls = [];
let failFeeds = false;
globalThis.fetch = async (input, init) => {
  const u = typeof input === "string" ? input : input.url;
  calls.push(u);
  if (u.startsWith("https://hooks.example.test/")) {
    hookCalls.push(init && init.body);
    return new Response("ok", { status: 200 });
  }
  if (failFeeds && /feed|rss|\/free\b|freebies/.test(u)) throw new Error("simulated feed outage");
  return realFetch(input, init);
};

const env = {
  ASSETS: {
    fetch: async (req) => new Response("ASSET:" + new URL(req.url).pathname, { status: 200, headers: { "content-type": "text/plain" } })
  }
};
const base = "https://daily-game-feed-r1x0lt-preview.freebuff.site";
async function req(path, method = "GET") {
  return worker.fetch(new Request(base + path, { method }), env);
}
const out = [];
const ok = (name, cond, extra = "") => { out.push((cond ? "PASS " : "FAIL ") + name + (extra ? " :: " + extra : "")); };

const t0 = Date.now();
const rNews = await req("/api/news");
const news = await rNews.json();
ok("news 200", rNews.status === 200, "t=" + (Date.now() - t0) + "ms items=" + (news.items || []).length);
ok("news cache-control no-store", (rNews.headers.get("cache-control") || "") === "no-store");
const items = news.items || [];
ok("items present", items.length > 0, "n=" + items.length);
ok("all links http(s)", items.every((i) => /^https?:\/\//i.test(i.link)));
ok("all tags arrays", items.every((i) => Array.isArray(i.tags) && i.tags.length > 0));
ok("unique ids", new Set(items.map((i) => i.id)).size === items.length);
ok("sources 15", Array.isArray(news.sources) && news.sources.length === 15, "ok=" + news.sources.filter((s) => s.ok).length);
ok("hidden counts numeric", Number.isFinite(news.hiddenSwitch2) && Number.isFinite(news.hiddenSports), news.hiddenSwitch2 + "/" + news.hiddenSports);

// second news call must be served from memory (no new feed fetches)
const before = calls.length;
const rNews2 = await req("/api/news");
await rNews2.text();
ok("news cached (no upstream)", calls.length === before, "new calls=" + (calls.length - before));

// Concurrent article requests for one short story must all answer cleanly.
const shortItem = items.find((i) => !i.full && i.kind !== "deal") || items.find((i) => !i.full);
const link = shortItem.link;
const [a1, a2] = await Promise.all([
  req("/api/article?id=" + encodeURIComponent(shortItem.id)),
  req("/api/article?id=" + encodeURIComponent(shortItem.id))
]);
const j1 = await a1.json(); const j2 = await a2.json();
ok("article 200 both", a1.status === 200 && a2.status === 200, "id=" + shortItem.id);
ok("article both same full flag", j1.full === j2.full && j1.ok === true, "len=" + (j1.content || "").length + " full=" + j1.full + " ok=" + j1.ok);
ok("article full means real text", !j1.full || (j1.content || "").length >= 150, "full=" + j1.full + " len=" + (j1.content || "").length);

// A client that walks away in the middle of a request must not poison later ones.
{
  const item = items.find((i) => !i.full && i.kind !== "deal" && i.id !== shortItem.id);
  const ctl = new AbortController();
  const reqObj = new Request(base + "/api/article?id=" + encodeURIComponent(item.id), { signal: ctl.signal });
  const p = worker.fetch(reqObj, env).catch(() => "aborted");
  setTimeout(() => ctl.abort(), 50);
  await p;
  const t = Date.now();
  const r = await req("/api/article?id=" + encodeURIComponent(item.id));
  const j = await r.json();
  ok("request after abort still works", r.status === 200 && typeof j.content === "string", "ms=" + (Date.now() - t));
}

// If every feed fails, the last good feed stays (no empty feed, no 500).
failFeeds = true;
try {
  const r = await req("/api/news?refresh=1");
  const j = await r.json();
  ok("feed outage keeps last good feed", r.status === 200 && j.items && j.items.length === items.length, "status=" + r.status + " items=" + (j.items ? j.items.length : 0));
} finally {
  failFeeds = false;
}

// Health route uses the cached feed and never waits for a refresh.
const rHealth = await req("/api/health");
const jHealth = await rHealth.json();
ok("health 200 ok", rHealth.status === 200 && jHealth.ok === true && Array.isArray(jHealth.sources), "stories=" + jHealth.stories);

// Daily scheduled check: quiet when feeds work, alerts + fails when feeds are down.
{
  const beforeHooks = hookCalls.length;
  await worker.scheduled({}, { ALERT_WEBHOOK_URL: "https://hooks.example.test/alert" });
  ok("scheduled quiet when feeds work", hookCalls.length === beforeHooks);
  failFeeds = true;
  let threw = false;
  try {
    await worker.scheduled({}, { ALERT_WEBHOOK_URL: "https://hooks.example.test/alert" });
  } catch (e) {
    threw = true;
  } finally {
    failFeeds = false;
  }
  ok(
    "scheduled alerts on feed failure",
    threw && hookCalls.length === beforeHooks + 1 && /Feed failed/.test(String(hookCalls[hookCalls.length - 1])),
    "hooks=" + (hookCalls.length - beforeHooks)
  );
}

// Bad id, bad route, POST
ok("article bad id 404", (await req("/api/article?id=nope")).status === 404);
ok("unknown api 404", (await req("/api/zzz")).status === 404);
ok("POST 405", (await req("/api/news", "POST")).status === 405);
ok("POST article 405", (await req("/api/article", "POST")).status === 405);

// Image proxy
const imgUrl = items.find((i) => i.image)?.image;
const rBad = await req("/api/img?u=" + encodeURIComponent("https://example.com/a.jpg"));
ok("img not allowed 404", rBad.status === 404);
const rBad2 = await req("/api/img?u=" + encodeURIComponent("file:///etc/passwd"));
ok("img bad scheme 404", rBad2.status === 404);
const rGood = await req("/api/img?u=" + encodeURIComponent(imgUrl));
const ct = rGood.headers.get("content-type") || "";
const bytes = (await rGood.arrayBuffer()).byteLength;
ok("img allowed 200", rGood.status === 200 && ct.startsWith("image/") && bytes > 1000, ct + " " + bytes + "B " + imgUrl.slice(0, 60));

// Static goes to ASSETS
const rAsset = await req("/style.css");
const assetText = await rAsset.text();
ok("asset passthrough", rAsset.status === 200 && assetText === "ASSET:/style.css", assetText);

console.log(out.join("\n"));
console.log(out.some((l) => l.startsWith("FAIL")) ? "RESULT: FAIL" : "RESULT: PASS");
