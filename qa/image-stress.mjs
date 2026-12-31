// Image load stress test for the live site (or BASE env).
const BASE = process.env.BASE || "https://game-newsfeed.jisoobabi.workers.dev";
const W = process.env.W || "600";

function stats(arr) {
  if (!arr.length) return "n=0";
  const s = arr.slice().sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return `n=${s.length} min=${s[0].toFixed(0)} p50=${s[Math.floor(s.length / 2)].toFixed(0)} p95=${s[Math.min(s.length - 1, Math.floor(s.length * 0.95))].toFixed(0)} max=${s[s.length - 1].toFixed(0)} avg=${(sum / s.length).toFixed(0)}`;
}

async function timed(u) {
  const t0 = performance.now();
  try {
    const res = await fetch(u);
    const buf = await res.arrayBuffer();
    return { ms: performance.now() - t0, ok: res.ok, status: res.status, bytes: buf.byteLength, type: res.headers.get("content-type") || "", cc: res.headers.get("cache-control") || "" };
  } catch (e) {
    return { ms: performance.now() - t0, ok: false, status: 0, bytes: 0, type: String(e.message || e), cc: "" };
  }
}

async function pool(tasks, limit) {
  const out = new Array(tasks.length);
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      const k = i++;
      out[k] = await tasks[k]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

const news = await (await fetch(BASE + "/api/news")).json();
const withImg = news.items.filter((it) => it.image);
console.log(`items=${news.items.length} withImage=${withImg.length} without=${news.items.length - withImg.length}`);

const imgUrl = (it, w) => `${BASE}/api/img?u=${encodeURIComponent(it.image)}${w ? "&w=" + w : ""}&id=${encodeURIComponent(it.id)}`;

// Pass 1: first 24 images, 6 at a time (cold or edge-warm)
const sample = withImg.slice(0, 24);
const r1 = await pool(sample.map((it) => () => timed(imgUrl(it, W))), 6);
console.log("PASS1 images(6 par):", stats(r1.map((r) => r.ms)), "ok=" + r1.filter((r) => r.ok).length + "/" + r1.length,
  "bytes avg=" + Math.round(r1.reduce((a, r) => a + r.bytes, 0) / r1.length));
const bad1 = r1.filter((r) => !r.ok);
if (bad1.length) console.log("  failures:", bad1.slice(0, 5).map((r) => r.status + " " + r.type).join("; "));

// Pass 2: same 24 again, 6 at a time (should be cache hits)
const r2 = await pool(sample.map((it) => () => timed(imgUrl(it, W))), 6);
console.log("PASS2 same images  :", stats(r2.map((r) => r.ms)), "ok=" + r2.filter((r) => r.ok).length + "/" + r2.length);
console.log("  cache-control sample:", r2[0] && r2[0].cc, "| type:", r2[0] && r2[0].type);

// Pass 3: stampede - 8 parallel requests to the same (possibly uncached) image from the rest of the list
const fresh = withImg.slice(24, 40);
const stamp = [];
for (const it of fresh.slice(0, 6)) {
  const runs = await Promise.all(Array.from({ length: 8 }, () => timed(imgUrl(it, W))));
  stamp.push(runs);
}
const allStamp = stamp.flat();
console.log("PASS3 8x same image:", stats(allStamp.map((r) => r.ms)), "ok=" + allStamp.filter((r) => r.ok).length + "/" + allStamp.length);
console.log("  max bytes total per 8x group:", stamp.map((g) => g.reduce((a, r) => a + r.bytes, 0)).join(","));

// Pass 4: full-size (no w) for 8 images
const r4 = await pool(withImg.slice(40, 48).map((it) => () => timed(imgUrl(it, 0))), 4);
console.log("PASS4 full size    :", stats(r4.map((r) => r.ms)), "ok=" + r4.filter((r) => r.ok).length + "/" + r4.length,
  "bytes avg=" + Math.round(r4.reduce((a, r) => a + r.bytes, 0) / Math.max(1, r4.length)));

// Pass 5: All remaining images, 6 at a time, to find any slow or broken ones
const rest = withImg.slice(24);
const r5 = await pool(rest.map((it) => () => timed(imgUrl(it, W))), 6);
const slow = r5.map((r, i) => ({ r, it: rest[i] })).filter((x) => !x.r.ok || x.r.ms > 2500);
console.log("PASS5 all rest     :", stats(r5.map((r) => r.ms)), "ok=" + r5.filter((r) => r.ok).length + "/" + r5.length);
if (slow.length) {
  console.log("  slow/failed:", slow.slice(0, 10).map((x) => `${x.it.source}:${x.r.status}:${x.r.ms.toFixed(0)}ms:${x.r.bytes}B`).join(" | "));
}
