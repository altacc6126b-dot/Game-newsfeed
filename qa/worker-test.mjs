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
ok("sources 18", Array.isArray(news.sources) && news.sources.length === 18, "ok=" + news.sources.filter((s) => s.ok).length);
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

// AI newsfeed: own sources, own tags, own cache.
const rAi = await req("/api/news?feed=ai");
const ai = await rAi.json();
const aiItems = ai.items || [];
ok("ai news 200", rAi.status === 200, "items=" + aiItems.length + " sources=" + (ai.sources || []).length);
ok("ai sources 26 all ok", Array.isArray(ai.sources) && ai.sources.length === 26 && ai.sources.every((s) => s.ok), "failed=" + (ai.sources || []).filter((s) => !s.ok).map((s) => s.name).join(","));
ok("ai items present", aiItems.length >= 20, "n=" + aiItems.length);
ok("ai all links http(s)", aiItems.every((i) => /^https?:\/\//i.test(i.link)));
ok("ai unique ids", new Set(aiItems.map((i) => i.id)).size === aiItems.length);
ok("ai tags ai only", aiItems.every((i) => Array.isArray(i.tags) && i.tags.length > 0 && i.tags.every((t) => ["cheap", "pricing", "agents", "apps"].includes(t))));
{
  const tagCount = { cheap: 0, pricing: 0, agents: 0, apps: 0 };
  for (const it of aiItems) for (const t of it.tags) tagCount[t] = (tagCount[t] || 0) + 1;
  ok("ai covers 4 topics", Object.values(tagCount).every((n) => n > 0), JSON.stringify(tagCount));
}
{
  const AI_RE = new RegExp(["\\bai\\b", "\\ba\\.i\\.", "artificial intelligence", "world models?", "\\bllms?\\b", "\\bgpt[\\w.-]*\\b", "chatgpt", "openai", "claude", "anthropic", "gemini", "deepseek", "qwen", "llama", "mistral", "grok", "copilot", "cursor", "windsurf", "aider", "cline", "openhands", "codex", "coding agents?", "vibe coding", "agent harness", "ai agents?", "open[- ]weights?", "hugging face", "model context protocol", "\\bmcp\\b", "prompt engineering", "freebuff"].join("|"), "i");
  const notAi = aiItems.filter((i) => !AI_RE.test((i.title || "") + "\n" + (i.summary || "")));
  ok("ai items all about AI", notAi.length === 0, notAi.slice(0, 3).map((i) => i.title).join(" | "));
  ok("ai only filter drops non-AI", /^\d+$/.test(String(ai.hiddenNotAi)) && ai.hiddenNotAi !== 0, "hiddenNotAi=" + ai.hiddenNotAi);
}
ok("ai feed light (no article text)", aiItems.every((i) => i.content === ""));
{
  const beforeAi = calls.length;
  const rAi2 = await req("/api/news?feed=ai");
  await rAi2.text();
  ok("ai news cached (no upstream)", calls.length === beforeAi, "new calls=" + (calls.length - beforeAi));
}
{
  const aiShort = aiItems.find((i) => !i.full && i.kind !== "deal") || aiItems.find((i) => !i.full) || aiItems[0];
  const r = await req("/api/article?id=" + encodeURIComponent(aiShort.id));
  const j = await r.json();
  ok("ai article 200", r.status === 200 && typeof j.content === "string", "len=" + (j.content || "").length + " full=" + j.full);
  ok("ai article full means real text", !j.full || (j.content || "").length >= 150, "full=" + j.full + " len=" + (j.content || "").length);
  const aiImg = aiItems.find((i) => i.image)?.image;
  if (aiImg) {
    const ri = await req("/api/img?u=" + encodeURIComponent(aiImg) + "&w=600");
    const ict = ri.headers.get("content-type") || "";
    const ibytes = (await ri.arrayBuffer()).byteLength;
    ok("ai img allowed 200", ri.status === 200 && ict.startsWith("image/") && ibytes > 500, ict + " " + ibytes + "B");
  } else {
    ok("ai img allowed 200", false, "ai feed has no image");
  }
}
ok("ai bad feed param falls back to game", await (async () => { const r = await req("/api/news?feed=zzz"); const j = await r.json(); return r.status === 200 && j.sources && j.sources.some((s) => s.name === "IGN"); })());

// Health route uses the cached feeds and never waits for a refresh.
const rHealth = await req("/api/health");
const jHealth = await rHealth.json();
ok("health 200 ok", rHealth.status === 200 && jHealth.ok === true && Array.isArray(jHealth.sources), "stories=" + jHealth.stories);
ok("health both feeds ok", jHealth.feeds && jHealth.feeds.game && jHealth.feeds.ai && jHealth.feeds.game.ok === true && jHealth.feeds.ai.ok === true, "game=" + jHealth.feeds?.game?.stories + " ai=" + jHealth.feeds?.ai?.stories);
ok("health sources tagged per feed", jHealth.sources.filter((s) => s.feed === "game").length === 18 && jHealth.sources.filter((s) => s.feed === "ai").length === 26);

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
