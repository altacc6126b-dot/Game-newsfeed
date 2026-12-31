// Stress test for the AI newsfeed against a running server.
// Usage: BASE=http://localhost:3000 node qa/ai-stress.mjs
// Works against the Node server and the live Worker (both feeds must be up).
const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/+$/, "");
const out = [];
const ok = (name, cond, extra = "") => out.push((cond ? "PASS " : "FAIL ") + name + (extra ? " :: " + extra : ""));
const t = () => performance.now();
const ms = (a) => Math.round(t() - a);

async function get(path, opts = {}) {
  const res = await fetch(BASE + path, opts);
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, type: res.headers.get("content-type") || "", buf, bytes: buf.byteLength };
}
async function getJson(path, opts) {
  const r = await get(path, opts);
  let j = null;
  try { j = JSON.parse(r.buf.toString("utf8")); } catch { /* keep null */ }
  return { ...r, json: j };
}

let t0 = t();
const cold = await getJson("/api/news?feed=ai");
ok("ai news 200", cold.status === 200, "ms=" + ms(t0) + " bytes=" + cold.bytes + " items=" + (cold.json?.items || []).length);
const ai = cold.json || {};
const items = ai.items || [];
const failed = (ai.sources || []).filter((s) => !s.ok);
ok("ai sources all ok", (ai.sources || []).length === 26 && failed.length === 0, "n=" + (ai.sources || []).length + " failed=" + failed.map((s) => s.name).join(",") );
ok("ai items enough", items.length >= 30, "items=" + items.length);
ok("ai feed light", cold.bytes < 120 * 1024, cold.bytes + "B");
ok("ai hidden non-AI counted", Number.isFinite(ai.hiddenNotAi) && ai.hiddenNotAi > 0, "hiddenNotAi=" + ai.hiddenNotAi);

// Warm cached reads in parallel.
t0 = t();
const cachedRuns = await Promise.all(Array.from({ length: 20 }, () => getJson("/api/news?feed=ai")));
const cachedOk = cachedRuns.every((r) => r.status === 200 && (r.json?.items || []).length === items.length);
ok("20 parallel cached news", cachedOk, "ms=" + ms(t0) + " avg=" + Math.round(ms(t0) / 20) + "ms");

// Parallel forced refreshes must all answer, not crash.
t0 = t();
const refreshRuns = await Promise.all(Array.from({ length: 3 }, () => getJson("/api/news?feed=ai&refresh=1")));
ok("3 parallel refresh=1", refreshRuns.every((r) => r.status === 200 && (r.json?.items || []).length > 0), "ms=" + ms(t0) + " items=" + refreshRuns.map((r) => r.json?.items?.length).join("/"));

// Abort requests in the middle, then a normal request must still work.
{
  const ctls = [];
  const aborted = Array.from({ length: 5 }, () => {
    const ctl = new AbortController();
    ctls.push(ctl);
    return getJson("/api/news?feed=ai&refresh=1", { signal: ctl.signal }).catch(() => null);
  });
  await new Promise((r) => setTimeout(r, 60));
  ctls.forEach((c) => c.abort());
  await Promise.all(aborted);
  const after = await getJson("/api/news?feed=ai");
  ok("normal news after aborted refreshes", after.status === 200 && (after.json?.items || []).length > 0, "items=" + (after.json?.items || []).length);
}

// Parallel articles: newest mix, including short ones that need the reader chain.
{
  const picks = [];
  const seen = new Set();
  for (const it of items) {
    if (it.kind === "deal" || seen.has(it.source)) continue;
    seen.add(it.source);
    picks.push(it);
    if (picks.length >= 10) break;
  }
  const times = [];
  const bad = [];
  for (let i = 0; i < picks.length; i += 4) {
    const batch = picks.slice(i, i + 4);
    const res = await Promise.all(batch.map(async (it) => {
      const s = t();
      const r = await getJson("/api/article?id=" + encodeURIComponent(it.id));
      return { it, r, ms: ms(s) };
    }));
    for (const x of res) {
      times.push(x.ms);
      const j = x.r.json || {};
      const realFull = !j.full || (j.content || "").length >= 150;
      if (x.r.status !== 200 || typeof j.content !== "string" || !realFull || x.ms > 12000) {
        bad.push(x.it.source + ":" + x.it.id + " status=" + x.r.status + " ms=" + x.ms + " full=" + j.full + " len=" + (j.content || "").length);
      }
    }
  }
  ok("10 parallel ai articles (batches of 4)", bad.length === 0, "max=" + Math.max(...times) + "ms avg=" + Math.round(times.reduce((a, b) => a + b, 0) / Math.max(1, times.length)) + "ms" + (bad.length ? " bad=" + bad.slice(0, 2).join(" | ") : ""));
}

// Parallel images from the AI allow-list.
{
  const imgs = items.filter((i) => i.image).slice(0, 6);
  const runs = await Promise.all(imgs.map((it) => get("/api/img?u=" + encodeURIComponent(it.image) + "&w=600&id=" + encodeURIComponent(it.id))));
  const good = runs.filter((r) => r.status === 200 && /^image\//.test(r.type) && r.bytes > 500).length;
  ok("6 parallel ai images resized", runs.length > 0 && good === runs.length, good + "/" + runs.length + " bytes=" + runs.map((r) => r.bytes).join("/"));
  const full = await get("/api/img?u=" + encodeURIComponent(imgs[0].image));
  ok("ai image full copy", full.status === 200 && /^image\//.test(full.type), full.status + " " + full.bytes + "B");
}

// Edge cases stay safe.
ok("article bad id 404", (await get("/api/article?id=nope")).status === 404);
ok("img not in feed 404", (await get("/api/img?u=" + encodeURIComponent("https://example.com/x.jpg"))).status === 404);
ok("img bad scheme 404", (await get("/api/img?u=" + encodeURIComponent("file:///etc/passwd"))).status === 404);
{
  const r = await Promise.all([
    fetch(BASE + "/api/news?feed=ai", { method: "POST" }),
    fetch(BASE + "/api/article", { method: "POST" })
  ]);
  ok("POST 405 on ai routes", r.every((x) => x.status === 405), r.map((x) => x.status).join("/"));
}
{
  const game = await getJson("/api/news");
  ok("game feed still works", game.status === 200 && (game.json?.items || []).length > 0 && game.json.sources.some((s) => s.name === "IGN"), "items=" + (game.json?.items || []).length);
  const fallback = await getJson("/api/news?feed=zzz");
  ok("bad feed param gives game", fallback.status === 200 && fallback.json.sources.some((s) => s.name === "IGN"));
}

// Health shows both feeds.
{
  const h = await getJson("/api/health");
  const j = h.json || {};
  ok("health 200 both feeds ok", h.status === 200 && j.ok === true && j.feeds?.ai?.ok === true && j.feeds?.game?.ok === true, "game=" + j.feeds?.game?.stories + " ai=" + j.feeds?.ai?.stories + " failed=" + (j.failed || []).join(","));
}

console.log(out.join("\n"));
console.log(out.some((l) => l.startsWith("FAIL")) ? "RESULT: FAIL" : "RESULT: PASS");
