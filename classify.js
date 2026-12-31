// Filtering and grouping rules for the daily feed.

const POKEMON_RE = /pok[eé]mon|pikachu|eevee|charizard|mewtwo|lucario|pok[eé]ball|pokemon\b/i;

// Sports and racing games are hidden at the user's request.
const SPORTS_RACING_RE = new RegExp(
  [
    "\\bfifa\\b",
    "\\bea sports fc\\b",
    "\\bea fc ?\\d*\\b",
    "\\bnba 2k\\b",
    "\\bmadden\\b",
    "\\bmlb the show\\b",
    "\\bnhl ?\\d*\\b",
    "\\befootball\\b",
    "\\bpro evolution soccer\\b",
    "\\bwwe 2k\\b",
    "\\bufc ?\\d*\\b",
    "\\bpga tour\\b",
    "\\bforza\\b",
    "\\bgran turismo\\b",
    "\\bf1 ?(\\d{2}|\\d{4})?\\b",
    "\\bneed for speed\\b",
    "\\bmario kart\\b",
    "\\bassetto corsa\\b",
    "\\biracing\\b",
    "\\bdirt rally\\b",
    "\\bwrc\\b",
    "\\bmotogp\\b",
    "\\bnascar\\b",
    "\\btest drive unlimited\\b",
    "\\bsonic racing\\b",
    "\\bteam sonic racing\\b",
    "\\bracing\\b",
    "\\bkart racer\\b",
    "\\bsports games?\\b",
    "\\bfootball games?\\b",
    "\\bbasketball games?\\b",
    "\\btennis games?\\b",
    "\\bgolf games?\\b"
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

function isWindsOrWaves(text) {
  return WINDS_WAVES_RE.test(text);
}

// True when the story is a Nintendo Switch 2 exclusive and not Pokemon Winds/Waves.
function isHiddenSwitch2Exclusive(text, categories) {
  if (isWindsOrWaves(text)) return false;
  if (SWITCH2_EXCLUSIVE_RE.test(text)) return true;
  const platforms = platformSet(categories);
  if (platforms.has("switch2")) {
    for (const p of platforms) {
      if (OTHER_PLAYABLE.has(p)) return false;
    }
    return true;
  }
  return false;
}

function isSportsOrRacing(text) {
  return SPORTS_RACING_RE.test(text);
}

const RELEASE_TRAILER_RE = /release date|launch(es|ed|ing)?|releases?\b|out now|delayed|delay\b|postponed|trailer|teaser|announce[sd]?|announcement|premiere|new game|unveil|coming to|arrives|windows?\b.*\d{4}/i;

const ANIME_JRPG_RE = /jrpg|anime|final fantasy|dragon quest|persona|tales of|atelier|trails|xenoblade|fire emblem|kingdom hearts|nier|danganronpa|genshin|honkai|zenless|arknights|wuthering waves|granblue|fate\/|fate |neptunia|\bys\b|suikoden|legend of heroes|metaphor|unicorn overlord|octopath|bravely default|live.?a.?live|dragon ball|one piece|naruto|jujutsu|demon slayer|gacha|visual novel|anime game|anime.?style/i;

const TRAILER_RE = /\btrailer\b|\bteaser\b|\bgameplay (reveal|video|footage)\b|\bpremiere\b|\bopening movie\b/i;
const RELEASE_RE = /release date|launch(es|ed|ing)?\b|releases?\b|out now|delayed|delay\b|postponed|release window|coming (out )?(on|in|to)|arrives\b/i;

function classify(item, feed) {
  const title = item.title || "";
  const hay = `${title}\n${item.summary || ""}\n${(item.categories || []).join(" ")}`;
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

/* ===== AI feed rules ===== */

// Words that show a story is about AI. Word boundaries keep "hair", "said"
// and "domain" out. Same rule in site/worker.js.
const AI_RE = new RegExp(
  [
    "\\bai\\b",
    "\\ba\\.i\\.",
    "artificial intelligence",
    "world models?",
    "\\bllms?\\b",
    "\\bgpt[\\w.-]*\\b",
    "chatgpt",
    "openai",
    "claude",
    "anthropic",
    "gemini",
    "deepseek",
    "qwen",
    "llama",
    "mistral",
    "grok",
    "copilot",
    "cursor",
    "windsurf",
    "aider",
    "cline",
    "openhands",
    "codex",
    "coding agents?",
    "vibe coding",
    "agent harness",
    "ai agents?",
    "open[- ]weights?",
    "hugging face",
    "model context protocol",
    "\\bmcp\\b",
    "prompt engineering",
    "freebuff"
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

// Tags for the AI tabs: cheap, pricing, agents, apps.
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

module.exports = {
  classify,
  classifyAi,
  isAiRelevant,
  AI_RE,
  isHiddenSwitch2Exclusive,
  isSportsOrRacing,
  isWindsOrWaves,
  POKEMON_RE
};
