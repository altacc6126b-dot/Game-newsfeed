const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { gameFeeds, aiFeeds } = require("./feeds");
const { classify, classifyAi, isAiRelevant, isHiddenSwitch2Exclusive, isSportsOrRacing } = require("./classify");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const CACHE_TTL_MS = 10 * 60 * 1000; // complete feed refreshes every 10 minutes
const PARTIAL_CACHE_TTL_MS = 2 * 60 * 1000; // partial feed retries every 2 minutes
const STALE_WINDOW_MS = 60 * 60 * 1000; // cached data is served stale for up to 1 hour
const NEWS_WINDOW_H = 72;
const DEAL_WINDOW_H = 168;
const MAX_PER_FEED = 14;
const MAX_ITEMS = 120;
const AI_MAX_PER_FEED = 10;
const AI_NEWS_WINDOW_H = 72;
const AI_DEAL_WINDOW_H = 168;
const ENRICH_CONCURRENCY = 10;
const MAX_CONTENT_CHARS = 12000;
// Total wait for all feeds in one refresh. A hung feed must not hold the first
// page load for tens of seconds. Same budget and helper as site/worker.js.
const FEED_BUDGET_MS = 5000;

const FEED_IDS = ["game", "ai"];
const FEED_SETTINGS = {
  game: { list: gameFeeds, maxPerFeed: MAX_PER_FEED, newsWindowH: NEWS_WINDOW_H, dealWindowH: DEAL_WINDOW_H },
  ai: { list: aiFeeds, maxPerFeed: AI_MAX_PER_FEED, newsWindowH: AI_NEWS_WINDOW_H, dealWindowH: AI_DEAL_WINDOW_H }
};
// Each feed has its own cache, in-flight refresh, light JSON and compressed copies.
const feedsState = {
  game: { cache: { time: 0, data: null }, inflight: null, light: { data: null, json: "" }, compressed: { json: "", br: null, gzip: null, quality: 11 } },
  ai: { cache: { time: 0, data: null }, inflight: null, light: { data: null, json: "" }, compressed: { json: "", br: null, gzip: null, quality: 11 } }
};
function feedIdOf(v) { return v === "ai" ? "ai" : "game"; }

// Full article text and lead image, kept between refreshes so the page opens fast.
const articleCache = new Map(); // link -> { content, image }
function trimArticleCache() {
  while (articleCache.size > 550) {
    const first = articleCache.keys().next().value;
    if (first === undefined) break;
    articleCache.delete(first);
  }
}
// Images that belong to current stories; only these may go through /api/img.
const imageCache = new Map(); // cache key -> { type, buf, maxAge, immutable }
const IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const RESIZED_MAX_AGE = 604800;
const FULL_MAX_AGE = 86400;
let imageCacheBytes = 0;
const allowedImages = new Set();
const imageInflight = new Map(); // cache key -> request already running in this process
const resizeRetryAt = new Map(); // cache key -> retry time after a resize helper failure

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Some feeds send a small thumbnail link (for example -150x84.jpg or ?w=300).
// Ask for a larger copy of the same picture so the 600 px card copy is sharp.
// This stays in step with site/worker.js.
function upgradeSmallImageUrl(u) {
  try {
    const url = new URL(u);
    let big = url.toString();
    const m = url.pathname.match(/^(.*)-(\d{2,4})x(\d{2,4})(\.(?:jpe?g|png|webp|gif))$/i);
    if (m && Number(m[2]) > 0 && Number(m[2]) < 500) {
      url.pathname = m[1] + m[4];
      big = url.toString();
    }
    for (const k of ["w", "width"]) {
      const v = parseInt(url.searchParams.get(k) || "", 10);
      if (Number.isFinite(v) && v > 0 && v < 500) {
        url.searchParams.set(k, "1200");
        big = url.toString();
      }
    }
    return big;
  } catch { return u; }
}

// True when a feed link is a small thumbnail, so the card asks for &hq=1.
// Same rule as public/app.js, so the preload URL matches the img src.
function isSmallImageUrl(src) {
  try {
    const url = new URL(src);
    const m = url.pathname.match(/^(.*)-(\d{2,4})x(\d{2,4})(\.(?:jpe?g|png|webp|gif))$/i);
    if (m && Number(m[2]) > 0 && Number(m[2]) < 500) return true;
    for (const k of ["w", "width"]) {
      const v = parseInt(url.searchParams.get(k) || "", 10);
      if (Number.isFinite(v) && v > 0 && v < 500) return true;
    }
  } catch { /* not a full link */ }
  return false;
}

// First story picture, in the same URL shape as public/app.js thumbUrl().
// The HTML response sends it as a preload, so the first visit starts the
// main picture before /app.js and /api/news finish. Same as site/worker.js.
function firstStoryImageLink(items) {
  const first = (items || []).find((it) => it && it.image && /^https?:\/\//i.test(it.image));
  if (!first) return "";
  const hq = isSmallImageUrl(first.image) ? "&hq=1" : "";
  const id = first.id ? "&id=" + encodeURIComponent(first.id) : "";
  return "</api/img?u=" + encodeURIComponent(first.image) + "&w=600" + hq + id + ">; rel=preload; as=image; fetchpriority=high";
}

function imageCacheHeaders(type, maxAge, immutable) {
  return {
    "Content-Type": type,
    "Cache-Control": "public, max-age=" + maxAge + (immutable ? ", immutable" : ""),
    "X-Content-Type-Options": "nosniff"
  };
}

function putImageCache(key, type, buf, maxAge, immutable) {
  const size = buf.byteLength || 0;
  if (imageCache.has(key)) {
    const old = imageCache.get(key);
    imageCacheBytes -= (old && old.buf && old.buf.byteLength) || 0;
    imageCache.delete(key);
  }
  imageCache.set(key, { type, buf, maxAge, immutable });
  imageCacheBytes += size;
  while ((imageCacheBytes > IMAGE_CACHE_MAX_BYTES || imageCache.size > 200) && imageCache.size > 0) {
    const firstKey = imageCache.keys().next().value;
    const old = imageCache.get(firstKey);
    imageCacheBytes -= (old && old.buf && old.buf.byteLength) || 0;
    imageCache.delete(firstKey);
  }
}

// Run one image download per cache key in this process, so 8 taps at once do
// not start 8 copies of the same resize request.
function imageTask(cacheKey, load) {
  const running = imageInflight.get(cacheKey);
  if (running) return running;
  const task = Promise.resolve().then(load)
    .then((got) => {
      if (!got) return null;
      putImageCache(cacheKey, got.type, got.buf, got.maxAge, got.immutable);
      return got;
    })
    .finally(() => imageInflight.delete(cacheKey));
  imageInflight.set(cacheKey, task);
  return task;
}

// Fetch a resized WebP from wsrv.nl or wp.com Photon, whichever answers first.
// Same helpers and time budget as site/worker.js.
async function resizedImage(u, target, w) {
  const isImageType = (t) => /^image\/(webp|jpeg|jpg|png|avif|gif)$/.test(t);
  const tryResize = async (src, timeoutMs, ctl) => {
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(src, {
        headers: { "User-Agent": BROWSER_UA, Accept: "image/webp,image/*,*/*;q=0.8" },
        signal: ctl.signal
      });
      const type = (r.headers.get("content-type") || "").split(";")[0].trim();
      if (!r.ok || !isImageType(type)) throw new Error("not an image");
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) throw new Error("bad size");
      return { type, buf, maxAge: RESIZED_MAX_AGE, immutable: true };
    } finally {
      clearTimeout(timer);
    }
  };
  const ctl1 = new AbortController();
  const ctl2 = new AbortController();
  const wsrvUrl = "https://wsrv.nl/?url=" + encodeURIComponent(u) + "&w=" + w + "&output=webp&q=60&we";
  const photonUrl = "https://i0.wp.com/" + target.host + target.pathname + "?w=" + w + "&quality=60&strip=all";
  const race = [tryResize(wsrvUrl, 5000, ctl1), tryResize(photonUrl, 4500, ctl2)];
  race.forEach((p) => { p.catch(() => {}); });
  let got = null;
  try {
    got = await Promise.any(race);
  } catch { got = null; }
  try { ctl1.abort(); ctl2.abort(); } catch { /* ignore */ }
  return got;
}

async function fetchFullImage(u, target, big, bigTarget) {
  const fetchImage = async (src, referer) => {
    const r = await fetch(src, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        ...(referer ? { Referer: referer } : {})
      },
      signal: AbortSignal.timeout(15000)
    });
    const type = (r.headers.get("content-type") || "").split(";")[0].trim();
    if (!r.ok || !type.startsWith("image/")) throw new Error("Not an image");
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length === 0 || buf.length > 8 * 1024 * 1024) throw new Error("Bad image size");
    return { type, buf, maxAge: FULL_MAX_AGE, immutable: false };
  };
  let got;
  try {
    got = await fetchImage(big, bigTarget.origin + "/");
  } catch {
    if (big !== u) {
      try { got = await fetchImage(u, target.origin + "/"); } catch { got = undefined; }
    }
  }
  if (!got) {
    // Some sites block image loads from other servers. The WordPress image
    // CDN can fetch those for us.
    got = await fetchImage("https://i0.wp.com/" + target.host + target.pathname + target.search, "");
  }
  return got;
}

// Warm the first 6 pictures of the feed in the background (600 px WebP only),
// so the first story and the next swipes hit memory at once. Same warm count
// and small pool size as the Worker; 6 stays inside the Worker subrequest budget.
async function warmTopImages(items) {
  const WARM_W = 600;
  const WARM_MAX = 6;
  const seen = new Set();
  const jobs = [];
  for (const it of items || []) {
    if (jobs.length >= WARM_MAX) break;
    if (!it || !it.image) continue;
    const big = upgradeSmallImageUrl(it.image);
    if (seen.has(big)) continue;
    seen.add(big);
    let target = null, bigTarget = null;
    try { target = new URL(it.image); bigTarget = new URL(big); } catch { continue; }
    if (!target || !bigTarget || !/^https?:$/.test(target.protocol) || !/^https?:$/.test(bigTarget.protocol)) continue;
    jobs.push({ u: it.image, target, big, bigTarget });
  }
  let next = 0;
  const runOne = async (job) => {
    const cacheKey = job.big + "#" + WARM_W;
    if (imageCache.has(cacheKey)) return;
    try {
      if (resizeRetryAt.get(cacheKey) > Date.now()) return;
      const got = await imageTask(cacheKey, async () => {
        let res = await resizedImage(job.big, job.bigTarget, WARM_W);
        if (!res && job.big !== job.u) res = await resizedImage(job.u, job.target, WARM_W);
        return res;
      });
      if (got) resizeRetryAt.delete(cacheKey);
      else resizeRetryAt.set(cacheKey, Date.now() + 10 * 60 * 1000);
    } catch { /* warming is optional */ }
  };
  const workers = Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (next < jobs.length) await runOne(jobs[next++]);
  });
  await Promise.all(workers);
}

// Warm each feed's top pictures once per data object. /api/news can call this
// for a feed that was filled by a health lookup (warm=false) or came from an
// older cache, so a first image does not start cold. Same idea as the Worker.
const warmedFeedData = new WeakSet();
function warmImagesOnce(data) {
  if (!data || warmedFeedData.has(data)) return;
  warmedFeedData.add(data);
  warmTopImages(data.items).catch(() => {});
}

function decodeEntities(s) {
  if (!s) return "";
  const named = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    ndash: "-", mdash: "-", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
    hellip: "...", copy: "(c)", reg: "(R)", trade: "TM", eacute: "e", egrave: "e",
    aacute: "a", iacute: "i", oacute: "o", uacute: "u", ntilde: "n", ccedil: "c",
    Eacute: "E", Egrave: "E", Aacute: "A", Oacute: "O", Uacute: "U",
    sect: "\u00a7", para: "\u00b6", middot: "\u00b7", bull: "\u2022", times: "\u00d7", divide: "\u00f7",
    plusmn: "\u00b1", deg: "\u00b0", euro: "\u20ac", pound: "\u00a3", yen: "\u00a5", cent: "\u00a2",
    laquo: "\u00ab", raquo: "\u00bb", frac12: "\u00bd", frac14: "\u00bc", frac34: "\u00be",
    dagger: "\u2020", permil: "\u2030", larr: "\u2190", rarr: "\u2192", uarr: "\u2191", darr: "\u2193",
    harr: "\u2194", shy: "", zwj: "", zwnj: "", thinsp: " ", ensp: " ", emsp: " "
  };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(n) && n > 0 && n <= 0x10ffff) {
        try { return String.fromCodePoint(n); } catch { return " "; }
      }
      return " ";
    }
    if (Object.prototype.hasOwnProperty.call(named, code)) return named[code];
    if (Object.prototype.hasOwnProperty.call(named, code.toLowerCase())) return named[code.toLowerCase()];
    return m;
  });
}

function stripHtml(html) {
  if (!html) return "";
  let s = String(html);
  // Some feeds escape their HTML twice (&amp;lt;p&amp;gt;). Decode and strip
  // in a small loop so the tags and entities are gone after any depth.
  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    s = s.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    // Tag regex that also handles quoted attributes which contain ">" (e.g. title="Games > X").
    s = s.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, " ");
    // Decode, then strip any tag again: decoded &quot; inside an attribute
    // can hide a tag from the quoted-attribute rule above.
    s = decodeEntities(s);
    s = s.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
    s = s.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, " ");
    s = s.replace(/<[a-zA-Z!/][^>]*>/g, " ");
    // A cut-off tag at the end, e.g. '<img src="https://...'
    s = s.replace(/<[a-zA-Z!/][^>]*$/, " ");
    if (s === before) break;
  }
  s = s.replace(/\s+([.,;:!?])/g, "$1");
  return s.replace(/\s+/g, " ").trim();
}

function cleanAuthor(s) {
  let a = stripHtml(s || "");
  a = a.replace(/https?:\/\/\S+/gi, " ").replace(/\bwww\.\S+/gi, " ");
  a = a.replace(/\s+/g, " ").trim();
  return a.slice(0, 60).trim();
}

function firstMatch(block, patterns) {
  for (const re of patterns) {
    const m = block.match(re);
    if (m && m[1] && m[1].trim()) return m[1].trim();
  }
  return "";
}

function unwrapCdata(s) {
  if (!s) return "";
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return m ? m[1] : s;
}

function tagText(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  if (!m) return "";
  return decodeEntities(stripHtml("<x>" + unwrapCdata(m[1]) + "</x>").replace(/^<x>|<\/x>$/g, "")).trim();
}

function rawTag(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? unwrapCdata(m[1]).trim() : "";
}

function attrOf(tagHtml, name) {
  const m = tagHtml.match(new RegExp(`${name}\\s*=\\s*["']([^"']+)["']`, "i"));
  return m ? decodeEntities(m[1]) : "";
}

function extractImage(block, contentHtml) {
  // media:content / media:thumbnail / enclosure / itunes:image
  const mediaTags = block.match(/<(media:content|media:thumbnail|enclosure|itunes:image)\b[^>]*>/gi) || [];
  for (const t of mediaTags) {
    const url = attrOf(t, "url") || attrOf(t, "href");
    const type = attrOf(t, "type").toLowerCase();
    const medium = attrOf(t, "medium").toLowerCase();
    if (!url) continue;
    if (/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url) || type.startsWith("image/") || medium === "image" || /itunes:image|media:thumbnail/i.test(t)) {
      return url;
    }
  }
  // First image inside the content / description
  const html = contentHtml || "";
  const m = html.match(/<img[^>]+(?:src|data-src)\s*=\s*["']([^"']+)["']/i);
  if (m) return decodeEntities(m[1]);
  return "";
}

function parseDate(s) {
  if (!s) return null;
  const d = new Date(s.trim());
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return null;
}

function parseFeed(xml, feed) {
  let blocks = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = itemRe.exec(xml))) blocks.push(m[1]);
  if (blocks.length === 0) {
    const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
    while ((m = entryRe.exec(xml))) blocks.push(m[1]);
  }

  const items = [];
  for (const block of blocks) {
    const title = tagText(block, "title") || "Untitled";
    let link = "";
    const atomLinks = block.match(/<link\b[^>]*>/gi) || [];
    for (const l of atomLinks) {
      const href = attrOf(l, "href");
      const rel = attrOf(l, "rel");
      if (href && (!rel || rel === "alternate")) { link = href; break; }
    }
    if (!link) {
      const guid = block.match(/<guid[^>]*isPermaLink\s*=\s*["']true["'][^>]*>([\s\S]*?)<\/guid>/i);
      if (guid) link = decodeEntities(unwrapCdata(guid[1]).trim());
    }
    if (!link) link = tagText(block, "link");
    if (!link) continue;

    const rawDesc = rawTag(block, "description") || rawTag(block, "summary");
    const rawContent = rawTag(block, "content:encoded") || rawTag(block, "content");
    const date = parseDate(tagText(block, "pubDate") || tagText(block, "published") || tagText(block, "updated") || tagText(block, "dc:date"));
    const categories = [];
    const catRe = /<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/gi;
    let cm;
    while ((cm = catRe.exec(block))) {
      const val = decodeEntities(unwrapCdata(cm[1])).trim();
      if (val) categories.push(val);
      const inner = val.match(/^([^/]+)\/(.+)$/);
      if (inner) categories.push(inner[2]);
      const label = cm[0].match(/label\s*=\s*["']([^"']+)["']/i);
      if (label) categories.push(decodeEntities(label[1]));
      const term = cm[0].match(/term\s*=\s*["']([^"']+)["']/i);
      if (term) categories.push(decodeEntities(term[1]));
    }

    // Drop WordPress shortcodes ([foogallery ...], [caption ...]...[/caption]) and
    // the boilerplate some feeds add at the end ("Read more", "The post X appeared
    // first on Y"). Normal words and editorial brackets stay.
    const SC_RE = /\[\/?(?:foogallery|caption|gallery|embed|video|audio|playlist|spoiler|ngg\w*|su_\w+|tweet|instagram)[^\]]*\]/gi;
    const trimExcerpt = (s) => s
      .replace(SC_RE, " ")
      .replace(/\s*(?:…|\.\.\.)?\s*Continue reading\b[\s\S]*$/i, "")
      .replace(/\s*(?:…|\.\.\.)?\s*Read more\s*(?:…|\.\.\.)?\s*$/i, "")
      .replace(/\s*The post .{0,200}? appeared first on .{0,90}\s*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const descText = trimExcerpt(stripHtml(rawDesc));
    const contentText = trimExcerpt(stripHtml(rawContent));
    const fullText = trimPromoText((contentText.length > descText.length ? contentText : descText).slice(0, MAX_CONTENT_CHARS));
    const teaserSource = descText || contentText;
    const summary = teaserSource.length > 300 ? teaserSource.slice(0, 300).replace(/\s+\S*$/, "") + "..." : teaserSource;
    const image = extractImage(block, `${rawContent} ${rawDesc}`);

    items.push({
      title: decodeEntities(title).replace(/\s+/g, " ").trim(),
      link: link.trim(),
      date,
      summary,
      content: fullText,
      image,
      categories: [...new Set(categories)],
      author: cleanAuthor(tagText(block, "dc:creator") || tagText(block, "author")),
      source: feed.name,
      sourceTopic: feed.topic,
      aiOnly: !!feed.aiOnly,
      kind: feed.kind
    });
  }
  return items;
}

async function fetchFeed(feed, deadline) {
  let lastErr;
  const pause = 400;
  for (let attempt = 0; attempt < 2; attempt++) {
    const left = deadline ? deadline - Date.now() : 9000;
    if (left <= 300) break;
    try {
      const res = await fetch(feed.url, {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
        },
        redirect: "follow",
        signal: AbortSignal.timeout(Math.min(9000, left))
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      return parseFeed(xml, feed);
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && deadline - Date.now() > pause + 300) await new Promise((r) => setTimeout(r, pause));
    }
  }
  throw lastErr || new Error("Feed timed out");
}

// Video pages (for example GameSpot /videos/...) carry only a short
// description. Same flag as site/worker.js.
function isVideoLink(u) {
  try {
    const p = new URL(u).pathname;
    return /\/videos?\//i.test(p);
  } catch { return false; }
}

function normalizeLink(u) {
  try {
    const url = new URL(u);
    url.hash = "";
    for (const k of [...url.searchParams.keys()]) {
      if (/^utm_|^(ref|source|fbclid|gclid|snr|cmpid|campaign)$/i.test(k)) url.searchParams.delete(k);
    }
    return url.toString();
  } catch {
    return u;
  }
}

function normalizeTitle(t) {
  return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "at", "by", "with", "from", "as", "is", "are", "its", "it", "this", "that", "new", "will", "has", "have", "be", "into", "after", "about", "over", "up", "out", "more", "than", "but", "not"
]);

function titleTokens(t) {
  return new Set(
    normalizeTitle(t)
      .split(" ")
      .filter((w) => (w.length > 1 || /^\d$/.test(w)) && !STOP_WORDS.has(w))
  );
}

// Series numbers in a title ("Part 3", "Version 2.0", "2.0 update"). Two
// titles with different series numbers are different stories.
function seriesNumbers(title) {
  const out = new Set();
  const t = String(title || "");
  let m;
  const re1 = /\b(?:part|episode|chapter|volume|vol|season|phase|stage|act|book|installment)\s*\.?\s*(\d+(?:\.\d+)?)/gi;
  while ((m = re1.exec(t))) out.add(m[1]);
  const re2 = /\b(version|ver|update)\s*\.?\s*(\d+(?:\.\d+)?)|\b(\d+(?:\.\d+)?)\s+(?:update|patch)\b/gi;
  while ((m = re2.exec(t))) out.add(m[2] || m[3]);
  return out;
}

// True when two news titles mostly talk about the same thing (for example the same
// announcement from two sites). Deals use their own rule (see dealTitleKey).
function isSameStory(aTokens, bTokens, aTitle, bTitle) {
  if (!aTokens || !bTokens) return false;
  const min = Math.min(aTokens.size, bTokens.size);
  if (min < 3) return false;
  let shared = 0;
  for (const w of aTokens) if (bTokens.has(w)) shared++;
  const max = Math.max(aTokens.size, bTokens.size);
  if (!(shared / min >= 0.7 || (shared >= 4 && shared / min >= 0.64 && shared / max >= 0.5))) return false;
  const an = seriesNumbers(aTitle);
  const bn = seriesNumbers(bTitle);
  if (an.size || bn.size) {
    let same = false;
    for (const n of an) if (bn.has(n)) same = true;
    if (!same) return false;
  }
  return true;
}

/* ===== Deal duplicates (same in site/worker.js) ===== */

// Canonical key for a game store page, so the same GOG / Epic / Steam game
// from two sources is one deal.
function storeDealLink(u) {
  try {
    const url = new URL(u);
    const host = url.hostname.replace(/^www\./i, "").toLowerCase();
    if (host === "gog.com") {
      const m = url.pathname.match(/^\/(?:[a-z]{2}\/)?game\/([^/]+)/i);
      if (m) return "gog:" + m[1].toLowerCase();
    }
    if (host === "store.epicgames.com") {
      const m = url.pathname.match(/\/p\/([^/]+)/i);
      if (m) return "epic:" + m[1].toLowerCase().replace(/-[0-9a-f]{6}$/, "");
    }
    if (host === "store.steampowered.com") {
      const m = url.pathname.match(/\/app\/(\d+)/i);
      if (m) return "steam:" + m[1];
    }
  } catch { /* not a web link */ }
  return "";
}

const DEAL_STORE_TAG_RE = /\(\s*(?:epic games(?: store)?|epic|gog(?:\.com)?|steam|mobile|pc|playstation(?: [45])?|ps[45]|xbox(?: series [xs])?|nintendo switch(?: 2)?|switch(?: 2)?|android|ios|windows|mac(?:os)?|linux|prime gaming|amazon(?: games)?|indiegala|itch\.io|lenovo gaming|humble bundle|free|on sale|deal|updated)\s*\)/g;
const DEAL_NOISE_WORDS = new Set([
  "free", "freebie", "freebies", "giveaway", "giveaways", "is", "are", "now", "live", "currently", "keep",
  "to", "on", "for", "a", "an", "the", "limited", "time", "while", "you", "can", "grab", "it", "get",
  "back", "updated", "new", "steam", "gog", "epic", "game", "games", "store", "mobile", "pc", "key",
  "keys", "drop", "lenovo", "gaming", "indiegala", "humble", "bundle", "prime", "amazon", "itch", "io",
  "claim", "download", "deal", "deals", "sale", "available", "usd", "shipping", "only", "off", "about",
  "change", "thats", "that", "but", "its"
]);

// Normalized product name for a deal title. "Anna's Quest [FREE]" and
// "Anna's Quest (GOG) Giveaway" give the same key; "Serious Sam: The First
// Encounter" and "Serious Sam: The Second Encounter" do not.
function dealTitleKey(title) {
  let s = String(title || "").toLowerCase().replace(/[\u2019`]/g, "'");
  s = s.replace(DEAL_STORE_TAG_RE, " ");
  s = s.replace(/\s*[-\u2013\u2014]\s*\d{1,2}\s*%\s*/g, " ");
  s = s.replace(/\b\d{1,2}\s*%\s*(?:off\b)?/g, " ");
  s = s.replace(/[$\u20ac\u00a3]\s*\d[\d.,]*/g, " ");
  s = s.replace(/\[[^\]]*\]/g, " ");
  s = s.replace(/'s\b/g, "s");
  s = s.replace(/[^a-z0-9]+/g, " ").trim();
  return s.split(" ").filter((w) => w && !DEAL_NOISE_WORDS.has(w)).join(" ");
}

const FREE_DEAL_RE = /\bfree\b|\bfreebie\b|\bgiveaway\b|free to keep|100%\s*off/i;

// Store for a free deal: "epic-mobile" and "epic" stay apart because Epic
// can give a phone game and a PC game on the same day.
function freeDealStore(item) {
  const text = String(item.title || "") + "\n" + String(item.summary || "") + "\n" + String(item.link || "");
  if (/store\.epicgames\.com|epic games|epicgames|\bepic\b/i.test(text)) {
    return /\bmobile\b|\bios\b|\bandroid\b/i.test(text) ? "epic-mobile" : "epic";
  }
  if (/gog\.com|\bgog\b/i.test(text)) return "gog";
  if (/steampowered\.com|\bsteam\b/i.test(text)) return "steam";
  return "other";
}

const JUNK_PARA_RE = /^(advertisement|advert|sponsored|cookie|subscribe|sign up|sign in|log in|newsletter|follow us|share (this|on|it)|related( articles| stories| topics)?\b|read more|click here|comments?\b|leave a reply|we may earn|affiliate|support us|become a (member|patron)|join our|check out our|more from|latest news|trending now|recommended|you might (also )?like|don'?t miss|watch:|listen:|image:|image credit|photo:|via\b)/i;

// Text from a bot-check page (Cloudflare and others) is never article text.
const BOT_CHECK_RE = /just a moment|verify you are (not )?a bot|security service to protect against malicious bots|challenges\.cloudflare\.com|enable javascript and cookies to continue|checking your browser before accessing|complete the security check|attention required!? \| cloudflare|request blocked|access to this page has been denied/i;

// Promo lines some sites add at the end of the article (follow us, subscribe,
// paywall box). Cut the text there so the reader does not see them.
const PROMO_TAIL_RE = /\b(?:follow us on (?:twitter|x|facebook|linkedin|instagram|youtube|threads|bluesky)|subscribe to (?:our|the) newsletter|sign up for (?:our|the) newsletter|join (?:us on )?telegram|join our .{0,30}(?:subreddit|discord|newsletter)|also, feel free to follow us|don'?t forget to (?:join|subscribe|follow)|already a subscriber\? sign in|back to the homepage|need to partner with us for promoting|prices are in usd before tax)/i;

function trimPromoText(text) {
  if (!text) return text;
  const m = PROMO_TAIL_RE.exec(text);
  if (!m || m.index < text.length * 0.5) return text;
  let cut = text.slice(0, m.index);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(".\n"), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (lastStop > cut.length * 0.6) cut = cut.slice(0, lastStop + 1);
  cut = cut.trim();
  return cut || text;
}

function extractOgImage(html) {
  const re = /<meta\b[^>]*>/gi;
  let m;
  let fallback = "";
  while ((m = re.exec(html))) {
    const tag = m[0];
    const prop = (attrOf(tag, "property") || attrOf(tag, "name") || "").toLowerCase();
    const content = attrOf(tag, "content");
    if (!content) continue;
    if (prop === "og:image" || prop === "og:image:secure_url" || prop === "twitter:image" || prop === "twitter:image:src") {
      if (/^https?:\/\//i.test(content)) return content;
      if (content.startsWith("/")) fallback = fallback || content;
    }
  }
  return fallback;
}

function paragraphsFromHtml(fragment) {
  // Remove page noise before taking paragraphs.
  let html = fragment
    .replace(/<(script|style|noscript|nav|header|footer|aside|form|iframe|svg|figure|button)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const out = [];
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRe.exec(html))) {
    const inner = m[1];
    const text = stripHtml(inner);
    if (text.length < 40) continue;
    if (JUNK_PARA_RE.test(text)) continue;
    // Skip paragraphs that are mostly links (menus, related story lists).
    let anchorChars = 0;
    const aRe = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    let am;
    while ((am = aRe.exec(inner))) anchorChars += stripHtml(am[1]).length;
    if (anchorChars > text.length * 0.6) continue;
    out.push(text);
  }
  return out;
}

function extractArticle(html) {
  const ogImage = extractOgImage(html);
  let body = html;
  // Try JSON-LD articleBody first when present.
  let jsonLdBody = "";
  const ldRe = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let lm;
  while ((lm = ldRe.exec(html))) {
    const raw = lm[1].trim();
    if (!/"articleBody"\s*:/.test(raw)) continue;
    try {
      const parsed = JSON.parse(raw);
      const nodes = Array.isArray(parsed) ? parsed : (parsed["@graph"] && Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [parsed]);
      for (const node of nodes) {
        if (node && typeof node.articleBody === "string" && node.articleBody.length > jsonLdBody.length) {
          jsonLdBody = node.articleBody;
        }
      }
    } catch { /* ignore bad JSON-LD */ }
  }

  // Pick the container that holds the story text.
  let container = "";
  let bestLen = 0;
  const containers = [];
  const artRe = /<article\b[^>]*>([\s\S]*?)<\/article>/gi;
  let am;
  while ((am = artRe.exec(html))) containers.push(am[1]);
  const bodyRe = /<(main|div)\b[^>]*(?:itemprop\s*=\s*["']articleBody["']|class\s*=\s*["'][^"']*(?:entry-content|article-body|article-content|article__body|post-content|story-body|story-content|content-body|entry__content)[^"']*["'])[^>]*>([\s\S]*?)<\/\1>/gi;
  let bm;
  while ((bm = bodyRe.exec(html))) containers.push(bm[2]);

  let wholeParas = null;
  // Only parse the article containers when JSON-LD did not already give a
  // full story. This saves work on pages that carry articleBody.
  if (jsonLdBody.length < 500) {
    for (const c of containers) {
      const ps = paragraphsFromHtml(c);
      const len = ps.reduce((n, p) => n + p.length, 0);
      if (len > bestLen) { bestLen = len; container = ps; }
    }
  }

  let paragraphs = [];
  // exact = the text came from the page's own article body (JSON-LD articleBody
  // or an article container), so it is the whole story even when short.
  let exact = false;
  const containerLen = bestLen;
  if (jsonLdBody.length > Math.max(containerLen, 200)) {
    paragraphs = jsonLdBody.split(/\n+/).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) => s.length >= 40 && !JUNK_PARA_RE.test(s));
    exact = true;
  }
  if (!paragraphs.length || paragraphs.join(" ").length < containerLen) {
    if (containerLen >= 200) { paragraphs = container; exact = true; }
    else { wholeParas = wholeParas || paragraphsFromHtml(body); paragraphs = wholeParas; exact = false; }
  }
  // If the container gave very little, look at the whole page.
  if (paragraphs.reduce((n, p) => n + p.length, 0) < 250) {
    const all = wholeParas || paragraphsFromHtml(body);
    wholeParas = all;
    if (all.reduce((n, p) => n + p.length, 0) > paragraphs.reduce((n, p) => n + p.length, 0)) { paragraphs = all; exact = false; }
  }

  let text = paragraphs.join("\n\n");
  if (text.length > MAX_CONTENT_CHARS) {
    text = text.slice(0, MAX_CONTENT_CHARS);
    const cut = text.lastIndexOf("\n\n");
    if (cut > MAX_CONTENT_CHARS * 0.7) text = text.slice(0, cut);
  }
  // Bot-check pages (Cloudflare, captchas) are not article text.
  if (BOT_CHECK_RE.test(text)) return { content: "", image: ogImage, exact: false };
  text = trimPromoText(text);
  return { content: text, image: ogImage, exact: exact && text.length >= 150 };
}

async function fetchArticleDetails(link) {
  const res = await fetch(link, {
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(9000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (type && !/text\/html|application\/xhtml/i.test(type)) throw new Error("Not a web page");
  const html = await res.text();
  return extractArticle(html);
}

function cleanMarkdownLine(line) {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Turns the reader service's Markdown into article paragraphs.
function extractFromMarkdown(md) {
  if (!md) return { content: "", image: "" };
  const marker = md.indexOf("Markdown Content:");
  let body = marker >= 0 ? md.slice(marker + "Markdown Content:".length) : md;
  const lines = body.split(/\r?\n/);

  // Start below the article headline when the page has one. Some pages do not.
  let startIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^#\s+\S/.test(lines[i].trim())) { startIdx = i + 1; break; }
  }

  const paragraphs = [];
  let image = "";
  let stopped = false;

  for (let i = startIdx; i < lines.length; i++) {
    if (stopped) break;
    let line = lines[i].trim();
    // Blockquotes: drop the quote marks, keep the text.
    while (line.startsWith(">")) line = line.slice(1).trim();
    if (!line) continue;

    // Stop at things that come after the story.
    if (/^#{1,6}\s*(comments?|related|more from|trending|share|tags?|about the author|leave a (reply|comment)|discussion|recommended|you may also like|upcoming events|what'?s popular|game info|company profile|recent comments)\b/i.test(line)) {
      stopped = true; continue;
    }
    if (/^(Comments?|Related|More from|Trending|Share|Tags|Leave a Reply)\b/i.test(line)) {
      stopped = true; continue;
    }

    // Remember the first inline image, skip the image line itself.
    const imgMatch = line.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)[^)]*\)/);
    if (imgMatch) {
      if (!image) image = imgMatch[1];
      continue;
    }
    if (/^(\*|-)\s+\[/.test(line)) continue; // menu items and tag lists
    if (/^\[(Video|Image|Embed|Audio)/i.test(line)) continue;
    if (/^#+\s/.test(line)) continue; // sub headings
    if (/^\|/.test(line)) continue; // tables / nav rows
    if (/^\d+:\d+/.test(line)) continue; // timestamps
    if (/^\[.*\]\(.*\)$/.test(line)) continue; // line that is only a link

    // Skip a name + date byline.
    const withoutLinks = line.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim();
    if (/^[A-Z][a-zA-Z .'-]+\s+(\d{1,2}\s+\d{4}|\d{4}-\d{2}-\d{2})/.test(withoutLinks)) continue;

    const text = cleanMarkdownLine(line);
    if (text.length < 30) continue;
    if (/^[A-Z][a-z]{2,9}\.?\s+\d{1,2}(?:,?\s+\d{4})?\s+@\s+\d{1,2}:\d{2}/.test(text)) continue; // event dates like "December 30 @ 5:00 am"
    if (JUNK_PARA_RE.test(text)) continue;
    if (/\(https?:\/\//.test(text)) continue;
    paragraphs.push(text);
  }

  let content = paragraphs.join("\n\n");
  if (content.length > MAX_CONTENT_CHARS) {
    content = content.slice(0, MAX_CONTENT_CHARS);
    const cut = content.lastIndexOf("\n\n");
    if (cut > MAX_CONTENT_CHARS * 0.7) content = content.slice(0, cut);
  }
  if (BOT_CHECK_RE.test(content)) content = "";
  content = trimPromoText(content);
  return { content, image };
}

async function fetchArticleViaReader(link, timeoutMs = 10000) {
  const res = await fetch("https://r.jina.ai/" + link, {
    headers: { "User-Agent": BROWSER_UA, Accept: "text/plain" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`Reader HTTP ${res.status}`);
  const md = await res.text();
  return extractFromMarkdown(md);
}

// Second reader, used when the first one fails (some readers reject Worker IPs).
async function fetchArticleViaUrlToMarkdown(link, timeoutMs = 8000) {
  const res = await fetch("https://urltomarkdown.herokuapp.com/?url=" + encodeURIComponent(link), {
    headers: { "User-Agent": BROWSER_UA },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`Markdown HTTP ${res.status}`);
  return extractFromMarkdown(await res.text());
}

// Load the page through Google's translate proxy host
// (www-example-com.translate.goog). That side does a normal web fetch, so
// sites that block our IP with a challenge page still answer. The target
// language is English, so English pages come back unchanged.
function translateProxyUrl(link) {
  try {
    const u = new URL(link);
    if (!/^https?:$/.test(u.protocol) || u.port) return "";
    const host = u.hostname.replace(/-/g, "--").replace(/\./g, "-");
    return "https://" + host + ".translate.goog" + u.pathname + (u.search ? u.search + "&" : "?") + "_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en";
  } catch { return ""; }
}

async function fetchArticleViaTranslateProxy(link, timeoutMs = 8000) {
  const prox = translateProxyUrl(link);
  if (!prox) throw new Error("No proxy URL");
  const res = await fetch(prox, {
    headers: { "User-Agent": BROWSER_UA },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (type && !/text\/html|application\/xhtml/i.test(type)) throw new Error("Not a web page");
  return extractArticle(await res.text());
}

function applyArticle(item, details, fromReader) {
  if (!details) return false;
  let changed = false;
  let lightChanged = false;
  const wasFull = !!item.full;
  if (details.content && details.content.length > (item.content || "").length + 40) {
    item.content = details.content;
    changed = true;
  }
  if (!item.image && details.image) {
    item.image = absoluteUrl(details.image, item.link);
    changed = true;
    lightChanged = true;
  }
  // Some feeds (for example TLDR AI) send only a title. Use the start of the
  // article text as the card teaser.
  if (!item.summary && details.content) {
    const t = String(details.content).replace(/\s+/g, " ").trim();
    if (t) {
      item.summary = t.length > 300 ? t.slice(0, 300).replace(/\s+\S*$/, "") + "..." : t;
      changed = true;
      lightChanged = true;
    }
  }
  if (item.image) allowedImages.add(item.image);
  // A reader returns the whole page text, and the page's own article container
  // holds the whole story. When there is real text (150+ chars), the story is
  // complete even if it is short. No text means no "full" flag.
  const readerText = fromReader || details.fromReader;
  if (readerText && details.content && details.content.length >= 150) item.full = true;
  if (details.exact) item.full = true;
  if ((item.content || "").length >= 500) item.full = true;
  if (!!item.full !== wasFull) { changed = true; lightChanged = true; }
  // The light feed JSON is stripped of article content, so content-only growth
  // need not discard the cached JSON and compressed copies.
  if (lightChanged) invalidateLightJson();
  return changed;
}

async function enrichItem(item) {
  if (item.full && item.image) return;
  if (articleCache.has(item.link)) {
    applyArticle(item, articleCache.get(item.link));
    if (item.full && item.image) return;
  }
  try {
    const details = await fetchArticleDetails(item.link);
    if (details.content || details.image) {
      trimArticleCache();
      articleCache.set(item.link, details);
      applyArticle(item, details);
    }
  } catch {
    // Many sites block direct page loads. These items are filled on demand
    // through the reader service when the card is opened.
  }
}

const ARTICLE_BUDGET_MS = 10500;

function withBudget(fn, ms) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("budget")), Math.max(1, ms));
  });
  return Promise.race([fn(), timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

// Called when a card is opened and its text is still a short teaser.
// Returns { ok } where ok means the reader service gave an answer.
async function completeArticle(item) {
  if (item.full) return { ok: true };
  if (articleCache.has(item.link)) {
    const cached = articleCache.get(item.link);
    if (cached.content) {
      applyArticle(item, cached);
      if (item.full) return { ok: true };
    }
  }
  const deadline = Date.now() + ARTICLE_BUDGET_MS;
  const left = () => deadline - Date.now();
  for (const reader of [fetchArticleViaTranslateProxy, fetchArticleViaReader, fetchArticleViaUrlToMarkdown]) {
    if (item.full) break;
    if (left() < 700) break;
    try {
      const details = await withBudget(() => reader(item.link, Math.max(800, Math.min(9000, left()))), left());
      if (details.content && details.content.length > 0) {
        trimArticleCache();
        articleCache.set(item.link, Object.assign({}, details, { fromReader: true }));
        applyArticle(item, details, true);
        return { ok: true };
      }
      // This reader found no article text (for example a video page). Try the
      // next one; if none works, keep the short text and the calm note.
    } catch {
      // Try the next reader.
    }
  }
  return { ok: false };
}

function absoluteUrl(u, base) {
  try { return new URL(u, base).toString(); } catch { return u; }
}

// The light JSON for both feeds is rebuilt when an image or full flag changes.
function invalidateLightJson() {
  for (const id of FEED_IDS) feedsState[id].light = { data: null, json: "" };
}

// Only images of current stories in either feed may go through /api/img.
function rebuildAllowedImages() {
  allowedImages.clear();
  for (const id of FEED_IDS) {
    const data = feedsState[id].cache.data;
    if (!data) continue;
    for (const it of data.items) if (it.image) allowedImages.add(it.image);
  }
}

async function enrichAll(items) {
  const queue = items.filter((it) => it.kind !== "deal");
  let index = 0;
  const workers = [];
  for (let w = 0; w < Math.min(ENRICH_CONCURRENCY, queue.length); w++) {
    workers.push((async () => {
      while (index < queue.length) {
        const item = queue[index++];
        await enrichItem(item);
      }
    })());
  }
  await Promise.all(workers);
}

function buildFeed(allItems, feedId) {
  const cfg = FEED_SETTINGS[feedId];
  const now = Date.now();
  const seenLinks = new Set();
  const seenTitles = new Set();
  const kept = [];
  const keptNewsTokens = [];
  const keptDeals = [];
  const seenDealKeys = new Set();
  const seenStoreLinks = new Set();
  let hiddenSwitch2 = 0;
  let hiddenSports = 0;
  let hiddenNotAi = 0;

  // newest first
  allItems.sort((a, b) => (b._ts || 0) - (a._ts || 0));

  const perFeed = new Map();
  for (const it of allItems) {
    const windowH = it.kind === "deal" ? cfg.dealWindowH : cfg.newsWindowH;
    if (it._ts && now - it._ts > windowH * 3600 * 1000) continue;

    const text = `${it.title}\n${it.summary}`;
    if (feedId === "game") {
      if (isSportsOrRacing(text)) { hiddenSports++; continue; }
      if (isHiddenSwitch2Exclusive(text, it.categories)) { hiddenSwitch2++; continue; }
    } else if (it.aiOnly && !isAiRelevant(text)) {
      hiddenNotAi++;
      continue;
    }

    const linkKey = normalizeLink(it.link);
    // Only safe web links go into the feed and into the "Open on" button.
    if (!/^https?:\/\//i.test(linkKey)) continue;
    const titleKey = normalizeTitle(it.title);
    if (seenLinks.has(linkKey) || (titleKey.length > 15 && seenTitles.has(titleKey))) continue;

    let tokens = null;
    if (it.kind !== "deal") {
      tokens = titleTokens(it.title);
      if (keptNewsTokens.some((other) => isSameStory(tokens, other.tokens, it.title, other.title))) continue;
    } else {
      // Deals: one card per game or product, also across stores and sources.
      const dealKey = dealTitleKey(it.title);
      const storeLink = storeDealLink(linkKey);
      const dupDeal = (dealKey && seenDealKeys.has(dealKey)) || (storeLink && seenStoreLinks.has(storeLink));
      let dupSlot = false;
      if (!dupDeal && FREE_DEAL_RE.test(it.title)) {
        const store = freeDealStore(it);
        if (store !== "other") {
          dupSlot = keptDeals.some((other) => FREE_DEAL_RE.test(other.title) && freeDealStore(other) === store && Math.abs((other._ts || 0) - (it._ts || 0)) <= 75 * 60 * 1000);
        }
      }
      if (dealKey) seenDealKeys.add(dealKey);
      if (storeLink) seenStoreLinks.add(storeLink);
      if (dupDeal || dupSlot) continue;
    }

    const count = perFeed.get(it.source) || 0;
    if (count >= cfg.maxPerFeed) continue;

    seenLinks.add(linkKey);
    if (titleKey.length > 15) seenTitles.add(titleKey);
    perFeed.set(it.source, count + 1);
    if (tokens) keptNewsTokens.push({ tokens, title: it.title });
    if (it.kind === "deal") keptDeals.push(it);

    const tags = feedId === "ai"
      ? classifyAi(it, { topic: it.sourceTopic, kind: it.kind })
      : classify(it, { topic: it.sourceTopic, kind: it.kind });
    kept.push({
      video: isVideoLink(linkKey),
      id: crypto.createHash("sha1").update(linkKey).digest("hex").slice(0, 12),
      title: it.title,
      link: linkKey,
      date: it.date,
      timestamp: it._ts,
      summary: it.summary,
      content: it.content || it.summary,
      full: it.kind === "deal" || (it.content || "").length >= 500,
      image: it.image,
      author: it.author,
      source: it.source,
      kind: it.kind,
      tags
    });
    if (kept.length >= MAX_ITEMS) break;
  }

  return { items: kept, hiddenSwitch2, hiddenSports, hiddenNotAi };
}

// Small error counts sent by the page, same key list as site/worker.js.
const CLIENT_ERROR_KEYS = new Set(["article_timeout", "article_fail", "article_short", "image_fail", "feed_fail", "storage_fail", "sw_fail", "late_fail"]);
const clientErrors = Object.create(null);
function noteClientError(k) {
  if (!CLIENT_ERROR_KEYS.has(k)) return;
  clientErrors[k] = Math.min(1000000, (clientErrors[k] || 0) + 1);
}

// Reset the compressed copies for a new feed JSON and start quality 11 in the
// background, so repeat hits are ready and the first hit is not held up.
function resetFeedCompression(comp, json) {
  comp.json = json;
  comp.br = null;
  comp.gzip = null;
  comp.warmToken = (comp.warmToken || 0) + 1;
  comp.brBusy = false;
  comp.gzipToken = (comp.gzipToken || 0) + 1;
  comp.gzipBusy = false;
  const buf = Buffer.from(json, "utf8");
  warmBrotli(comp, buf);
  warmGzip(comp, buf);
}
function prewarmFeedCompression(feedId, data) {
  const comp = feedsState[feedId].compressed;
  const json = lightFeedJson(feedId, data);
  if (comp.json !== json) resetFeedCompression(comp, json);
}

// Serialize the light feed once per refresh, not on every /api/news hit.
function lightFeedJson(feedId, data) {
  const fs = feedsState[feedId];
  if (fs.light.data === data) return fs.light.json;
  const light = {
    generatedAt: data.generatedAt,
    hiddenSwitch2: data.hiddenSwitch2 || 0,
    hiddenSports: data.hiddenSports || 0,
    hiddenNotAi: data.hiddenNotAi || 0,
    partial: !!data.partial,
    sources: data.sources,
    items: data.items.map((it) => Object.assign({}, it, { content: "" }))
  };
  fs.light = { data, json: JSON.stringify(light) };
  return fs.light.json;
}

// warm=false skips the top-image warm-up; /api/health checks both feeds and
// does not need it. Same flag and behavior as site/worker.js.
async function refresh(feedId, warm = true) {
  const fs = feedsState[feedId];
  const cfg = FEED_SETTINGS[feedId];
  if (fs.inflight) return fs.inflight;
  fs.inflight = (async () => {
    const deadline = Date.now() + FEED_BUDGET_MS;
    const results = await Promise.allSettled(cfg.list.map((feed) => fetchFeed(feed, deadline)));
    const all = [];
    const sources = [];
    results.forEach((r, i) => {
      const feed = cfg.list[i];
      if (r.status === "fulfilled") {
        sources.push({ name: feed.name, count: r.value.length, ok: true });
        for (const it of r.value) {
          const ts = it.date ? Date.parse(it.date) : NaN;
          it._ts = Number.isFinite(ts) ? ts : null;
          if (!it.date) it.date = new Date().toISOString();
          all.push(it);
        }
      } else {
        sources.push({ name: feed.name, count: 0, ok: false, error: String(r.reason && r.reason.message || r.reason) });
      }
    });
    const built = buildFeed(all, feedId);
    // If every feed failed or gave nothing, keep the last good feed.
    if (built.items.length === 0 && fs.cache.data && fs.cache.data.items.length) {
      fs.cache.time = Date.now() - CACHE_TTL_MS + 60 * 1000; // try again in a minute
      fs.cache.keepStale = true; // keep serving the last good feed during a total outage
      fs.inflight = null;
      return fs.cache.data;
    }
    // Never cache or return an empty feed when there is no previous one.
    if (built.items.length === 0) {
      fs.inflight = null;
      throw new Error("No stories available");
    }
    // A partial feed (a source failed) is fresh for 2 minutes only, so the next
    // request tries again. After that it is served stale while a background
    // refresh retries, for up to the same 1-hour stale window as a complete
    // feed. A complete feed stays fresh for the full TTL.
    const anyFailed = sources.some((s) => !s.ok);
    const data = {
      generatedAt: new Date().toISOString(),
      items: built.items,
      hiddenSwitch2: built.hiddenSwitch2,
      hiddenSports: built.hiddenSports,
      hiddenNotAi: built.hiddenNotAi,
      partial: anyFailed,
      sources
    };
    // Answer at once with the feed. Full articles and missing images fill in
    // from the background, so the first page never waits for them.
    fs.cache = { time: anyFailed ? Date.now() - CACHE_TTL_MS + PARTIAL_CACHE_TTL_MS : Date.now(), data };
    fs.inflight = null;
    prewarmFeedCompression(feedId, data);
    rebuildAllowedImages();
    if (warm) {
      warmImagesOnce(data);
      enrichAll(built.items).catch(() => {});
    }
    return data;
  })();
  try {
    return await fs.inflight;
  } catch (err) {
    fs.inflight = null;
    throw err;
  }
}

// A partial feed is fresh for only 2 minutes, but it may be served stale for
// the full hour. Measure that window from generatedAt, not from cache.time,
// which is shifted so the 2-minute partial fresh TTL works with CACHE_TTL_MS.
function feedAgeMs(data) {
  const gen = Date.parse((data && data.generatedAt) || "");
  return Number.isFinite(gen) ? Math.max(0, Date.now() - gen) : Infinity;
}

async function getNews(feedId, force, warm = true) {
  const fs = feedsState[feedId];
  if (!force && fs.cache.data && Date.now() - fs.cache.time < CACHE_TTL_MS) return fs.cache.data;
  // A cached feed under an hour old is sent at once and refreshed in the
  // background, so a visitor never waits for all the feeds to load. A partial
  // feed's 2-minute fresh TTL has already expired here, so this is its retry
  // point. A partial feed older than 1 hour waits for the refresh like any
  // other expired cache.
  if (!force && fs.cache.data && (fs.cache.keepStale || feedAgeMs(fs.cache.data) < STALE_WINDOW_MS)) {
    refresh(feedId, warm).catch(() => {});
    return fs.cache.data;
  }
  return refresh(feedId, warm);
}

// Find a story by id in either feed. On a cold start, load the feeds first.
async function findStoryForArticle(id) {
  for (const fid of FEED_IDS) {
    const data = feedsState[fid].cache.data;
    const item = data && data.items.find((it) => it.id === id);
    if (item) return item;
  }
  for (const fid of FEED_IDS) {
    try {
      // Feed data only; no image warm-up for a story lookup.
      const data = await getNews(fid, false, false);
      const item = data.items.find((it) => it.id === id);
      if (item) return item;
    } catch { /* try the next feed */ }
  }
  return null;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

// Static files are small. Keep the bytes and the compressed copies in memory,
// and re-read only when the file changes. This matches public/_headers.
const staticCache = new Map();
const COMPRESS_MIN = 512;

// Strip full-line comments, indentation and blank lines from the boot script.
// It works line by line and never joins lines, so strings, regular expressions
// and automatic semicolon insertion behave the same. Sources with template
// literals are left unchanged.
function minifyJs(source) {
  if (source.includes("`")) return source;
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .join("\n") + "\n";
}

// Quality 11 takes about 100 ms on the feed or the boot script, so build it
// off the request path and fall back to gzip until it is ready.
function warmBrotli(cache, body) {
  if (!cache || cache.br || cache.brBusy) return;
  cache.brBusy = true;
  const token = (cache.warmToken = (cache.warmToken || 0) + 1);
  zlib.brotliCompress(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: cache.quality || 11 } }, (err, out) => {
    if (token !== cache.warmToken) return;
    cache.brBusy = false;
    if (!err && out) cache.br = out;
  });
}

// Build the gzip fallback off the request path too. Without this, the first
// request for a new feed or a freshly warmed static file runs gzipSync on the
// event loop while it is already waiting for the response.
function warmGzip(cache, body) {
  if (!cache || cache.gzip || cache.gzipBusy) return;
  cache.gzipBusy = true;
  const token = (cache.gzipToken = (cache.gzipToken || 0) + 1);
  zlib.gzip(body, { level: 6 }, (err, out) => {
    if (token !== cache.gzipToken) return;
    cache.gzipBusy = false;
    if (!err && out) cache.gzip = out;
  });
}

async function loadStatic(filePath) {
  const st = await fs.promises.stat(filePath);
  if (!st.isFile()) throw new Error("Not a file");
  const mtimeMs = Math.floor(st.mtimeMs);
  const hit = staticCache.get(filePath);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === st.size) return hit;
  let buf = await fs.promises.readFile(filePath);
  const base = path.basename(filePath);
  const isScript = base === "app.js" || base === "app-late.js";
  if (isScript) buf = Buffer.from(minifyJs(buf.toString("utf8")), "utf8");
  const entry = {
    mtimeMs, size: st.size, buf, br: null, gzip: null, brBusy: false, gzipBusy: false,
    warmToken: 0, gzipToken: 0,
    quality: isScript ? 11 : 5,
    etag: '"' + buf.length.toString(16) + "-" + mtimeMs.toString(16) + '"'
  };
  staticCache.set(filePath, entry);
  const isText = isScript || /\.(css|json|webmanifest)$/i.test(base);
  if (isText) {
    warmBrotli(entry, buf);
    warmGzip(entry, buf);
  }
  return entry;
}

function cacheControlForPath(pathname) {
  if (pathname === "/" || pathname === "/index.html") return "public, max-age=0, must-revalidate";
  if (pathname === "/app.js" || pathname === "/app-late.js" || pathname === "/style.css") return "public, max-age=60, stale-while-revalidate=604800";
  if (pathname === "/sw.js") return "no-cache";
  if (pathname === "/manifest.webmanifest") return "public, max-age=300";
  if (/^\/icon-[^/]+\.png$/.test(pathname)) return "public, max-age=86400";
  return "public, max-age=0, must-revalidate";
}

// Strip CSS comments, indentation and blank lines before inlining. Same
// helper text as site/worker.js.
function minifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n") + "\n";
}

// The page CSS goes inside index.html as a <style> block, so neither the
// first paint nor the deferred app.js waits for a second stylesheet request.
// Same helper text as site/worker.js.
function inlineCssIntoIndexHtml(html, css) {
  const styleTag = "<style>\n" + minifyCss(css) + "\n</style>";
  return html.replace(/[ \t]*<link\b[^>]*href="\/style\.css"[^>]*>[ \t]*\r?\n?/gi, (tag) => {
    if (!/\brel=["']stylesheet["']/i.test(tag)) return "";
    return styleTag + "\n";
  });
}

// Rebuild the page with the inline CSS only when index.html or style.css
// changes. The merged entry is compressed once, like other static files.
const inlineIndexCache = { key: "", entry: null };
async function loadIndexWithInlineCss(indexEntry) {
  try {
    const cssEntry = await loadStatic(path.join(PUBLIC_DIR, "style.css"));
    const key = indexEntry.mtimeMs + ":" + indexEntry.size + ":" + cssEntry.mtimeMs + ":" + cssEntry.size;
    if (inlineIndexCache.key === key && inlineIndexCache.entry) return inlineIndexCache.entry;
    const html = inlineCssIntoIndexHtml(indexEntry.buf.toString("utf8"), cssEntry.buf.toString("utf8"));
    const buf = Buffer.from(html, "utf8");
    const entry = {
      mtimeMs: Math.max(indexEntry.mtimeMs, cssEntry.mtimeMs),
      size: buf.length, buf, br: null, gzip: null, brBusy: false, gzipBusy: false,
      warmToken: 0, gzipToken: 0, quality: 11,
      etag: '"' + buf.length.toString(16) + "-" + key.replace(/:/g, "-") + '"'
    };
    inlineIndexCache.key = key;
    inlineIndexCache.entry = entry;
    warmBrotli(entry, buf);
    warmGzip(entry, buf);
    return entry;
  } catch { return indexEntry; }
}

function acceptsEncoding(header, name) {
  const m = String(header || "").match(new RegExp("(?:^|,)\\s*" + name + "\\s*(?:;q=([0-9.]+))?", "i"));
  return !!m && (m[1] === undefined || Number(m[1]) > 0);
}
function pickEncoding(req) {
  const ae = req.headers["accept-encoding"] || "";
  if (acceptsEncoding(ae, "br")) return "br";
  if (acceptsEncoding(ae, "gzip")) return "gzip";
  return "";
}

// Send a text response with Brotli or gzip when the client accepts it. The
// compressed copy is cached on the entry object, so repeat hits do no work.
function sendBody(req, res, status, body, headers, cache) {
  const type = String(headers["Content-Type"] || "");
  const canCompress = body.length >= COMPRESS_MIN && /^(text\/|application\/(json|manifest\+json|javascript))/.test(type);
  let enc = canCompress ? pickEncoding(req) : "";
  let out = body;
  if (enc && cache) {
    if (enc === "br") {
      if (cache.br) {
        out = cache.br;
      } else if ((cache.quality || 4) >= 9) {
        // Use gzip for this response while quality 11 builds in the background.
        warmBrotli(cache, body);
        if (!cache.gzip) cache.gzip = zlib.gzipSync(body, { level: 6 });
        out = cache.gzip;
        enc = "gzip";
      } else {
        cache.br = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: cache.quality || 4 } });
        out = cache.br;
      }
    } else {
      if (!cache.gzip) cache.gzip = zlib.gzipSync(body, { level: 6 });
      out = cache.gzip;
    }
  }
  const h = Object.assign({}, headers, { "Content-Length": out.length });
  if (canCompress) h["Vary"] = "Accept-Encoding";
  if (enc) h["Content-Encoding"] = enc;
  res.writeHead(status, h);
  res.end(req.method === "HEAD" ? undefined : out);
}

function sendJson(req, res, status, payload, cache) {
  const body = Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload));
  sendBody(req, res, status, body, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }, cache || {});
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }
    if (url.pathname === "/api/news") {
      const feedId = feedIdOf(url.searchParams.get("feed"));
      const force = url.searchParams.get("refresh") === "1";
      const data = await getNews(feedId, force);
      // A feed served from an older cache or a health lookup may not have its
      // top pictures warming yet. Start that in the background.
      warmImagesOnce(data);
      // Keep the feed light: article text loads from /api/article. The JSON
      // and its compressed copies are reused until the next feed refresh.
      const json = lightFeedJson(feedId, data);
      const comp = feedsState[feedId].compressed;
      if (comp.json !== json) resetFeedCompression(comp, json);
      sendJson(req, res, 200, json, comp);
      return;
    }

    if (url.pathname === "/api/article") {
      const id = url.searchParams.get("id") || "";
      const item = id ? await findStoryForArticle(id) : null;
      if (!item) {
        sendJson(req, res, 404, { error: "Story not found" });
        return;
      }
      const result = await completeArticle(item);
      sendJson(req, res, 200, { id: item.id, content: item.content, image: item.image, full: !!item.full, ok: !!(result && result.ok) });
      return;
    }

    if (url.pathname === "/api/img") {
      const u = url.searchParams.get("u") || "";
      let target = null;
      try { target = new URL(u); } catch { target = null; }
      if (!target || !/^https?:$/.test(target.protocol)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      const wRaw = parseInt(url.searchParams.get("w") || "", 10);
      const w = Number.isFinite(wRaw) && wRaw >= 120 && wRaw <= 1600 ? wRaw : 0;
      // A small feed thumbnail is swapped for a larger copy of the same
      // picture. Same rule and cache key as site/worker.js.
      const big = upgradeSmallImageUrl(u);
      let bigTarget = target;
      if (big !== u) { try { bigTarget = new URL(big); } catch { bigTarget = target; } }
      const cacheKey = w ? big + "#" + w : big;
      const sendImage = (got) => {
        const headers = imageCacheHeaders(got.type, got.maxAge, got.immutable);
        headers["Content-Length"] = got.buf.byteLength;
        res.writeHead(200, headers);
        res.end(req.method === "HEAD" ? undefined : got.buf);
      };

      // Memory first, then the allow-list. Only allowed images are stored.
      const memHit = imageCache.get(cacheKey);
      if (memHit) {
        imageCache.delete(cacheKey);
        imageCache.set(cacheKey, memHit);
        sendImage(memHit);
        return;
      }
      if (!allowedImages.has(u)) {
        // A story without a feed picture can get one from its article page.
        // The page sends the story id with the image request, so allow it when
        // the picture comes from the same site as the story link.
        const sid = url.searchParams.get("id") || "";
        if (sid) {
          for (const fid of FEED_IDS) {
            const data = feedsState[fid].cache.data;
            const story = data && (data.items || []).find((it) => it.id === sid);
            if (!story || !/^https?:\/\//i.test(story.link)) continue;
            try {
              const base = (h) => h.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
              const sh = base(new URL(story.link).hostname);
              const ih = base(new URL(u).hostname);
              if (sh && ih && sh === ih) allowedImages.add(u);
            } catch { /* keep the 404 below */ }
            break;
          }
        }
      }
      if (!allowedImages.has(u)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      try {
        let got = null;
        if (w) {
          const retryAllowed = !(resizeRetryAt.get(cacheKey) > Date.now());
          if (retryAllowed) {
            try {
              got = await imageTask(cacheKey, async () => {
                let resized = await resizedImage(big, bigTarget, w);
                if (!resized && big !== u) resized = await resizedImage(u, target, w);
                return resized;
              });
            } catch { got = null; }
            if (got) resizeRetryAt.delete(cacheKey);
            else {
              resizeRetryAt.set(cacheKey, Date.now() + 10 * 60 * 1000);
              if (resizeRetryAt.size > 500) {
                const now = Date.now();
                for (const [k, t] of resizeRetryAt) if (t <= now) resizeRetryAt.delete(k);
              }
            }
          }
        }
        // Full-size copy: direct image (larger link first), then wp.com.
        // It has its own cache key, so a resize outage never pins a big
        // non-immutable file in the resized slot forever.
        if (!got) {
          const fullKey = big;
          const fullHit = imageCache.get(fullKey);
          if (fullHit) {
            imageCache.delete(fullKey);
            imageCache.set(fullKey, fullHit);
            got = fullHit;
          } else {
            got = await imageTask(fullKey, () => fetchFullImage(u, target, big, bigTarget));
          }
        }
        if (!got) throw new Error("No image");
        sendImage(got);
      } catch {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Could not load image");
      }
      return;
    }

    if (url.pathname === "/api/health") {
      try {
        const flatSources = [];
        const failedNames = [];
        const feedsOut = {};
        let ok = true;
        let stories = 0;
        let generatedAt = "";
        let lastError = "";
        for (const fid of FEED_IDS) {
          try {
            // No image warm-up here: health checks only need the source status.
            const data = await getNews(fid, false, false);
            const failed = (data.sources || []).filter((s) => !s.ok);
            const feedOk = failed.length === 0 && (data.items || []).length > 0;
            if (!feedOk) ok = false;
            stories += (data.items || []).length;
            if (data.generatedAt && (!generatedAt || data.generatedAt > generatedAt)) generatedAt = data.generatedAt;
            for (const s of data.sources || []) flatSources.push({ name: s.name, ok: s.ok, count: s.count, feed: fid });
            for (const s of failed) failedNames.push(s.name);
            feedsOut[fid] = {
              ok: feedOk,
              generatedAt: data.generatedAt,
              stories: (data.items || []).length,
              sources: (data.sources || []).map((s) => ({ name: s.name, ok: s.ok, count: s.count })),
              failed: failed.map((s) => s.name)
            };
          } catch (err) {
            ok = false;
            lastError = String(err && err.message || err);
            feedsOut[fid] = { ok: false, error: lastError, stories: 0, sources: [], failed: [] };
          }
        }
        const payload = {
          ok,
          generatedAt,
          stories,
          sources: flatSources,
          failed: failedNames,
          client: Object.assign({}, clientErrors),
          feeds: feedsOut
        };
        if (!ok && lastError) payload.error = lastError;
        sendJson(req, res, ok ? 200 : 503, payload);
      } catch (err) {
        sendJson(req, res, 503, { ok: false, error: String(err && err.message || err) });
      }
      return;
    }

    if (url.pathname === "/api/report") {
      noteClientError(url.searchParams.get("k") || "");
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(req, res, 404, { error: "Not found" });
      return;
    }

    let relPath;
    try { relPath = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, ""); }
    catch { res.writeHead(400); res.end("Bad request"); return; }
    const filePath = path.resolve(PUBLIC_DIR, relPath);
    if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403); res.end("Forbidden"); return;
    }
    let entry;
    try { entry = await loadStatic(filePath); } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    if (relPath === "index.html") entry = await loadIndexWithInlineCss(entry);
    const staticHeaders = {
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Cache-Control": cacheControlForPath(url.pathname),
      "ETag": entry.etag,
      "Last-Modified": new Date(entry.mtimeMs).toUTCString(),
      "X-Content-Type-Options": "nosniff"
    };
    if (relPath === "index.html") {
      // Start the first picture, the boot script and the feed from the
      // response headers, before the browser has to parse the HTML. Keep the
      // picture first so it starts as early as before.
      const links = [];
      if (feedsState.game.cache.data && feedsState.game.cache.data.items) {
        const link = firstStoryImageLink(feedsState.game.cache.data.items);
        if (link) links.push(link);
      }
      links.push("</app.js>; rel=preload; as=script");
      links.push("</api/news>; rel=preload; as=fetch; crossorigin=anonymous");
      staticHeaders["Link"] = links.join(", ");
    }
    const inm = req.headers["if-none-match"];
    const ims = Date.parse(req.headers["if-modified-since"] || "");
    const fresh = inm
      ? inm.trim() === "*" || inm.split(",").some((tag) => { const t = tag.trim(); return t === entry.etag || t === "W/" + entry.etag; })
      : Number.isFinite(ims) && entry.mtimeMs <= ims + 999;
    if (fresh) {
      const h = Object.assign({}, staticHeaders, { "Vary": "Accept-Encoding" });
      delete h["Content-Type"];
      delete h["Last-Modified"];
      delete h["X-Content-Type-Options"];
      res.writeHead(304, h);
      res.end();
      return;
    }
    sendBody(req, res, 200, entry.buf, staticHeaders, entry);
  } catch (err) {
    if (!res.headersSent) sendJson(req, res, 500, { error: String(err && err.message || err) });
    else res.end();
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Daily feeds running at http://localhost:${PORT}`);
  // Load both feeds and warm their first pictures at once, so the first
  // visitor and the Gaming -> AI switch do not wait for the 18 + 22 feeds.
  // Also build the quality 11 copies of the page and scripts before visitors
  // arrive. Do not await the refreshes: the server must answer at once.
  loadStatic(path.join(PUBLIC_DIR, "app.js")).catch(() => {});
  loadStatic(path.join(PUBLIC_DIR, "app-late.js")).catch(() => {});
  loadStatic(path.join(PUBLIC_DIR, "index.html"))
    .then(loadIndexWithInlineCss)
    .catch(() => {});
  refresh("game").catch(() => {});
  refresh("ai").catch(() => {});
});
