const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const FEEDS = require("./feeds");
const { classify, isHiddenSwitch2Exclusive, isSportsOrRacing } = require("./classify");

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const CACHE_TTL_MS = 10 * 60 * 1000; // refresh data every 10 minutes
const NEWS_WINDOW_H = 72;
const DEAL_WINDOW_H = 168;
const MAX_PER_FEED = 14;
const MAX_ITEMS = 120;
const ENRICH_CONCURRENCY = 10;
const MAX_CONTENT_CHARS = 12000;

let cache = { time: 0, data: null };
let inflight = null;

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
const imageCache = new Map(); // url -> { type, buf }
const IMAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
let imageCacheBytes = 0;
const allowedImages = new Set();

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function decodeEntities(s) {
  if (!s) return "";
  const named = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
    ndash: "-", mdash: "-", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"',
    hellip: "...", copy: "(c)", reg: "(R)", trade: "TM", eacute: "e", egrave: "e",
    aacute: "a", iacute: "i", oacute: "o", uacute: "u", ntilde: "n", ccedil: "c",
    Eacute: "E", Egrave: "E", Aacute: "A", Oacute: "O", Uacute: "U"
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
  s = s.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  // Some feeds escape their HTML (&lt;p&gt;). Decode first so it is removed too.
  s = decodeEntities(s);
  s = s.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  s = s.replace(/<br\s*\/?>/gi, " ");
  s = s.replace(/<\/(p|div|li|h[1-6]|tr)>/gi, " ");
  // Tag regex that also handles quoted attributes which contain ">" (e.g. title="Games > X").
  s = s.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, " ");
  // A cut-off tag at the end, e.g. '<img src="https://...'
  s = s.replace(/<[a-zA-Z!/][^>]*$/, " ");
  s = decodeEntities(s);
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
    const fullText = (contentText.length > descText.length ? contentText : descText).slice(0, MAX_CONTENT_CHARS);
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
      kind: feed.kind
    });
  }
  return items;
}

async function fetchFeed(feed) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(feed.url, {
        headers: {
          "User-Agent": BROWSER_UA,
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
        },
        redirect: "follow",
        signal: AbortSignal.timeout(20000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      return parseFeed(xml, feed);
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

function normalizeLink(u) {
  try {
    const url = new URL(u);
    url.hash = "";
    for (const k of [...url.searchParams.keys()]) {
      if (/^utm_|^(ref|source|fbclid|gclid)$/i.test(k)) url.searchParams.delete(k);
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
      .filter((w) => w.length > 1 && !STOP_WORDS.has(w) && !/^\d+$/.test(w))
  );
}

// True when two news titles mostly talk about the same thing (for example the same
// announcement from two sites). Deals are not merged because prices can differ.
function isSameStory(aTokens, bTokens) {
  if (!aTokens || !bTokens) return false;
  const min = Math.min(aTokens.size, bTokens.size);
  if (min < 3) return false;
  let shared = 0;
  for (const w of aTokens) if (bTokens.has(w)) shared++;
  return shared / min >= 0.7;
}

const JUNK_PARA_RE = /^(advertisement|advert|sponsored|cookie|subscribe|sign up|sign in|log in|newsletter|follow us|share (this|on|it)|related( articles| stories| topics)?\b|read more|click here|comments?\b|leave a reply|we may earn|affiliate|support us|become a (member|patron)|join our|check out our|more from|latest news|trending now|recommended|you might (also )?like|don'?t miss|watch:|listen:|image:|image credit|photo:|via\b)/i;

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
  return { content, image };
}

async function fetchArticleViaReader(link) {
  const res = await fetch("https://r.jina.ai/" + link, {
    headers: { "User-Agent": BROWSER_UA, Accept: "text/plain" },
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) throw new Error(`Reader HTTP ${res.status}`);
  const md = await res.text();
  return extractFromMarkdown(md);
}

// Second reader, used when the first one fails (some readers reject Worker IPs).
async function fetchArticleViaUrlToMarkdown(link) {
  const res = await fetch("https://urltomarkdown.herokuapp.com/?url=" + encodeURIComponent(link), {
    headers: { "User-Agent": BROWSER_UA },
    signal: AbortSignal.timeout(8000)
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

async function fetchArticleViaTranslateProxy(link) {
  const prox = translateProxyUrl(link);
  if (!prox) throw new Error("No proxy URL");
  const res = await fetch(prox, {
    headers: { "User-Agent": BROWSER_UA },
    redirect: "follow",
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`Proxy HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (type && !/text\/html|application\/xhtml/i.test(type)) throw new Error("Not a web page");
  return extractArticle(await res.text());
}

function applyArticle(item, details, fromReader) {
  if (!details) return false;
  let changed = false;
  if (details.content && details.content.length > (item.content || "").length + 40) {
    item.content = details.content;
    changed = true;
  }
  if (!item.image && details.image) {
    item.image = absoluteUrl(details.image, item.link);
    changed = true;
  }
  if (item.image) allowedImages.add(item.image);
  // A reader returns the whole page text, and the page's own article container
  // holds the whole story. When there is real text (150+ chars), the story is
  // complete even if it is short. No text means no "full" flag.
  const readerText = fromReader || details.fromReader;
  if (readerText && details.content && details.content.length >= 150) item.full = true;
  if (details.exact) item.full = true;
  if ((item.content || "").length >= 500) item.full = true;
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
      const details = await withBudget(() => reader(item.link), left());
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

function buildFeed(allItems) {
  const now = Date.now();
  const seenLinks = new Set();
  const seenTitles = new Set();
  const kept = [];
  const keptNewsTokens = [];
  let hiddenSwitch2 = 0;
  let hiddenSports = 0;

  // newest first
  allItems.sort((a, b) => (b._ts || 0) - (a._ts || 0));

  const perFeed = new Map();
  for (const it of allItems) {
    const windowH = it.kind === "deal" ? DEAL_WINDOW_H : NEWS_WINDOW_H;
    if (it._ts && now - it._ts > windowH * 3600 * 1000) continue;

    const text = `${it.title}\n${it.summary}`;
    if (isSportsOrRacing(text)) { hiddenSports++; continue; }
    if (isHiddenSwitch2Exclusive(text, it.categories)) { hiddenSwitch2++; continue; }

    const linkKey = normalizeLink(it.link);
    // Only safe web links go into the feed and into the "Open on" button.
    if (!/^https?:\/\//i.test(linkKey)) continue;
    const titleKey = normalizeTitle(it.title);
    if (seenLinks.has(linkKey) || (titleKey.length > 15 && seenTitles.has(titleKey))) continue;

    let tokens = null;
    if (it.kind !== "deal") {
      tokens = titleTokens(it.title);
      if (keptNewsTokens.some((other) => isSameStory(tokens, other))) continue;
    }

    const count = perFeed.get(it.source) || 0;
    if (count >= MAX_PER_FEED) continue;

    seenLinks.add(linkKey);
    if (titleKey.length > 15) seenTitles.add(titleKey);
    perFeed.set(it.source, count + 1);
    if (tokens) keptNewsTokens.push(tokens);

    const tags = classify(it, { topic: it.sourceTopic, kind: it.kind });
    kept.push({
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

  return { items: kept, hiddenSwitch2, hiddenSports };
}

async function refresh() {
  if (inflight) return inflight;
  inflight = (async () => {
    const results = await Promise.allSettled(FEEDS.map(fetchFeed));
    const all = [];
    const sources = [];
    results.forEach((r, i) => {
      const feed = FEEDS[i];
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
    const built = buildFeed(all);
    // If every feed failed or gave nothing, keep the last good feed.
    if (built.items.length === 0 && cache.data && cache.data.items.length) {
      cache.time = Date.now() - CACHE_TTL_MS + 60 * 1000; // try again in a minute
      inflight = null;
      return cache.data;
    }
    // Never cache or return an empty feed when there is no previous one.
    if (built.items.length === 0) {
      inflight = null;
      throw new Error("No stories available");
    }
    const data = {
      generatedAt: new Date().toISOString(),
      items: built.items,
      hiddenSwitch2: built.hiddenSwitch2,
      hiddenSports: built.hiddenSports,
      sources
    };
    allowedImages.clear();
    for (const it of built.items) if (it.image) allowedImages.add(it.image);
    // Answer at once with the feed. Full articles and missing images fill in
    // from the background, so the first page never waits for them.
    cache = { time: Date.now(), data };
    inflight = null;
    enrichAll(built.items).catch(() => {});
    return data;
  })();
  try {
    return await inflight;
  } catch (err) {
    inflight = null;
    throw err;
  }
}

async function getNews(force) {
  if (!force && cache.data && Date.now() - cache.time < CACHE_TTL_MS) return cache.data;
  // An older cached feed (under 1 hour) is sent at once and refreshed in the
  // background, so a visitor never waits for all the feeds to load.
  if (!force && cache.data && Date.now() - cache.time < 60 * 60 * 1000) {
    refresh().catch(() => {});
    return cache.data;
  }
  return refresh();
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "Method not allowed" }));
      return;
    }
    if (url.pathname === "/api/news") {
      const force = url.searchParams.get("refresh") === "1";
      const data = await getNews(force);
      // Keep the feed light: article text loads from /api/article. This keeps
      // /api/news around 70-80 KB and matches the Worker behaviour.
      const light = {
        generatedAt: data.generatedAt,
        hiddenSwitch2: data.hiddenSwitch2,
        hiddenSports: data.hiddenSports,
        sources: data.sources,
        items: data.items.map((it) => Object.assign({}, it, { content: "" }))
      };
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(light));
      return;
    }

    if (url.pathname === "/api/article") {
      const id = url.searchParams.get("id") || "";
      const data = await getNews(false);
      const item = data.items.find((it) => it.id === id);
      if (!item) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "Story not found" }));
        return;
      }
      const result = await completeArticle(item);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ id: item.id, content: item.content, image: item.image, full: !!item.full, ok: !!(result && result.ok) }));
      return;
    }

    if (url.pathname === "/api/img") {
      const u = url.searchParams.get("u") || "";
      let target = null;
      try { target = new URL(u); } catch { target = null; }
      if (!allowedImages.has(u)) {
        // A story without a feed picture can get one from its article page.
        // The page sends the story id with the image request, so allow it when
        // the picture comes from the same site as the story link.
        const sid = url.searchParams.get("id") || "";
        if (sid && cache.data) {
          const story = (cache.data.items || []).find((it) => it.id === sid);
          if (story && /^https?:\/\//i.test(story.link)) {
            try {
              const base = (h) => h.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
              const sh = base(new URL(story.link).hostname);
              const ih = base(new URL(u).hostname);
              if (sh && ih && sh === ih) allowedImages.add(u);
            } catch { /* keep the 404 below */ }
          }
        }
      }
      if (!target || !/^https?:$/.test(target.protocol) || !allowedImages.has(u)) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      const hit = imageCache.get(u);
      if (hit) {
        res.writeHead(200, { "Content-Type": hit.type, "Cache-Control": "public, max-age=3600" });
        res.end(hit.buf);
        return;
      }
      try {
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
          return { type, buf };
        };
        let got;
        try {
          got = await fetchImage(u, target.origin + "/");
        } catch {
          // Some sites block image loads from other servers. The WordPress image
          // CDN can fetch those for us.
          got = await fetchImage("https://i0.wp.com/" + target.host + target.pathname + target.search, "");
        }
        const gotSize = got.buf.length;
        if (imageCache.has(u)) {
          const old = imageCache.get(u);
          imageCacheBytes -= (old && old.buf && old.buf.length) || 0;
          imageCache.delete(u);
        }
        while ((imageCacheBytes + gotSize > IMAGE_CACHE_MAX_BYTES || imageCache.size >= 200) && imageCache.size > 0) {
          const firstKey = imageCache.keys().next().value;
          const old = imageCache.get(firstKey);
          imageCacheBytes -= (old && old.buf && old.buf.length) || 0;
          imageCache.delete(firstKey);
        }
        imageCache.set(u, got);
        imageCacheBytes += gotSize;
        res.writeHead(200, { "Content-Type": got.type, "Cache-Control": "public, max-age=3600" });
        res.end(got.buf);
      } catch {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Could not load image");
      }
      return;
    }

    if (url.pathname === "/api/health") {
      try {
        const data = await getNews(false);
        const failed = (data.sources || []).filter((s) => !s.ok);
        const ok = failed.length === 0 && (data.items || []).length > 0;
        res.writeHead(ok ? 200 : 503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({
          ok,
          generatedAt: data.generatedAt,
          stories: (data.items || []).length,
          sources: (data.sources || []).map((s) => ({ name: s.name, ok: s.ok, count: s.count })),
          failed: failed.map((s) => s.name),
          client: {}
        }));
      } catch (err) {
        res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
      }
      return;
    }

    let filePath = path.join(PUBLIC_DIR, url.pathname === "/" ? "index.html" : url.pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403); res.end("Forbidden"); return;
    }
    fs.readFile(filePath, (err, buf) => {
      if (err) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      res.end(buf);
    });
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: String(err && err.message || err) }));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Daily gaming newsfeed running at http://localhost:${PORT}`);
});
