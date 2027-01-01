// Daily Game Feed - Cloudflare Worker version of server.js.
// Serves the static files in /public and the API routes /api/news, /api/article, /api/img.

const FEEDS = [
  { name: "Gematsu", url: "https://www.gematsu.com/feed", kind: "news", topic: "jrpg" },
  { name: "RPGamer", url: "https://rpgamer.com/feed/", kind: "news", topic: "jrpg" },
  { name: "RPG Site", url: "https://www.rpgsite.net/feed", kind: "news", topic: "jrpg" },
  { name: "RPGFan", url: "https://www.rpgfan.com/feed/", kind: "news", topic: "jrpg" },
  { name: "Niche Gamer", url: "https://nichegamer.com/feed/", kind: "news", topic: "jrpg" },
  { name: "Pokemon Database", url: "https://www.pokemondb.net/news/feed", kind: "news", topic: "pokemon" },
  { name: "Pokemon Blog", url: "https://pokemonblog.com/feed/", kind: "news", topic: "pokemon" },
  { name: "IGN", url: "https://feeds.feedburner.com/ign/games-all", kind: "news", topic: "trending" },
  { name: "GameSpot", url: "https://www.gamespot.com/feeds/mashup/", kind: "news", topic: "trending" },
  { name: "Eurogamer", url: "https://www.eurogamer.net/feed", kind: "news", topic: "trending" },
  { name: "Nintendo Everything", url: "https://www.nintendoeverything.com/feed/", kind: "news", topic: "trending" },
  { name: "Nintendo World Report", url: "https://www.nintendoworldreport.com/rss", kind: "news", topic: "trending" },
  { name: "VGC", url: "https://www.videogameschronicle.com/feed/", kind: "news", topic: "trending" },
  { name: "Steam Deals", url: "https://game-deals.app/rss/discounts/steam", kind: "deal", topic: "deals" },
  { name: "GOG Deals", url: "https://game-deals.app/rss/discounts/gog", kind: "deal", topic: "deals" },
  { name: "Free Games", url: "https://game-deals.app/rss/free", kind: "deal", topic: "deals" },
  { name: "Indie Game Bundles", url: "https://www.indiegamebundles.com/feed/", kind: "deal", topic: "deals" },
  { name: "GG.deals Freebies", url: "https://gg.deals/us/news/freebies/feed/", kind: "deal", topic: "deals" }
];

// AI feed sources (same list as aiFeeds in feeds.js). topic: cheap, pricing,
// agents, apps. aiOnly: keep only AI stories from general tech feeds.
const AI_FEEDS = [
  { name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml", kind: "news", topic: "cheap" },
  { name: "The Decoder", url: "https://the-decoder.com/feed/", kind: "news", topic: "cheap", aiOnly: true },
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", kind: "news", topic: "cheap" },
  { name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/", kind: "news", topic: "cheap" },
  { name: "The Rundown AI", url: "https://www.therundown.ai/feed", kind: "news", topic: "cheap", aiOnly: true },
  { name: "Ars Technica AI", url: "https://arstechnica.com/ai/feed/", kind: "news", topic: "cheap" },
  { name: "The Register AI/ML", url: "https://www.theregister.com/software/ai_ml/headlines.atom", kind: "news", topic: "cheap" },
  { name: "TechCrunch AI", url: "https://feeds.feedburner.com/TechCrunch/AI", kind: "news", topic: "cheap", aiOnly: true },
  { name: "The Verge AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", kind: "news", topic: "cheap", aiOnly: true },
  { name: "MarkTechPost", url: "https://www.marktechpost.com/feed/", kind: "news", topic: "cheap", aiOnly: true },
  { name: "Vercel Blog", url: "https://vercel.com/blog/rss.xml", kind: "news", topic: "pricing", aiOnly: true },
  { name: "Vercel Changelog", url: "https://vercel.com/changelog/rss.xml", kind: "news", topic: "pricing", aiOnly: true },
  { name: "Freebuff Blog", url: "https://www.freebuff.com/blog/rss.xml", kind: "news", topic: "pricing" },
  { name: "Slickdeals AI deals", url: "https://www.slickdeals.net/newsearch.php?rss=1&q=ai", kind: "deal", topic: "pricing", aiOnly: true },
  { name: "Simon Willison's Weblog", url: "https://simonwillison.net/atom/everything/", kind: "news", topic: "agents", aiOnly: true },
  { name: "GitHub Blog AI & ML", url: "https://github.blog/ai-and-ml/feed/", kind: "news", topic: "agents" },
  { name: "GitHub Changelog", url: "https://github.blog/changelog/feed/", kind: "news", topic: "agents", aiOnly: true },
  { name: "Zed Blog", url: "https://zed.dev/blog.rss", kind: "news", topic: "agents", aiOnly: true },
  { name: "Latent Space", url: "https://www.latent.space/feed", kind: "news", topic: "agents", aiOnly: true },
  { name: "JetBrains AI Blog", url: "https://blog.jetbrains.com/ai/feed/", kind: "news", topic: "agents" },
  { name: "Android Authority", url: "https://www.androidauthority.com/feed/", kind: "news", topic: "apps", aiOnly: true },
  { name: "9to5Google", url: "https://9to5google.com/feed/", kind: "news", topic: "apps", aiOnly: true }
];

/* ===== Filtering and grouping rules (same as classify.js) ===== */

const POKEMON_RE = /pok[eé]mon|pikachu|eevee|charizard|mewtwo|lucario|pok[eé]ball|pokemon\b/i;

const SPORTS_RACING_RE = new RegExp(
  [
    "\\bfifa\\b", "\\bea sports fc\\b", "\\bea fc ?\\d*\\b", "\\bnba 2k\\b", "\\bmadden\\b",
    "\\bmlb the show\\b", "\\bnhl ?\\d*\\b", "\\befootball\\b", "\\bpro evolution soccer\\b",
    "\\bwwe 2k\\b", "\\bufc ?\\d*\\b", "\\bpga tour\\b", "\\bforza\\b", "\\bgran turismo\\b",
    "\\bf1 ?(\\d{2}|\\d{4})?\\b", "\\bneed for speed\\b", "\\bmario kart\\b", "\\bassetto corsa\\b",
    "\\biracing\\b", "\\bdirt rally\\b", "\\bwrc\\b", "\\bmotogp\\b", "\\bnascar\\b",
    "\\btest drive unlimited\\b", "\\bsonic racing\\b", "\\bteam sonic racing\\b", "\\bracing\\b",
    "\\bkart racer\\b", "\\bsports games?\\b", "\\bfootball games?\\b", "\\bbasketball games?\\b",
    "\\btennis games?\\b", "\\bgolf games?\\b"
  ].join("|"),
  "i"
);

const WINDS_WAVES_RE = /pok[eé]mon\s+winds|pok[eé]mon\s+waves|\bwinds?\s*(and|&|vs\.?|versus)\s*waves?\b/i;

const SWITCH2_EXCLUSIVE_RE = new RegExp(
  [
    "switch\\s*2[\\s-]*(console\\s+)?exclusive",
    "exclusively\\s+(on|for|to)\\s+(the\\s+)?(nintendo\\s+)?switch\\s*2",
    "only\\s+(on|for)\\s+(the\\s+)?(nintendo\\s+)?switch\\s*2",
    "(nintendo\\s+)?switch\\s*2[\\s-]*only",
    "switch\\s*2\\s+console\\s+exclusive"
  ].join("|"),
  "i"
);

const PLATFORM_WORDS = [
  [/^(pc|windows|steam|mac|macos|linux)$/i, "pc"],
  [/^(ps5|playstation 5)$/i, "ps5"],
  [/^(ps4|playstation 4)$/i, "ps4"],
  [/^(xbox series( x\|s)?|xsx|xbox series x|series x\|s)$/i, "xbox"],
  [/^(xbox one)$/i, "xbox"],
  [/^(switch 2|nintendo switch 2)$/i, "switch2"],
  [/^(switch|nintendo switch)$/i, "switch1"],
  [/^(smartphone|mobile|ios|android)$/i, "mobile"],
  [/^(ps vita|vita|3ds|wii u|wii)$/i, "other"]
];
const OTHER_PLAYABLE = new Set(["pc", "ps5", "ps4", "xbox", "switch1", "mobile", "other"]);

function platformSet(categories) {
  const set = new Set();
  for (const c of categories || []) {
    for (const [re, key] of PLATFORM_WORDS) {
      if (re.test(String(c).trim())) set.add(key);
    }
  }
  return set;
}

function isWindsOrWaves(text) { return WINDS_WAVES_RE.test(text); }

function isHiddenSwitch2Exclusive(text, categories) {
  if (isWindsOrWaves(text)) return false;
  if (SWITCH2_EXCLUSIVE_RE.test(text)) return true;
  const platforms = platformSet(categories);
  if (platforms.has("switch2")) {
    for (const p of platforms) if (OTHER_PLAYABLE.has(p)) return false;
    return true;
  }
  return false;
}

function isSportsOrRacing(text) { return SPORTS_RACING_RE.test(text); }

const RELEASE_TRAILER_RE = /release date|launch(es|ed|ing)?|releases?\b|out now|delayed|delay\b|postponed|trailer|teaser|announce[sd]?|announcement|premiere|new game|unveil|coming to|arrives|windows?\b.*\d{4}/i;
const ANIME_JRPG_RE = /jrpg|anime|final fantasy|dragon quest|persona|tales of|atelier|trails|xenoblade|fire emblem|kingdom hearts|nier|danganronpa|genshin|honkai|zenless|arknights|wuthering waves|granblue|fate\/|fate |neptunia|\bys\b|suikoden|legend of heroes|metaphor|unicorn overlord|octopath|bravely default|live.?a.?live|dragon ball|one piece|naruto|jujutsu|demon slayer|gacha|visual novel|anime game|anime.?style/i;
const TRAILER_RE = /\btrailer\b|\bteaser\b|\bgameplay (reveal|video|footage)\b|\bpremiere\b|\bopening movie\b/i;
const RELEASE_RE = /release date|launch(es|ed|ing)?\b|releases?\b|out now|delayed|delay\b|postponed|release window|coming (out )?(on|in|to)|arrives\b/i;

function classify(item, feed) {
  const title = item.title || "";
  const tags = new Set();
  if (feed.topic === "deals" || item.kind === "deal") tags.add("deals");
  if (feed.topic === "pokemon" || POKEMON_RE.test(title)) tags.add("pokemon");
  if (feed.topic === "jrpg" || ANIME_JRPG_RE.test(title) || POKEMON_RE.test(title)) tags.add("jrpg");
  if (feed.topic === "trending") tags.add("trending");
  if (TRAILER_RE.test(title)) tags.add("trailers");
  if (RELEASE_RE.test(title) || RELEASE_TRAILER_RE.test(title)) tags.add("releases");
  if (ANIME_JRPG_RE.test(title) && feed.topic === "trending") tags.add("jrpg");
  if (tags.size === 0) tags.add("trending");
  return [...tags];
}

/* ===== AI feed rules (same as classify.js) ===== */

const AI_RE = new RegExp(
  [
    "\\bai\\b", "\\ba\\.i\\.", "artificial intelligence", "world models?", "\\bllms?\\b", "\\bgpt[\\w.-]*\\b", "chatgpt",
    "openai", "claude", "anthropic", "gemini", "deepseek", "qwen", "llama", "mistral", "grok",
    "copilot", "cursor", "windsurf", "aider", "cline", "openhands", "codex", "coding agents?",
    "vibe coding", "agent harness", "ai agents?", "open[- ]weights?", "hugging face",
    "model context protocol", "\\bmcp\\b", "prompt engineering", "freebuff"
  ].join("|"),
  "i"
);
const AI_CHEAP_RE = /\bcheap(est)?\b|\blow[- ]cost\b|\baffordable\b|\bfree models?\b|\bopen[- ]weights?\b|\bopen[- ]source (ai )?models?\b|deepseek|qwen|llama|mistral|gemini flash|gpt-oss|\bmini\b|\bnano\b|price[- ]to[- ]performance|cost per token|\bbenchmarks?\b/i;
const AI_PRICING_RE = /\bpricing\b|\bprices?\b|\bprice cuts?\b|\bper token\b|token cost|\bdeals?\b|\bdiscounts?\b|\b\d{1,2}\s*%\s*off\b|\bcoupons?\b|\bpromos?\b|\bpromotions?\b|\bfree credits?\b|\bfree tier\b|\bcredits\b|\bgiveaways?\b|\bfree trials?\b|\bcheaper than\b|\$/i;
const AI_AGENTS_RE = /\bagents?\b|\bagentic\b|copilot|cursor|windsurf|aider|cline|openhands|codex|claude code|gemini cli|coding agents?|harness|\bvibe coding\b|ai pair programmer|\bmcp\b|\bcli\b/i;
const AI_APPS_RE = /android app|\bapk\b|play store|\bweb apps?\b|no[- ]code|low[- ]code|app builder|build an app|for beginners|\btutorials?\b|how to build|without code/i;

function isAiRelevant(text) {
  return AI_RE.test(String(text || ""));
}

function classifyAi(item, feed) {
  const hay = `${item.title || ""}\n${item.summary || ""}`;
  const tags = new Set();
  if (feed.topic === "cheap" || AI_CHEAP_RE.test(hay)) tags.add("cheap");
  if (feed.topic === "pricing" || item.kind === "deal" || AI_PRICING_RE.test(hay)) tags.add("pricing");
  if (feed.topic === "agents" || AI_AGENTS_RE.test(hay)) tags.add("agents");
  if (feed.topic === "apps" || AI_APPS_RE.test(hay)) tags.add("apps");
  if (tags.size === 0) tags.add(feed.topic || "cheap");
  return [...tags];
}

/* ===== Settings ===== */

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
const MAX_CONTENT_CHARS = 12000;
// Total wait for all feeds in one refresh. A hung feed must not hold the first
// page load for tens of seconds. Same budget and helper as server.js.
const FEED_BUDGET_MS = 5000;

const FEED_IDS = ["game", "ai"];
const FEED_SETTINGS = {
  game: { list: FEEDS, maxPerFeed: MAX_PER_FEED, newsWindowH: NEWS_WINDOW_H, dealWindowH: DEAL_WINDOW_H },
  ai: { list: AI_FEEDS, maxPerFeed: AI_MAX_PER_FEED, newsWindowH: AI_NEWS_WINDOW_H, dealWindowH: AI_DEAL_WINDOW_H }
};
// One state per feed. Plain data only, never a Promise (see completeArticle).
const feedsState = {
  game: { memCache: { time: 0, data: null }, refreshing: false, light: { data: null, json: "" }, lastSources: [] },
  ai: { memCache: { time: 0, data: null }, refreshing: false, light: { data: null, json: "" }, lastSources: [] }
};
function feedIdOf(v) { return v === "ai" ? "ai" : "game"; }
// Whole /api/article work must finish inside the client 12 s timeout, so a
// slow chain of reader services can never hang the sheet.
const ARTICLE_BUDGET_MS = 10500;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const articleCache = new Map(); // link -> { content, image }
// Keep the article cache from growing without bound. Evict the oldest entry
// instead of clearing everything, so a busy day does not re-run readers.
function trimArticleCache() {
  while (articleCache.size > 280) {
    const first = articleCache.keys().next().value;
    if (first === undefined) break;
    articleCache.delete(first);
  }
}
const imageCache = new Map(); // cache key -> { type, buf, cc }
const IMAGE_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const RESIZED_MAX_AGE = 604800;
const FULL_MAX_AGE = 86400;
let imageCacheBytes = 0;
let allowedImages = new Set();
const resizeRetryAt = new Map(); // cache key -> retry time after a resize helper failure

// Small error counts sent by the page (for example article timeouts). Plain
// numbers only, never Promises. Shown in /api/health.
const clientErrors = Object.create(null);
const CLIENT_ERROR_KEYS = new Set(["article_timeout", "article_fail", "article_short", "image_fail", "feed_fail", "storage_fail", "sw_fail", "late_fail"]);
function noteClientError(k) {
  if (!CLIENT_ERROR_KEYS.has(k)) return;
  clientErrors[k] = Math.min(1000000, (clientErrors[k] || 0) + 1);
}

// Images are cached at the edge too, so every Worker copy and every visitor in
// the same area gets the same resized picture at once.
function imageEdgeKey(key) {
  return "https://daily-game-feed.internal/img/" + hashId(key);
}
async function readImageEdge(key) {
  if (typeof caches === "undefined" || !caches.default) return null;
  try {
    const hit = await caches.default.match(imageEdgeKey(key));
    if (!hit) return null;
    const type = hit.headers.get("content-type") || "image/webp";
    const cc = hit.headers.get("cache-control") || "public, max-age=86400";
    const buf = await hit.arrayBuffer();
    if (!buf || buf.byteLength === 0) return null;
    return { type, buf, cc };
  } catch { return null; }
}
// An image found inside a story page (for example og:image for a feed item
// with no picture) must be allowed on every Worker copy, not only the one that
// fetched the article. A tiny edge marker shares that permission.
function allowedImageKey(u) {
  return "https://daily-game-feed.internal/allowed/" + hashId(u);
}
const markedImages = new Set();
async function rememberAllowedImage(ctx, u) {
  if (!u) return;
  allowedImages.add(u);
  if (typeof caches === "undefined" || !caches.default) return;
  // Write the marker the first time this Worker copy sees the image. Wait for
  // it before the article reply leaves, so the very next image request on any
  // Worker copy already finds it. Later replies skip the write, which keeps
  // them fast.
  if (markedImages.has(u)) return;
  markedImages.add(u);
  if (markedImages.size > 4000) markedImages.clear();
  try {
    await caches.default.put(allowedImageKey(u), new Response("1", { headers: { "Cache-Control": "public, max-age=86400" } }));
  } catch { /* the allow-list in memory still works */ }
}
// Only images of current stories in either feed may go through /api/img.
// Article-derived images (rememberAllowedImage) stay allowed through their
// edge marker, so a rebuilt set never drops them.
function rebuildAllowedImages() {
  const next = new Set();
  for (const id of FEED_IDS) {
    const data = feedsState[id].memCache.data;
    if (!data) continue;
    for (const it of data.items) if (it.image) next.add(it.image);
  }
  allowedImages = next;
}

// The light JSON for both feeds is rebuilt when an image or full flag changes.
function invalidateLightJson() {
  for (const id of FEED_IDS) feedsState[id].light = { data: null, json: "" };
}

function findCachedStory(id) {
  for (const fid of FEED_IDS) {
    const data = feedsState[fid].memCache.data;
    const item = data && data.items.find((it) => it.id === id);
    if (item) return item;
  }
  return null;
}

async function isAllowedImage(u) {
  if (allowedImages.has(u)) return true;
  if (typeof caches === "undefined" || !caches.default) return false;
  try {
    const hit = await caches.default.match(allowedImageKey(u));
    if (hit) { allowedImages.add(u); return true; }
  } catch { /* ignore */ }
  return false;
}
function writeImageEdge(ctx, key, type, buf, cc) {
  if (typeof caches === "undefined" || !caches.default) return;
  const put = caches.default.put(
    imageEdgeKey(key),
    new Response(buf, { headers: { "Content-Type": type, "Cache-Control": cc } })
  ).catch(() => {});
  if (ctx && ctx.waitUntil) { try { ctx.waitUntil(put); } catch { /* ignore */ } return; }
  return put;
}

// Keep the image cache under its byte and entry limits by dropping the oldest
// entries only, not the whole cache (repeated clears caused re-downloads).
function putImageCache(key, type, buf, cc) {
  const size = buf.byteLength || 0;
  if (imageCache.has(key)) {
    const old = imageCache.get(key);
    imageCacheBytes -= (old && old.buf && old.buf.byteLength) || 0;
    imageCache.delete(key);
  }
  imageCache.set(key, { type, buf, cc: cc || "public, max-age=" + FULL_MAX_AGE });
  imageCacheBytes += size;
  while ((imageCacheBytes > IMAGE_CACHE_MAX_BYTES || imageCache.size > 300) && imageCache.size > 1) {
    const firstKey = imageCache.keys().next().value;
    const old = imageCache.get(firstKey);
    imageCacheBytes -= (old && old.buf && old.buf.byteLength) || 0;
    imageCache.delete(firstKey);
  }
}

/* ===== Feed parsing (same as server.js) ===== */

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
      return "";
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
  return a.replace(/\s+/g, " ").trim().slice(0, 60).trim();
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
  const html = contentHtml || "";
  const m = html.match(/<img[^>]+(?:src|data-src)\s*=\s*["']([^"']+)["']/i);
  return m ? decodeEntities(m[1]) : "";
}

function parseDate(s) {
  if (!s) return null;
  const d = new Date(s.trim());
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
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
      return parseFeed(await res.text(), feed);
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && deadline - Date.now() > pause + 300) await new Promise((r) => setTimeout(r, pause));
    }
  }
  throw lastErr || new Error("Feed timed out");
}

// Video pages (for example GameSpot /videos/...) carry only a short
// description. The card marks them as video, and the article sheet points to
// the video page instead of asking for text that does not exist.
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
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "at", "by", "with", "from", "as", "is", "are",
  "its", "it", "this", "that", "new", "will", "has", "have", "be", "into", "after", "about", "over", "up",
  "out", "more", "than", "but", "not"
]);

function titleTokens(t) {
  return new Set(
    normalizeTitle(t).split(" ").filter((w) => (w.length > 1 || /^\d$/.test(w)) && !STOP_WORDS.has(w))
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

/* ===== Deal duplicates (same in server.js) ===== */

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

/* ===== Article extraction (same as server.js) ===== */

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
  const html = fragment.replace(/<(script|style|noscript|nav|header|footer|aside|form|iframe|svg|figure|button)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const out = [];
  const pRe = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = pRe.exec(html))) {
    const inner = m[1];
    const text = stripHtml(inner);
    if (text.length < 40) continue;
    if (JUNK_PARA_RE.test(text)) continue;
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
  const body = html;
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
  const sum = (arr) => arr.reduce((n, p) => n + p.length, 0);
  if (sum(paragraphs) < 250) {
    const all = wholeParas || paragraphsFromHtml(body);
    wholeParas = all;
    if (sum(all) > sum(paragraphs)) { paragraphs = all; exact = false; }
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

async function fetchArticleDetails(link, timeoutMs = 7000) {
  const res = await fetch(link, {
    headers: {
      "User-Agent": BROWSER_UA,
      Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (type && !/text\/html|application\/xhtml/i.test(type)) throw new Error("Not a web page");
  return extractArticle(await res.text());
}

function cleanMarkdownLine(line) {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFromMarkdown(md) {
  if (!md) return { content: "", image: "" };
  const marker = md.indexOf("Markdown Content:");
  const body = marker >= 0 ? md.slice(marker + "Markdown Content:".length) : md;
  const lines = body.split(/\r?\n/);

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
    while (line.startsWith(">")) line = line.slice(1).trim();
    if (!line) continue;
    if (/^#{1,6}\s*(comments?|related|more from|trending|share|tags?|about the author|leave a (reply|comment)|discussion|recommended|you may also like|upcoming events|what'?s popular|game info|company profile|recent comments)\b/i.test(line)) { stopped = true; continue; }
    if (/^(Comments?|Related|More from|Trending|Share|Tags|Leave a Reply)\b/i.test(line)) { stopped = true; continue; }
    const imgMatch = line.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)[^)]*\)/);
    if (imgMatch) { if (!image) image = imgMatch[1]; continue; }
    if (/^(\*|-)\s+\[/.test(line)) continue;
    if (/^\[(Video|Image|Embed|Audio)/i.test(line)) continue;
    if (/^#+\s/.test(line)) continue;
    if (/^\|/.test(line)) continue;
    if (/^\d+:\d+/.test(line)) continue;
    if (/^\[.*\]\(.*\)$/.test(line)) continue;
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

async function fetchArticleViaReader(link, timeoutMs = 9000) {
  const res = await fetch("https://r.jina.ai/" + link, {
    headers: { "User-Agent": BROWSER_UA, Accept: "text/plain" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`Reader HTTP ${res.status}`);
  return extractFromMarkdown(await res.text());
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

function absoluteUrl(u, base) {
  try { return new URL(u, base).toString(); } catch { return u; }
}

function applyArticle(item, details, fromReader) {
  if (!details) return;
  const beforeImage = item.image;
  const beforeFull = !!item.full;
  const beforeSummary = item.summary;
  if (details.content && details.content.length > (item.content || "").length + 40) item.content = details.content;
  if (!item.image && details.image) item.image = absoluteUrl(details.image, item.link);
  // Some feeds (for example TLDR AI) send only a title. Use the start of the
  // article text as the card teaser.
  if (!item.summary && details.content) {
    const t = String(details.content).replace(/\s+/g, " ").trim();
    if (t) item.summary = t.length > 300 ? t.slice(0, 300).replace(/\s+\S*$/, "") + "..." : t;
  }
  if (item.image) allowedImages.add(item.image);
  // A reader returns the whole page text, and the page's own article container
  // holds the whole story. When there is real text (150+ chars), the story is
  // complete even if it is short. No text means no "full" flag.
  const readerText = fromReader || details.fromReader;
  if ((item.content || "").length >= 500 || (readerText && (details.content || "").length >= 150) || details.exact) item.full = true;
  // The light feed JSON is reused; rebuild it when an image, summary or full flag grows.
  if (item.image !== beforeImage || !!item.full !== beforeFull || item.summary !== beforeSummary) invalidateLightJson();
}

async function completeArticleOnce(item) {
  if (item.full) return { ok: true };
  const cached = articleCache.get(item.link);
  if (cached && cached.content) {
    applyArticle(item, cached);
    if (item.full) return { ok: true };
  }
  let ok = false;
  // Every fetch shares one time budget, so the response arrives before the
  // page's 12 s timeout even when a reader service is slow.
  const deadline = Date.now() + ARTICLE_BUDGET_MS;
  const left = () => deadline - Date.now();
  // Direct page load first (fast on many sites), then the reader services.
  if (left() > 700) {
    try {
      const details = await fetchArticleDetails(item.link, Math.max(800, Math.min(7000, left())));
      if (details.content || details.image) {
        trimArticleCache();
        articleCache.set(item.link, details);
        applyArticle(item, details);
        ok = true;
      }
    } catch { /* blocked; try the readers */ }
  }
  const len = (item.content || "").length;
  if (!item.full && len < 500) {
    for (const reader of [fetchArticleViaTranslateProxy, fetchArticleViaReader, fetchArticleViaUrlToMarkdown]) {
      if (item.full) break;
      if (left() < 700) break;
      try {
        const details = await reader(item.link, Math.max(800, Math.min(9000, left())));
        if (details.content && details.content.length > 0) {
          trimArticleCache();
          articleCache.set(item.link, Object.assign({}, details, { fromReader: true }));
          applyArticle(item, details, true);
          ok = true;
          break;
        }
        // Reader gave no usable text (for example a video page). Try the next
        // one; if none works, keep the teaser and the calm note.
      } catch { /* try the next reader */ }
    }
  }
  if (item.full) ok = true;
  return { ok };
}

// Note: never store a Promise in a global here. Workers tie a Promise to the
// request that made it. If that request ends early (the user reloads or
// closes the page), the Promise can never finish, and every later request
// that awaits it fails with a 500 error. Share only plain data (objects,
// strings, numbers), never Promises.
async function completeArticle(item) {
  if (item.full) return { ok: true };
  return completeArticleOnce(item);
}

/* ===== Feed build ===== */

function hashId(s) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 16777619);
    h2 ^= c; h2 = Math.imul(h2, 2246822519);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0").slice(0, 4);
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
      id: hashId(linkKey),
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


// warm=false skips the top-image warm-up. Health checks and the cron run call
// refresh for both feeds in one invocation; image warming would push that past
// the Worker subrequest limit and make the AI sources fail.
async function refresh(feedId, ctx, warm = true) {
  // Each request does its own refresh. Do not share an in-flight Promise
  // between requests (see the note above completeArticle).
  const fs = feedsState[feedId];
  const cfg = FEED_SETTINGS[feedId];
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
  fs.lastSources = sources;
  const built = buildFeed(all, feedId);
  // If every feed failed or gave nothing, keep the last good feed.
  if (built.items.length === 0 && fs.memCache.data && fs.memCache.data.items.length) {
    fs.memCache.time = Date.now() - CACHE_TTL_MS + 60 * 1000; // try again in a minute
    fs.memCache.keepStale = true; // keep serving the last good feed during a total outage
    return fs.memCache.data;
  }
  // Never cache or return an empty feed when there is no previous one.
  if (built.items.length === 0) {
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
  fs.memCache = { time: anyFailed ? Date.now() - CACHE_TTL_MS + PARTIAL_CACHE_TTL_MS : Date.now(), data };
  rebuildAllowedImages();
  // Keep the edge copy fresh too, so a new Worker instance answers at once.
  // Write it in the background so the refresh reply is not held up. Complete
  // and partial feeds both get the full 1-hour edge lifetime: getNews(),
  // useFreshEdgeFeed() and the page preload accept either as stale for that
  // hour, so an isolate restart stays warm while a partial feed retries.
  if (typeof caches !== "undefined" && caches.default) {
    const put = caches.default.put(
      feedCacheKey(feedId),
      new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + STALE_WINDOW_MS / 1000 } })
    ).catch(() => {});
    if (ctx && ctx.waitUntil) { try { ctx.waitUntil(put); } catch { /* ignore */ } }
  }
  // Put the top story pictures in the edge cache now, so the first visitor
  // in each area gets them at once instead of waiting for a resize helper.
  if (warm) warmImagesOnce(data, ctx);
  return data;
}

// Fetch a resized WebP from wsrv.nl or wp.com Photon, whichever answers first.
// Returns { type, buf } or null. Shared by /api/img and the warm-up task.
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
      const buf = await r.arrayBuffer();
      if (buf.byteLength === 0 || buf.byteLength > 4 * 1024 * 1024) throw new Error("bad size");
      return { type, buf };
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

// Some feeds send a small thumbnail link (for example -150x84.jpg or ?w=300).
// Ask for the same picture in a larger size, so the 600 px card copy is sharp.
// Only well-known shapes are changed: a WordPress size suffix under 500 px,
// and a w or width query value under 500. The caller falls back to the
// original link when the larger copy cannot be loaded.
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
// main picture before /app.js and /api/news finish. Same as server.js.
function firstStoryImageLink(items) {
  const first = (items || []).find((it) => it && it.image && /^https?:\/\//i.test(it.image));
  if (!first) return "";
  const hq = isSmallImageUrl(first.image) ? "&hq=1" : "";
  const id = first.id ? "&id=" + encodeURIComponent(first.id) : "";
  return "</api/img?u=" + encodeURIComponent(first.image) + "&w=600" + hq + id + ">; rel=preload; as=image; fetchpriority=high";
}

// Strip CSS comments, indentation and blank lines before inlining. Same
// helper text as server.js.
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
// Same helper text as server.js.
function inlineCssIntoIndexHtml(html, css) {
  const styleTag = "<style>\n" + minifyCss(css) + "\n</style>";
  return html.replace(/[ \t]*<link\b[^>]*href="\/style\.css"[^>]*>[ \t]*\r?\n?/gi, (tag) => {
    if (!/\brel=["']stylesheet["']/i.test(tag)) return "";
    return styleTag + "\n";
  });
}

// Strip full-line comments, indentation and blank lines from the boot script.
// Same helper as server.js. It works line by line and never joins lines, so
// strings, regular expressions and semicolon insertion behave the same.
function minifyJs(source) {
  if (source.includes("`")) return source;
  return source
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("//"))
    .join("\n") + "\n";
}

function shortHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

// Serve the scripts minified, cached per asset version. Cloudflare's edge
// does the Brotli compression, so no encoding header is set here.
const scriptCache = new Map();
async function serveMinifiedScript(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const res = await env.ASSETS.fetch(new Request(request.url, { method: "GET" }));
  if (!res || res.status !== 200) return null;
  let src;
  try { src = await res.text(); } catch { return null; }
  const pathname = new URL(request.url).pathname;
  const key = pathname + "|" + (res.headers.get("etag") || shortHash(src) + "-" + src.length);
  let hit = scriptCache.get(key);
  if (!hit) {
    const body = minifyJs(src);
    hit = { body, etag: '"' + shortHash(body) + '"' };
    scriptCache.set(key, hit);
    if (scriptCache.size > 8) scriptCache.clear();
  }
  const headers = new Headers();
  headers.set("Content-Type", res.headers.get("content-type") || "text/javascript; charset=utf-8");
  headers.set("Cache-Control", res.headers.get("cache-control") || "public, max-age=60, stale-while-revalidate=604800");
  headers.set("ETag", hit.etag);
  headers.set("X-Content-Type-Options", "nosniff");
  const inm = request.headers.get("if-none-match") || "";
  if (inm.split(",").some((tag) => { const t = tag.trim(); return t === hit.etag || t === "W/" + hit.etag; })) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : hit.body, { status: 200, headers });
}

// Warm the edge cache with the first 6 pictures of the feed, 600 px WebP only
// (the size the page asks for). 6 keeps the warm jobs inside the Worker
// subrequest budget so live partial feeds are not dropped.
async function warmTopImages(items) {
  if (typeof caches === "undefined" || !caches.default) return;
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
    try {
      if (imageCache.has(cacheKey)) return;
      if (await readImageEdge(cacheKey)) return;
      const retryAt = Date.now() + 10 * 60 * 1000;
      if (resizeRetryAt.get(cacheKey) > Date.now()) return;
      let got = await resizedImage(job.big, job.bigTarget, WARM_W);
      if (!got && job.big !== job.u) got = await resizedImage(job.u, job.target, WARM_W);
      if (!got) { resizeRetryAt.set(cacheKey, retryAt); return; }
      resizeRetryAt.delete(cacheKey);
      const cc = "public, max-age=" + RESIZED_MAX_AGE + ", immutable";
      putImageCache(cacheKey, got.type, got.buf, cc);
      await writeImageEdge(null, cacheKey, got.type, got.buf, cc);
    } catch { /* warming is optional */ }
  };
  const workers = Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (next < jobs.length) await runOne(jobs[next++]);
  });
  await Promise.all(workers);
}

// Warm each feed's top pictures once per data object, using the request's
// waitUntil. /api/news calls this for a feed served from an older cache or a
// health lookup, so the first image is warm before the first visitor needs it.
const warmedFeedData = new WeakSet();
function warmImagesOnce(data, ctx) {
  if (!data || warmedFeedData.has(data)) return;
  if (!ctx || !ctx.waitUntil) return;
  warmedFeedData.add(data);
  try { ctx.waitUntil(warmTopImages(data.items).catch(() => {})); } catch { /* optional */ }
}

const FEED_CACHE_KEY = "https://daily-game-feed.internal/news";
function feedCacheKey(feedId) { return FEED_CACHE_KEY + ":" + feedId; }

function articleEdgeKey(id) {
  return "https://daily-game-feed.internal/article/" + encodeURIComponent(id);
}

// Full articles are cached at the edge by story id, so other Worker instances
// (and visits after a restart) answer in milliseconds instead of running the
// reader chain again.
async function readArticleEdge(id) {
  if (typeof caches === "undefined" || !caches.default) return null;
  try {
    const hit = await caches.default.match(articleEdgeKey(id));
    if (!hit) return null;
    const data = await hit.json();
    if (!data || typeof data.content !== "string") return null;
    return data;
  } catch { return null; }
}

function writeArticleEdge(ctx, id, payload) {
  if (typeof caches === "undefined" || !caches.default) return;
  // A full article stays valid for an hour. A teaser-only result (for example
  // a video page) is kept 10 minutes so a slow reader chain is not repeated on
  // every open, but a later open still tries again.
  const maxAge = payload.full ? 3600 : 600;
  const put = caches.default.put(
    articleEdgeKey(id),
    new Response(JSON.stringify(payload), { headers: { "Content-Type": "application/json", "Cache-Control": "max-age=" + maxAge } })
  ).catch(() => {});
  if (ctx && ctx.waitUntil) { try { ctx.waitUntil(put); } catch { /* ignore */ } return; }
  return put;
}

// The page does not need the long article text for every story. Send only the
// list data; the full text loads from /api/article when a story is opened.
// Serialize once per feed object, so warm hits do no mapping or JSON work.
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
  const json = JSON.stringify(light);
  fs.light = { data, json };
  return json;
}

function startBackgroundRefresh(feedId, ctx, warm = true) {
  const fs = feedsState[feedId];
  if (!ctx || !ctx.waitUntil || fs.refreshing) return;
  fs.refreshing = true;
  try {
    ctx.waitUntil(refresh(feedId, ctx, warm).catch(() => {}).finally(() => { fs.refreshing = false; }));
  } catch { fs.refreshing = false; }
}

// A partial feed is fresh for only 2 minutes, but it may be served stale for
// the full hour. Measure that window from generatedAt, not from memCache.time,
// which useFeed() shifts so the 2-minute partial fresh TTL works with
// CACHE_TTL_MS. Same helper and behavior as server.js.
function feedAgeMs(data) {
  const gen = Date.parse((data && data.generatedAt) || "");
  return Number.isFinite(gen) ? Math.max(0, Date.now() - gen) : Infinity;
}
function feedFreshTtlMs(data) {
  return data && data.partial ? PARTIAL_CACHE_TTL_MS : CACHE_TTL_MS;
}

function useFeed(feedId, data) {
  const gen = Date.parse(data.generatedAt || 0);
  const age = Math.max(0, Date.now() - gen);
  // A partial feed is fresh only until 2 minutes after it was generated, even
  // if this instance read the edge copy late. The stale window uses
  // generatedAt (see feedAgeMs), so this shifted timer does not shorten it.
  const time = data.partial
    ? (Number.isFinite(gen) ? gen + PARTIAL_CACHE_TTL_MS - CACHE_TTL_MS : Date.now() - CACHE_TTL_MS + PARTIAL_CACHE_TTL_MS)
    : Date.now() - age;
  feedsState[feedId].memCache = { time, data };
  rebuildAllowedImages();
  return data;
}

// Read a feed edge copy under an hour old without ever starting a feed refresh.
// Used by /api/img on a cold isolate: it may fill the image allow-list from an
// existing feed, but an arbitrary image request must not fetch 18-40 feeds.
// Complete and partial copies are accepted for the same hour; the short partial
// freshness still applies to later /api/news decisions via useFeed().
async function useFreshEdgeFeed(feedId) {
  if (typeof caches === "undefined" || !caches.default) return null;
  try {
    const hit = await caches.default.match(feedCacheKey(feedId));
    if (!hit) return null;
    const data = await hit.json();
    if (data && Array.isArray(data.items) && data.items.length && feedAgeMs(data) < STALE_WINDOW_MS) {
      return useFeed(feedId, data);
    }
  } catch { /* cache is optional */ }
  return null;
}

async function getNews(feedId, force, ctx, warm = true) {
  const fs = feedsState[feedId];
  const now = Date.now();
  if (!force && fs.memCache.data && now - fs.memCache.time < CACHE_TTL_MS) return fs.memCache.data;
  // A cached feed under an hour old is sent at once. It updates in the
  // background, so the page opens fast and no request waits for the feeds.
  // A partial feed's 2-minute fresh TTL has already expired here, so this is
  // its retry point. A partial feed older than 1 hour waits for the refresh
  // like any other expired cache.
  if (!force && fs.memCache.data && (fs.memCache.keepStale || feedAgeMs(fs.memCache.data) < STALE_WINDOW_MS)) {
    startBackgroundRefresh(feedId, ctx, warm);
    return fs.memCache.data;
  }
  if (!force && typeof caches !== "undefined" && caches.default) {
    try {
      const hit = await caches.default.match(feedCacheKey(feedId));
      if (hit) {
        const data = await hit.json();
        const age = feedAgeMs(data);
        // Use complete and partial edge copies for the full hour. If a copy
        // passed its fresh TTL (10 minutes complete, 2 minutes partial), show
        // it at once and refresh in the background.
        if (data && Array.isArray(data.items) && data.items.length && age < STALE_WINDOW_MS) {
          useFeed(feedId, data);
          if (age >= feedFreshTtlMs(data)) startBackgroundRefresh(feedId, ctx, warm);
          return data;
        }
      }
    } catch { /* cache is optional */ }
  }
  try {
    return await refresh(feedId, ctx, warm);
  } catch (err) {
    if (fs.memCache.data) return fs.memCache.data;
    throw err;
  }
}

/* ===== Routes ===== */

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }
  });
}

async function handleApi(request, url, ctx) {
  if (url.pathname === "/api/news") {
    try {
      const feedId = feedIdOf(url.searchParams.get("feed"));
      const data = await getNews(feedId, url.searchParams.get("refresh") === "1", ctx);
      // If a background refresh is already running it will warm the new data;
      // otherwise make sure this feed's first pictures are warm too.
      if (!feedsState[feedId].refreshing) warmImagesOnce(data, ctx);
      return new Response(lightFeedJson(feedId, data), {
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
      });
    } catch (err) {
      return json({ error: String(err && err.message || err) }, 500);
    }
  }

  if (url.pathname === "/api/article") {
    const id = url.searchParams.get("id") || "";
    if (!id) return json({ error: "Story not found" }, 404);
    let item = findCachedStory(id);
    let anyFeed = false;
    for (const fid of FEED_IDS) if (feedsState[fid].memCache.data) anyFeed = true;
    if (!item) {
      // Cold start: let each feed load, then look in it.
      for (const fid of FEED_IDS) {
        try {
          // Load feeds for the story only; image warming would use subrequests
          // that the article fetch needs.
          const data = await getNews(fid, false, ctx, false);
          anyFeed = true;
          const it = data.items.find((x) => x.id === id);
          if (it) { item = it; break; }
        } catch { /* try the next feed */ }
      }
    }
    if (!item) return json({ error: anyFeed ? "Story not found" : "No news" }, anyFeed ? 404 : 503);
    // Already complete in this instance: answer at once.
    if (item.full && item.content) {
      return json({ id: item.id, content: item.content, image: item.image, full: true, ok: true });
    }
    // Another instance may have finished this story already.
    const edge = await readArticleEdge(id);
    if (edge) {
      const beforeImage = item.image, beforeFull = !!item.full;
      if (edge.content && edge.content.length > (item.content || "").length + 40) item.content = edge.content;
      if (!item.image && edge.image) item.image = edge.image;
      if (edge.full) item.full = true;
      if (item.image !== beforeImage || !!item.full !== beforeFull) invalidateLightJson();
      if (item.image) await rememberAllowedImage(ctx, item.image);
      return json({ id: item.id, content: item.content, image: item.image, full: !!item.full, ok: !!(edge.ok || edge.full) });
    }
    let result = { ok: false };
    try { result = await completeArticle(item); } catch { /* keep the teaser */ }
    if (item.image) await rememberAllowedImage(ctx, item.image);
    const payload = { id: item.id, content: item.content, image: item.image, full: !!item.full, ok: !!(result && result.ok) };
    try { await writeArticleEdge(ctx, id, payload); } catch { /* cache is optional */ }
    return json(payload);
  }

  if (url.pathname === "/api/health") {
    // Quick status for uptime checkers: uses the cached feeds and never waits for a refresh.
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
          // No image warm-up here: both feeds share one subrequest budget.
          const data = await getNews(fid, false, ctx, false);
          const failed = data.sources.filter((s) => !s.ok);
          const feedOk = failed.length === 0 && data.items.length > 0;
          if (!feedOk) ok = false;
          stories += data.items.length;
          if (data.generatedAt && (!generatedAt || data.generatedAt > generatedAt)) generatedAt = data.generatedAt;
          for (const s of data.sources) flatSources.push({ name: s.name, ok: s.ok, count: s.count, feed: fid });
          for (const s of failed) failedNames.push(s.name);
          feedsOut[fid] = {
            ok: feedOk,
            generatedAt: data.generatedAt,
            stories: data.items.length,
            sources: data.sources.map((s) => ({ name: s.name, ok: s.ok, count: s.count })),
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
      return json(payload, ok ? 200 : 503);
    } catch (err) {
      return json({ ok: false, error: String(err && err.message || err) }, 503);
    }
  }

  // Small error counters from the page. GET only, fixed key names, no story
  // data, so it stays light and safe to call with keepalive.
  if (url.pathname === "/api/report") {
    noteClientError(url.searchParams.get("k") || "");
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }

  if (url.pathname === "/api/img") {
    const u = url.searchParams.get("u") || "";
    let target = null;
    try { target = new URL(u); } catch { target = null; }
    if (!target || !/^https?:$/.test(target.protocol)) {
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
    const wRaw = parseInt(url.searchParams.get("w") || "", 10);
    const w = Number.isFinite(wRaw) && wRaw >= 120 && wRaw <= 1600 ? wRaw : 0;
    // A small feed thumbnail is swapped for a larger copy of the same picture.
    // The cache key follows that larger link, so an old soft copy is not reused.
    const big = upgradeSmallImageUrl(u);
    let bigTarget = target;
    if (big !== u) { try { bigTarget = new URL(big); } catch { bigTarget = target; } }
    const cacheKey = w ? big + "#" + w : big;

    // 1. Memory, then the shared edge cache. Both only hold images that
    // passed the allow-list before, so a hit needs no feed wait at all.
    const memHit = imageCache.get(cacheKey);
    if (memHit) {
      imageCache.delete(cacheKey);
      imageCache.set(cacheKey, memHit);
      return new Response(memHit.buf, { headers: { "Content-Type": memHit.type, "Cache-Control": memHit.cc } });
    }
    const edgeHit = await readImageEdge(cacheKey);
    if (edgeHit) {
      putImageCache(cacheKey, edgeHit.type, edgeHit.buf, edgeHit.cc);
      return new Response(edgeHit.buf, { headers: { "Content-Type": edgeHit.type, "Cache-Control": edgeHit.cc } });
    }

    // A fresh worker may not have the feeds in memory yet. Fill the allow-list
    // from an already-warm feed (memory or edge cache) only; never start a
    // full feed refresh just for an arbitrary image request.
    if (!(await isAllowedImage(u))) {
      for (const fid of FEED_IDS) {
        if (feedsState[fid].memCache.data) continue;
        try { await useFreshEdgeFeed(fid); } catch { /* keep the 404 below */ }
        if (await isAllowedImage(u)) break;
      }
    }
    // A story without a feed picture can get one from its article page (for
    // example og:image). The page sends the story id with the image request, so
    // any Worker copy can allow it when the picture is from the same site as
    // the story link.
    if (!(await isAllowedImage(u))) {
      const sid = url.searchParams.get("id") || "";
      const story = sid ? findCachedStory(sid) : null;
      if (story && /^https?:\/\//i.test(story.link)) {
        try {
          const base = (h) => h.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
          const sh = base(new URL(story.link).hostname);
          const ih = base(target.hostname);
          if (sh && ih && sh === ih) allowedImages.add(u);
        } catch { /* keep the 404 below */ }
      }
    }
    if (!(await isAllowedImage(u))) {
      return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }

    // 2. A smaller WebP copy for phones: much less data, fast on slow phones.
    // Try wsrv.nl and wp.com Photon in parallel, so one slow helper cannot hold
    // up the feed. If both fail, serve the full image from its own cache key.
    if (w) {
      const retryAllowed = !(resizeRetryAt.get(cacheKey) > Date.now());
      if (retryAllowed) {
        let got = await resizedImage(big, bigTarget, w);
        // The larger copy did not load: use the feed link as it came.
        if (!got && big !== u) got = await resizedImage(u, target, w);
        if (got) {
          resizeRetryAt.delete(cacheKey);
          const cc = "public, max-age=" + RESIZED_MAX_AGE + ", immutable";
          putImageCache(cacheKey, got.type, got.buf, cc);
          writeImageEdge(ctx, cacheKey, got.type, got.buf, cc);
          return new Response(got.buf, { headers: { "Content-Type": got.type, "Cache-Control": cc } });
        }
        resizeRetryAt.set(cacheKey, Date.now() + 10 * 60 * 1000);
        if (resizeRetryAt.size > 500) {
          const now = Date.now();
          for (const [k, t] of resizeRetryAt) if (t <= now) resizeRetryAt.delete(k);
        }
      }
    }
    // Full-size copy. It has its own cache key, so a resize outage never pins
    // a big non-immutable file in the resized slot forever. A retry after ten
    // minutes can still replace it with a small WebP copy.
    const fullKey = big;
    const fullMem = imageCache.get(fullKey);
    if (fullMem && fullKey !== cacheKey) {
      imageCache.delete(fullKey);
      imageCache.set(fullKey, fullMem);
      return new Response(fullMem.buf, { headers: { "Content-Type": fullMem.type, "Cache-Control": fullMem.cc } });
    }
    const fullEdge = await readImageEdge(fullKey);
    if (fullEdge) {
      putImageCache(fullKey, fullEdge.type, fullEdge.buf, fullEdge.cc);
      return new Response(fullEdge.buf, { headers: { "Content-Type": fullEdge.type, "Cache-Control": fullEdge.cc } });
    }
    try {
      const fetchImage = async (src, referer) => {
        const r = await fetch(src, {
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            ...(referer ? { Referer: referer } : {})
          },
          signal: AbortSignal.timeout(9000)
        });
        const type = (r.headers.get("content-type") || "").split(";")[0].trim();
        if (!r.ok || !type.startsWith("image/")) throw new Error("Not an image");
        const buf = await r.arrayBuffer();
        if (buf.byteLength === 0 || buf.byteLength > 8 * 1024 * 1024) throw new Error("Bad image size");
        return { type, buf };
      };
      let got;
      try {
        got = await fetchImage(big, bigTarget.origin + "/");
      } catch {
        if (big !== u) {
          try { got = await fetchImage(u, target.origin + "/"); } catch { got = undefined; }
        }
      }
      if (!got) got = await fetchImage("https://i0.wp.com/" + target.host + target.pathname + target.search, "");
      const cc = "public, max-age=" + FULL_MAX_AGE;
      putImageCache(fullKey, got.type, got.buf, cc);
      writeImageEdge(ctx, fullKey, got.type, got.buf, cc);
      return new Response(got.buf, { headers: { "Content-Type": got.type, "Cache-Control": cc } });
    } catch {
      return new Response("Could not load image", { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  }

  return json({ error: "Not found" }, 404);
}

// ===== Daily health check (Cloudflare cron trigger, see wrangler.jsonc) =====
// Reads every feed fresh. If a feed fails or the feed is nearly empty, it sends
// one short message to ALERT_WEBHOOK_URL (a Discord or Slack webhook URL, set as
// a Worker secret). Without that secret, the check only runs and logs.
async function runHealthCheck(env, ctx) {
  const problems = [];
  const failedAll = [];
  let stories = 0;
  for (const fid of FEED_IDS) {
    const fs = feedsState[fid];
    const label = fid === "ai" ? "AI feed" : "Game feed";
    let data = null;
    try {
      // No image warm-up here: both feeds share one subrequest budget.
      data = await refresh(fid, ctx, false);
    } catch (err) {
      problems.push("Feed failed (" + label + "): " + String(err && err.message || err));
      continue;
    }
    const sources = fs.lastSources.length ? fs.lastSources : data.sources;
    const failed = sources.filter((s) => !s.ok);
    if (failed.length) {
      problems.push("Feed failed (" + label + "): " + failed.map((s) => s.name + " (" + (s.error || "error") + ")").join(", "));
    }
    if (data.items.length < 10) {
      problems.push("Only " + data.items.length + " stories in the " + label);
    }
    stories += data.items.length;
    for (const s of failed) failedAll.push(s.name);
  }
  const result = { at: new Date().toISOString(), stories, failed: failedAll, problems };
  const hook = env && env.ALERT_WEBHOOK_URL;
  if (problems.length && hook) {
    const msg = "Daily Feed health check: " + problems.join(" | ");
    try {
      await fetch(hook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: msg, text: msg }),
        signal: AbortSignal.timeout(8000)
      });
    } catch { /* the alert itself must never crash the check */ }
  }
  return result;
}

// Use only the warm feed for the page preload, never a slow refresh.
// On a fresh Worker instance, an edge feed copy also fills allowedImages,
// so the preloaded /api/img request is accepted.
async function pageImagePreloadLink(request, res) {
  if (request.method !== "GET" && request.method !== "HEAD") return "";
  if (res.status !== 200) return "";
  const type = (res.headers.get("content-type") || "").toLowerCase();
  if (type && !type.includes("text/html")) return "";
  // The gaming feed opens first, so its first story picture is preloaded.
  let data = feedsState.game.memCache.data;
  if (!data && typeof caches !== "undefined" && caches.default) {
    try {
      const hit = await caches.default.match(feedCacheKey("game"));
      if (hit) {
        const edge = await hit.json();
        // Any complete or partial edge copy under an hour old can supply the
        // first story picture.
        if (edge && Array.isArray(edge.items) && edge.items.length && feedAgeMs(edge) < STALE_WINDOW_MS) {
          data = useFeed("game", edge);
        }
      }
    } catch { /* cache is optional */ }
  }
  return data ? firstStoryImageLink(data.items) : "";
}

// Serve the page with style.css inlined. The ETag covers both files, so a
// cached page still revalidates when the CSS changes. Returns null when the
// asset fetch did not give a normal HTML page, so the caller can serve it as is.
async function serveIndexWithInlineCss(request, env) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  // Fetch the page and CSS together; the CSS fetch starts before the page
  // response finishes, saving one asset round-trip on every page request.
  const cssPromise = env.ASSETS.fetch(new Request(new URL("/style.css", request.url).toString(), { method: "GET" })).catch(() => null);
  const cssTextPromise = cssPromise.then((r) => (r && r.ok ? r.text() : "")).catch(() => "");
  const pageRes = await env.ASSETS.fetch(new Request(request.url, { method: "GET" }));
  if (pageRes.status !== 200) return null;
  const type = (pageRes.headers.get("content-type") || "").toLowerCase();
  if (type && !type.includes("text/html")) return null;
  let html, css = "";
  try {
    [html, css] = await Promise.all([pageRes.text(), cssTextPromise]);
  } catch { return null; }
  if (!css) return null;
  const body = inlineCssIntoIndexHtml(html, css);
  const etag = '"' + shortHash(body) + '"';
  const headers = new Headers();
  const typeHeader = pageRes.headers.get("content-type");
  if (typeHeader) headers.set("Content-Type", typeHeader);
  const cc = pageRes.headers.get("cache-control");
  if (cc) headers.set("Cache-Control", cc);
  headers.set("ETag", etag);
  headers.set("X-Content-Type-Options", "nosniff");
  // Start the first picture, the boot script and the feed from the response
  // headers, before the browser has to parse the HTML. Same links and order
  // as server.js.
  const links = [];
  const link = await pageImagePreloadLink(request, pageRes);
  if (link) links.push(link);
  links.push("</app.js>; rel=preload; as=script");
  links.push("</api/news>; rel=preload; as=fetch; crossorigin=anonymous");
  headers.set("Link", links.join(", "));
  const inm = request.headers.get("if-none-match") || "";
  if (inm.split(",").some((tag) => { const t = tag.trim(); return t === etag || t === "W/" + etag; })) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : body, { status: 200, headers });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return json({ error: "Method not allowed" }, 405);
      }
      return handleApi(request, url, ctx);
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const page = await serveIndexWithInlineCss(request, env);
      if (page) return page;
    }
    if (url.pathname === "/app.js" || url.pathname === "/app-late.js") {
      const script = await serveMinifiedScript(request, env);
      if (script) return script;
    }
    return env.ASSETS.fetch(request);
  },
  async scheduled(event, env, ctx) {
    // A frequent warm cron keeps the feed edge copy and its preload data fresh
    // without touching the daily alerting check. Alternate Gaming and AI by the
    // schedule minute so each invocation fetches only one feed's sources.
    if (event && event.cron === "*/15 * * * *") {
      const ms = Number(event && event.scheduledTime);
      const minute = new Date(Number.isFinite(ms) ? ms : Date.now()).getUTCMinutes();
      const feedId = minute < 30 ? "game" : "ai";
      await refresh(feedId, ctx, false);
      console.log("feed warm", feedId);
      return;
    }
    const result = await runHealthCheck(env, ctx);
    console.log("health check", JSON.stringify(result));
    if (result.problems.length) {
      // Fail the cron run in the dashboard when something is wrong, so it is visible.
      throw new Error(result.problems.join(" | "));
    }
  }
};
