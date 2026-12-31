(function () {
  "use strict";

  const TABS = [
    { id: "all", label: "All" },
    { id: "jrpg", label: "Anime & JRPG", tags: ["jrpg"] },
    { id: "pokemon", label: "Pokemon", tags: ["pokemon"] },
    { id: "trending", label: "Trending", tags: ["trending"] },
    { id: "releases", label: "Releases & Trailers", tags: ["releases", "trailers"] },
    { id: "deals", label: "Deals", tags: ["deals"] },
    { id: "saved", label: "Saved" },
    { id: "coming", label: "Coming soon" }
  ];

  const TAG_LABEL = {
    jrpg: "Anime & JRPG",
    pokemon: "Pokemon",
    trending: "Trending",
    releases: "Release",
    trailers: "Trailer",
    deals: "Deal"
  };

  const READ_KEY = "dgf.read";
  const DELETED_KEY = "dgf.deleted";
  const SAVED_KEY = "dgf.saved";
  const MUTED_KEY = "dgf.mutedSources";
  const SEEN_KEY = "dgf.lastSeen";
  const FEED_KEY = "dgf.feedCache";
  const ARTICLES_KEY = "dgf.articles";
  const FONT_KEY = "dgf.fontScale";
  const SWIPE_GO = 34;      // how far you must drag to change story (px)
  const SWIPE_FAST = 0.16;  // fast flick speed (px per ms)
  const AXIS_LOCK = 6;      // direction is chosen after this small move (px)
  const PULL_GO = 90;       // how far you must pull down on the first story to refresh (px)

  const state = {
    data: null,
    activeTab: "all",
    index: 0,
    expanded: false,
    animating: false,
    read: new Set(),
    deleted: new Set(),
    saved: [],
    muted: new Set(),
    query: "",
    searchOpen: false,
    lastSeen: 0,
    newCount: 0,
    loadingArticles: new Set(),
    articleTried: new Set(),
    prefetching: new Set(),
    fontScale: 1,
    loading: false
  };

  // Article text saved on the phone (id -> { c: text, f: full }), so a story
  // you opened once opens at once, even with no network.
  let articleStore = {};
  // The last hidden story, kept for the Undo button on the toast.
  let lastHidden = null;
  let prefetchTimer = null;

  let suppressClickUntil = 0;
  // A quick second tap (double tap) must not close a just-opened article or
  // hide a second story.
  let sheetGuardUntil = 0;
  let hideGuardUntil = 0;
  let enterClass = "";
  let toastTimer = null;

  // Send one small anonymous error counter per kind per visit, so problems on
  // real phones show up in /api/health. Never sends story text or ids.
  const reportedOnce = new Set();
  function report(kind) {
    if (reportedOnce.has(kind)) return;
    reportedOnce.add(kind);
    try {
      fetch("/api/report?k=" + encodeURIComponent(kind), { cache: "no-store", keepalive: true }).catch(() => {});
    } catch (e) { /* reporting is optional */ }
  }

  const feedEl = document.getElementById("feed");
  const tabsEl = document.getElementById("tabs");
  const todayLine = document.getElementById("todayLine");
  const updatedAt = document.getElementById("updatedAt");
  const refreshBtn = document.getElementById("refreshBtn");
  const hudEl = document.getElementById("hud");
  const infoBtn = document.getElementById("infoBtn");
  const infoSheet = document.getElementById("infoSheet");
  const infoCard = document.getElementById("infoCard");
  const toastEl = document.getElementById("toast");
  const newPill = document.getElementById("newPill");
  const searchBtn = document.getElementById("searchBtn");
  const searchRow = document.getElementById("searchRow");
  const searchInput = document.getElementById("searchInput");
  const searchClear = document.getElementById("searchClear");
  const deckProgress = document.getElementById("deckProgress");
  const progressFill = document.getElementById("progressFill");

  /* ===== Saved state (read, hidden, saved, muted sources) ===== */

  function loadStore() {
    try {
      const r = JSON.parse(localStorage.getItem(READ_KEY) || "[]");
      if (Array.isArray(r)) r.forEach((id) => state.read.add(String(id)));
    } catch (e) { /* no saved read list */ }
    try {
      const d = JSON.parse(localStorage.getItem(DELETED_KEY) || "[]");
      if (Array.isArray(d)) d.forEach((id) => state.deleted.add(String(id)));
    } catch (e) { /* no saved hidden list */ }
    try {
      const s = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]");
      if (Array.isArray(s)) state.saved = s.filter((x) => x && x.id && x.title);
    } catch (e) { /* no saved stories */ }
    try {
      const m = JSON.parse(localStorage.getItem(MUTED_KEY) || "[]");
      if (Array.isArray(m)) m.forEach((name) => state.muted.add(String(name)));
    } catch (e) { /* no muted sources */ }
    try {
      const v = Number(localStorage.getItem(SEEN_KEY) || 0);
      if (Number.isFinite(v) && v > 0) state.lastSeen = v;
    } catch (e) { /* no last visit time */ }
    try {
      const a = JSON.parse(localStorage.getItem(ARTICLES_KEY) || "{}");
      if (a && typeof a === "object" && !Array.isArray(a)) articleStore = a;
    } catch (e) { /* no saved articles on the phone */ }
    try {
      const f = Number(localStorage.getItem(FONT_KEY) || 1);
      if (Number.isFinite(f) && f >= 0.8 && f <= 1.5) state.fontScale = f;
    } catch (e) { /* default text size */ }
  }

  function saveStore() {
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...state.read]));
      localStorage.setItem(DELETED_KEY, JSON.stringify([...state.deleted]));
    } catch (e) { /* storage is full or blocked */ }
  }

  function saveSavedLocal() {
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(state.saved)); } catch (e) { /* storage full */ }
  }
  function saveMutedLocal() {
    try { localStorage.setItem(MUTED_KEY, JSON.stringify([...state.muted])); } catch (e) { /* storage blocked */ }
  }
  function saveSeenLocal() {
    try { localStorage.setItem(SEEN_KEY, String(state.lastSeen)); } catch (e) { /* storage blocked */ }
  }

  /* ===== Helpers ===== */

  function relTime(iso) {
    if (!iso) return "";
    const then = Date.parse(iso);
    if (!Number.isFinite(then)) return "";
    const diff = Date.now() - then;
    const min = Math.round(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return min + " min ago";
    const h = Math.round(min / 60);
    if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
    const d = Math.round(h / 24);
    if (d < 7) return d + (d === 1 ? " day ago" : " days ago");
    return new Date(then).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function itemTagSet(item) {
    if (item._tagSet) return item._tagSet;
    item._tagSet = new Set(item.tags || []);
    return item._tagSet;
  }
  function matchesTab(item, tab) {
    if (!tab.tags) return true;
    const set = itemTagSet(item);
    return tab.tags.some((t) => set.has(t));
  }

  function itemTitleLc(item) {
    if (item._titleLc === undefined) item._titleLc = String(item.title || "").toLowerCase();
    return item._titleLc;
  }
  function itemSourceLc(item) {
    if (item._sourceLc === undefined) item._sourceLc = String(item.source || "").toLowerCase();
    return item._sourceLc;
  }
  function matchesQuery(item) {
    if (!state.query) return true;
    if (state.queryLower === undefined || state.queryCached !== state.query) {
      state.queryCached = state.query;
      state.queryLower = state.query.toLowerCase();
    }
    const q = state.queryLower;
    return itemTitleLc(item).includes(q) || itemSourceLc(item).includes(q);
  }

  function itemsForTab(tabId) {
    if (tabId === "saved") {
      return state.saved.filter((it) => !state.deleted.has(it.id) && matchesQuery(it));
    }
    if (tabId === "coming") return [];
    if (!state.data) return [];
    const tab = TABS.find((t) => t.id === tabId) || TABS[0];
    return state.data.items.filter((it) =>
      !state.deleted.has(it.id) && !state.muted.has(it.source) && matchesTab(it, tab) && matchesQuery(it)
    );
  }

  // The list for the open tab is kept until the feed, tab, saved set or hidden set changes.
  let itemsCache = null;
  let comingCache = null;
  function invalidateItems(keepComing) { itemsCache = null; if (!keepComing) comingCache = null; }

  function currentItems() {
    if (!itemsCache) itemsCache = itemsForTab(state.activeTab);
    return itemsCache;
  }

  function currentItem() {
    const items = currentItems();
    return items[state.index] || null;
  }

  function sortedTags(item) {
    const order = ["pokemon", "jrpg", "deals", "releases", "trailers", "trending"];
    return (item.tags || []).slice().sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }

  function hueFor(item) {
    let h = 0;
    const s = String(item.id || item.title || "x");
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
    return h;
  }

  function toast(msg) {
    clearTimeout(toastTimer);
    toastEl.textContent = msg;
    toastEl.classList.remove("has-action");
    toastEl.classList.add("show");
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1700);
  }

  // A toast with one button, for example Undo after Hide.
  function toastUndo(msg, label, action) {
    clearTimeout(toastTimer);
    toastEl.textContent = "";
    const txt = document.createElement("span");
    txt.textContent = msg + " ";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "undo-btn";
    btn.textContent = label;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      clearTimeout(toastTimer);
      toastEl.classList.remove("show", "has-action");
      action();
    });
    toastEl.append(txt, btn);
    toastEl.classList.add("show", "has-action");
    toastTimer = setTimeout(() => {
      toastEl.classList.remove("show", "has-action");
      toastEl.textContent = "";
    }, 6000);
  }

  /* ===== Article text size ===== */

  function applyFontScale() {
    document.documentElement.style.setProperty("--art", String(state.fontScale));
  }

  function changeFontScale(delta) {
    state.fontScale = Math.round(Math.min(1.5, Math.max(0.8, state.fontScale + delta)) * 100) / 100;
    try { localStorage.setItem(FONT_KEY, String(state.fontScale)); } catch (e) { /* storage blocked */ }
    applyFontScale();
    toast("Text size: " + Math.round(state.fontScale * 100) + "%");
  }

  /* ===== Images: small resized copy first ===== */

  // 600 px is still sharp on a phone card (the card is about 400 px wide) and
  // much smaller and faster than 800 px. The same copy is used for the card
  // photo and the article photo, so opening a story needs no new download.
  function thumbWidth() { return 600; }

  // A small feed thumbnail (for example -150x84.jpg or ?w=300) gets a larger
  // copy from the Worker. The extra hq=1 also keeps the old soft picture out
  // of the browser cache, so the sharp copy is fetched once.
  function isSmallImageUrl(src) {
    try {
      const url = new URL(src, location.href);
      const m = url.pathname.match(/^(.*)-(\d{2,4})x(\d{2,4})(\.(?:jpe?g|png|webp|gif))$/i);
      if (m && Number(m[2]) > 0 && Number(m[2]) < 500) return true;
      for (const k of ["w", "width"]) {
        const v = parseInt(url.searchParams.get(k) || "", 10);
        if (Number.isFinite(v) && v > 0 && v < 500) return true;
      }
    } catch (e) { /* not a full link */ }
    return false;
  }

  // The story id lets the Worker allow a picture found on the article page
  // (it may come from the same site as the story even when the feed had none).
  function thumbUrl(src, item) {
    const id = item && item.id ? "&id=" + encodeURIComponent(item.id) : "";
    const hq = isSmallImageUrl(src) ? "&hq=1" : "";
    return "/api/img?u=" + encodeURIComponent(src) + "&w=" + thumbWidth() + hq + id;
  }

  let lastHudH = -1;
  function syncHudHeight() {
    const h = hudEl.offsetHeight;
    if (h === lastHudH) return;
    lastHudH = h;
    document.documentElement.style.setProperty("--hud-h", h + "px");
  }

  // The card image uses a small resized copy from /api/img. If that fails,
  // try the direct image, then the full-size image through /api/img.
  function attachImageFallback(img, src) {
    img.addEventListener("error", () => {
      const step = img.dataset.retried || "0";
      if (!src || step === "2") {
        img.style.display = "none";
        report("image_fail");
        return;
      }
      if (step === "0") {
        img.dataset.retried = "1";
        img.src = src;
      } else {
        img.dataset.retried = "2";
        img.src = "/api/img?u=" + encodeURIComponent(src);
      }
    });
  }

  // Only web links are safe to put in an anchor. Anything else is shown as plain text.
  function safeLink(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url) ? url : "";
  }

  // True when the story already has its full article text on the phone.
  // The news list sends no long text now; it comes from /api/article on open.
  function hasFullText(item) {
    return item.kind === "deal" || (!!item.full && typeof item.content === "string" && item.content.trim().length > 0);
  }

  // Save the full article text on the phone. Small posts whose text is about
  // the same as the summary are not stored; the summary is already there.
  function saveArticleToPhone(item) {
    if (!item || item.kind === "deal" || !hasFullText(item)) return;
    // A broken value must never stop saving.
    if (typeof item.content !== "string") return;
    const text = item.content || "";
    if (text.length <= (item.summary || "").length + 20) return;
    articleStore[item.id] = { c: text, f: !!item.full };
    const keys = Object.keys(articleStore);
    let total = 0;
    for (const k of keys) total += (articleStore[k] && articleStore[k].c ? articleStore[k].c.length : 0);
    let i = 0;
    while ((keys.length - i > 80 || total > 300000) && i < keys.length) {
      const k = keys[i++];
      total -= (articleStore[k] && articleStore[k].c ? articleStore[k].c.length : 0);
      delete articleStore[k];
    }
    try { localStorage.setItem(ARTICLES_KEY, JSON.stringify(articleStore)); } catch (e) { /* storage full */ report("storage_fail"); }
  }

  // Put phone-saved article text back on stories that came without it.
  function applyPhoneArticles(items) {
    if (!Array.isArray(items)) return;
    for (const it of items) {
      if (it.kind === "deal" || hasFullText(it)) continue;
      const c = articleStore[it.id];
      if (c && typeof c.c === "string" && c.c.length > (it.summary || "").length) {
        it.content = c.c;
        it.full = true;
      }
    }
  }

  // Keep the last feed on the phone so the first story shows at once on the
  // next visit. The fresh feed replaces it as soon as it arrives.
  function saveFeedCache(data) {
    try {
      const light = {
        generatedAt: data.generatedAt,
        hiddenSwitch2: data.hiddenSwitch2,
        hiddenSports: data.hiddenSports,
        sources: data.sources,
        items: data.items.map((it) => ({
          id: it.id, title: it.title, link: it.link, date: it.date, timestamp: it.timestamp,
          summary: it.summary, content: "", full: !!it.full, image: it.image, author: it.author,
          source: it.source, kind: it.kind, tags: it.tags, video: !!it.video
        }))
      };
      localStorage.setItem(FEED_KEY, JSON.stringify(light));
    } catch (e) { /* storage is full or blocked */ report("storage_fail"); }
  }

  function restoreFeedCache() {
    try {
      const raw = localStorage.getItem(FEED_KEY);
      if (!raw) return false;
      const c = JSON.parse(raw);
      if (!c || !Array.isArray(c.items) || !c.items.length) return false;
      const gen = Date.parse(c.generatedAt || 0);
      if (!Number.isFinite(gen) || Date.now() - gen > 12 * 3600 * 1000) return false;
      c.items = c.items.filter((it) => it && it.id && it.title && !state.deleted.has(it.id));
      if (!c.items.length) return false;
      if (!Array.isArray(c.sources)) c.sources = [];
      applyPhoneArticles(c.items);
      state.data = c;
      invalidateItems();
      return true;
    } catch (e) { return false; }
  }

  /* ===== Deal shop and price ===== */

  function shopName(link) {
    let host = "";
    try { host = new URL(link).hostname.replace(/^www\./i, "").toLowerCase(); } catch (e) { return ""; }
    if (/(^|\.)steampowered\.com$|(^|\.)steamgames\.com$|(^|\.)steamcommunity\.com$/.test(host)) return "Steam";
    if (/(^|\.)gog\.com$/.test(host)) return "GOG";
    if (/(^|\.)epicgames\.com$/.test(host)) return "Epic Games Store";
    if (/(^|\.)humblebundle\.com$/.test(host)) return "Humble Bundle";
    if (/(^|\.)fanatical\.com$/.test(host)) return "Fanatical";
    if (/(^|\.)greenmangaming\.com$/.test(host)) return "Green Man Gaming";
    if (/(^|\.)itch\.io$/.test(host)) return "itch.io";
    if (/(^|\.)xbox\.com$|(^|\.)microsoft\.com$/.test(host)) return "Xbox Store";
    if (/(^|\.)playstation\.com$/.test(host)) return "PlayStation Store";
    if (/(^|\.)nintendo\.com$/.test(host)) return "Nintendo eShop";
    if (/(^|\.)amazon\./.test(host)) return "Amazon";
    if (/(^|\.)gamerpower\.com$/.test(host)) return "GamerPower";
    if (/(^|\.)gg\.deals$/.test(host)) return "GG.deals";
    if (/(^|\.)eneba\.com$/.test(host)) return "Eneba";
    return host;
  }

  function priceInfo(item) {
    const title = String(item.title || "");
    if (/\[\s*free\s*\]|\bfree\b/i.test(title)) return { discount: "", price: "Free" };
    let dm = title.match(/(-?\d{1,2})\s*%/);
    let pm = title.match(/\$\s?\d[\d.,]*/);
    if (!dm && !pm) {
      const sum = String(item.summary || "");
      dm = sum.match(/(-?\d{1,2})\s*%/);
      pm = sum.match(/\$\s?\d[\d.,]*/);
    }
    return {
      discount: dm ? dm[1] + "%" : "",
      price: pm ? pm[0].replace(/\s+/g, "") : ""
    };
  }

  function dealLine(item) {
    const p = priceInfo(item);
    return [shopName(item.link), p.discount, p.price].filter(Boolean).join("  \u00b7  ");
  }

  /* ===== Coming soon (release dates in story titles) ===== */

  const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
  function monthIndex(word) {
    const w = String(word || "").toLowerCase().replace(/\.$/, "");
    if (w === "sept") return 8;
    for (let i = 0; i < MONTH_NAMES.length; i++) {
      if (MONTH_NAMES[i] === w || MONTH_NAMES[i].slice(0, 3) === w) return i;
    }
    return -1;
  }

  // Built once, not on every title (Coming soon runs on every tab draw).
  const RD_MON = "(January|February|March|April|May|June|July|August|September|October|November|December|Sept|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\.?";
  const RD_RE_MD = new RegExp("\\b" + RD_MON + "\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b", "i");
  const RD_RE_MY = new RegExp("\\b" + RD_MON + "\\s+(\\d{4})\\b", "i");
  const RD_RE_DMY = new RegExp("\\b(\\d{1,2})\\s+" + RD_MON + "\\s+(\\d{4})\\b", "i");

  function parseReleaseDate(title) {
    const s = String(title || "");
    let month = -1, day = 1, year = 0, m;
    m = s.match(RD_RE_MD);
    if (m) { month = monthIndex(m[1]); day = parseInt(m[2], 10); year = m[3] ? parseInt(m[3], 10) : 0; }
    if (month < 0) {
      m = s.match(RD_RE_MY);
      if (m) { month = monthIndex(m[1]); day = 1; year = parseInt(m[2], 10); }
    }
    if (month < 0) {
      m = s.match(RD_RE_DMY);
      if (m) { month = monthIndex(m[2]); day = parseInt(m[1], 10); year = parseInt(m[3], 10); }
    }
    if (month < 0 || day < 1 || day > 31) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (!year) {
      year = now.getFullYear();
      let ts1 = new Date(year, month, day).getTime();
      if (ts1 < today) ts1 = new Date(year + 1, month, day).getTime();
      if (ts1 > today + 550 * 86400000) return null;
      return { ts: ts1, label: new Date(ts1).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) };
    }
    const ts = new Date(year, month, day).getTime();
    if (!Number.isFinite(ts) || ts < today || ts > today + 550 * 86400000) return null;
    return { ts, label: new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) };
  }

  // Only titles that talk about a launch or release count. A date in a title
  // like "event starts Dec. 30" or "reveal on Jan. 5" is not a release date.
  const RELEASE_WORD_RE = /\b(launch\w*|releas\w*|arriv\w*|drops?|dropping|debut\w*|premiere\w*|available|hits?|starts?|begins?|set for|delayed|comes out|coming out)\b/i;
  // A date about an event, reveal, beta, test, stream or trailer is not a
  // release date, even when the title uses a word like "starts" or "set for".
  const NOT_RELEASE_RE = /\b(event|events|reveal\w*|beta|betas|test|tests|testing|showcase|stream\w*|preview\w*|demo|demos|trailer\w*)\b/i;

  function comingItems() {
    if (!state.data) return [];
    if (comingCache) return comingCache;
    const list = [];
    state.data.items.forEach((it) => {
      if (it.kind === "deal" || state.deleted.has(it.id) || state.muted.has(it.source)) return;
      const title = it.title || "";
      if (!RELEASE_WORD_RE.test(title) || NOT_RELEASE_RE.test(title)) return;
      const d = parseReleaseDate(title);
      if (d) list.push({ item: it, ts: d.ts, label: d.label });
    });
    list.sort((a, b) => a.ts - b.ts);
    comingCache = list;
    return list;
  }

  /* ===== Saved stories ===== */

  function snapshotOf(item) {
    return {
      id: item.id, title: item.title, link: item.link, date: item.date, timestamp: item.timestamp,
      summary: item.summary, content: item.content, full: !!item.full, image: item.image,
      author: item.author, source: item.source, kind: item.kind, tags: (item.tags || []).slice(), video: !!item.video
    };
  }
  function isSaved(id) { return state.saved.some((s) => s.id === id); }

  function updateSaveButtons() {
    document.querySelectorAll("[data-save-id]").forEach((btn) => {
      const on = isSaved(btn.getAttribute("data-save-id"));
      btn.classList.toggle("saved", on);
      btn.textContent = on ? "\u2605 Saved" : "\u2606 Save";
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  function toggleSave(item) {
    const i = state.saved.findIndex((s) => s.id === item.id);
    if (i >= 0) {
      state.saved.splice(i, 1);
      toast("Removed from Saved.");
    } else {
      state.saved.unshift(snapshotOf(item));
      toast("Saved. Find it in the Saved tab.");
    }
    saveSavedLocal();
    updateSaveButtons();
    invalidateItems();
    if (state.activeTab === "saved") {
      const items = currentItems();
      if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
      state.expanded = false;
      renderTabs();
      renderDeck();
    } else {
      renderTabs();
    }
  }

  function buildSaveBtn(item, cls) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls || "save-btn";
    b.setAttribute("data-save-id", item.id);
    const on = isSaved(item.id);
    b.textContent = on ? "\u2605 Saved" : "\u2606 Save";
    b.title = on ? "Remove from Saved" : "Save this story";
    b.setAttribute("aria-pressed", on ? "true" : "false");
    if (on) b.classList.add("saved");
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSave(item);
    });
    return b;
  }

  /* ===== Trailer search on YouTube ===== */

  function hasTrailer(item) {
    return item.kind !== "deal" && /trailer|teaser/i.test(item.title || "");
  }
  function openTrailer(item) {
    const href = "https://www.youtube.com/results?search_query=" + encodeURIComponent((item.title || "") + " trailer");
    try {
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      window.open(href, "_blank", "noopener");
    }
  }

  /* ===== Share a story ===== */

  function shareStory(item) {
    const url = safeLink(item.link);
    if (!url) {
      toast("This story has no link to share.");
      return;
    }
    const title = item.title || "Daily Game Feed";
    if (navigator.share) {
      try {
        navigator.share({ title: title, text: title, url: url }).catch(() => { /* closed or blocked */ });
        return;
      } catch (e) { /* fall through to copy */ }
    }
    const done = () => toast("Link copied.");
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(() => copyText(url, done));
    } else {
      copyText(url, done);
    }
  }

  function copyText(text, done) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      done();
    } catch (e) {
      toast("Could not copy the link.");
    }
  }

  function buildShareBtn(item, cls) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls || "share-btn";
    b.textContent = "\u2197 Share";
    b.title = "Share this story";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      shareStory(item);
    });
    return b;
  }

  /* ===== Header extras: search row, new pill, progress ===== */

  function syncSearchUi() {
    if (!searchRow || !searchInput) return;
    searchRow.hidden = !state.searchOpen;
    if (searchInput.value !== state.query) searchInput.value = state.query;
    if (searchBtn) searchBtn.classList.toggle("active", state.searchOpen || !!state.query);
  }

  function updateNewPill() {
    if (!newPill) return;
    if (state.newCount > 0) {
      newPill.hidden = false;
      newPill.textContent = state.newCount + " new";
      newPill.title = state.newCount + (state.newCount === 1 ? " new story" : " new stories") + " since your last visit. Tap to clear.";
    } else {
      newPill.hidden = true;
    }
  }

  function updateProgress() {
    if (!deckProgress || !progressFill) return;
    if (state.activeTab === "coming" || !state.data) { deckProgress.hidden = true; return; }
    deckProgress.hidden = false;
    const items = currentItems();
    const pct = items.length ? ((state.index + 1) / items.length) * 100 : 0;
    progressFill.style.width = Math.max(0.6, Math.min(100, pct)).toFixed(1) + "%";
  }

  /* ===== Tabs ===== */

  const tabEls = [];

  function renderTabs() {
    // Count the stories for every tab in one pass over the feed, so a search
    // keystroke does not walk the list once per tab.
    const counts = {};
    for (const tab of TABS) counts[tab.id] = 0;
    const tagTabs = TABS.filter((t) => t.tags);
    const hasQuery = !!state.query;
    if (state.data) {
      for (const it of state.data.items) {
        if (state.deleted.has(it.id) || state.muted.has(it.source)) continue;
        if (hasQuery && !matchesQuery(it)) continue;
        counts.all += 1;
        const tags = itemTagSet(it);
        if (tags.size === 0) continue;
        for (const tab of tagTabs) {
          for (const t of tab.tags) {
            if (tags.has(t)) { counts[tab.id] += 1; break; }
          }
        }
      }
    }
    counts.saved = state.saved.filter((it) => !state.deleted.has(it.id)).length;
    counts.coming = comingItems().length;
    // Build the buttons once, then only change the numbers and the active
    // mark. A search keystroke no longer destroys and rebuilds the tab row.
    if (tabEls.length !== TABS.length) {
      tabsEl.textContent = "";
      tabEls.length = 0;
      TABS.forEach((tab) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tab";
        const label = document.createElement("span");
        label.textContent = tab.label;
        const c = document.createElement("span");
        c.className = "count";
        c.textContent = "0";
        btn.append(label, c);
        btn._count = c;
        btn.addEventListener("click", () => {
          if (state.activeTab === tab.id) return;
          state.activeTab = tab.id;
          state.index = 0;
          state.expanded = false;
          state.animating = false;
          enterClass = "";
          invalidateItems();
          renderTabs();
          renderDeck();
        });
        tabEls.push(btn);
        tabsEl.appendChild(btn);
      });
    }
    TABS.forEach((tab, i) => {
      const btn = tabEls[i];
      const on = state.activeTab === tab.id;
      btn.className = "tab" + (on ? " active" : "");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const txt = String(counts[tab.id]);
      if (btn._count.textContent !== txt) btn._count.textContent = txt;
    });
    syncHudHeight();
  }

  /* ===== Story view ===== */

  function buildPhoto(item) {
    const img = document.createElement("img");
    img.className = "photo";
    img.alt = "";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.fetchPriority = "high";
    img.src = thumbUrl(item.image, item);
    attachImageFallback(img, item.image);
    return img;
  }

  function buildBgEmpty(item) {
    const ph = document.createElement("div");
    ph.className = "bg-empty";
    ph.style.setProperty("--hue", String(hueFor(item)));
    return ph;
  }

  function buildScrim() {
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    return scrim;
  }

  function buildMeta(item) {
    const meta = document.createElement("div");
    meta.className = "story-meta";
    const src = document.createElement("span");
    src.className = "source";
    src.textContent = item.source || "Source";
    meta.appendChild(src);
    const when = item.date ? relTime(item.date) : "";
    if (when) {
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.textContent = "\u2022";
      const w = document.createElement("span");
      w.textContent = when;
      w.title = new Date(item.date).toLocaleString();
      meta.append(dot, w);
    }
    if (item.author) {
      const d2 = document.createElement("span");
      d2.className = "dot";
      d2.textContent = "\u2022";
      const a = document.createElement("span");
      a.textContent = item.author;
      meta.append(d2, a);
    }
    return meta;
  }

  function buildTags(item, read) {
    const tags = document.createElement("div");
    tags.className = "story-tags";
    let n = 0;
    sortedTags(item).forEach((t) => {
      if (!TAG_LABEL[t]) return;
      const pill = document.createElement("span");
      pill.className = "pill pill-" + t;
      pill.textContent = TAG_LABEL[t];
      n += 1;
      tags.appendChild(pill);
    });
    if (item.video) {
      const pv = document.createElement("span");
      pv.className = "pill pill-video";
      pv.textContent = "Video";
      tags.appendChild(pv);
    }
    if (read) {
      const pr = document.createElement("span");
      pr.className = "pill pill-read";
      pr.textContent = "Read";
      tags.appendChild(pr);
    }
    return tags;
  }

  function buildSheetInner(item) {
    const inner = document.createElement("div");
    inner.className = "sheet-inner";

    const bar = document.createElement("div");
    bar.className = "sheet-bar";
    const left = document.createElement("span");
    const barWhen = item.date ? relTime(item.date) : "";
    left.textContent = (item.source || "Source") + (barWhen ? "  \u2022  " + barWhen : "");
    const right = document.createElement("span");
    right.className = "sheet-bar-right";
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "sheet-close";
    closeBtn.textContent = "\u2715 Close";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      collapseStory();
    });
    right.append(buildShareBtn(item, "sheet-share"), buildSaveBtn(item, "sheet-save"), closeBtn);
    const sizeBox = document.createElement("span");
    sizeBox.className = "sheet-size";
    const smaller = document.createElement("button");
    smaller.type = "button";
    smaller.className = "sheet-size-btn";
    smaller.textContent = "A\u2212";
    smaller.title = "Smaller text";
    smaller.setAttribute("aria-label", "Smaller text");
    smaller.addEventListener("click", (e) => {
      e.stopPropagation();
      changeFontScale(-0.1);
    });
    const bigger = document.createElement("button");
    bigger.type = "button";
    bigger.className = "sheet-size-btn";
    bigger.textContent = "A+";
    bigger.title = "Larger text";
    bigger.setAttribute("aria-label", "Larger text");
    bigger.addEventListener("click", (e) => {
      e.stopPropagation();
      changeFontScale(0.1);
    });
    sizeBox.append(smaller, bigger);
    bar.append(left, sizeBox, right);
    inner.appendChild(bar);

    const h2 = document.createElement("h2");
    h2.className = "sheet-title";
    h2.textContent = item.title || "Untitled";
    inner.appendChild(h2);

    if (item.image) {
      const img = document.createElement("img");
      img.className = "hero";
      img.alt = "";
      img.decoding = "async";
      img.fetchPriority = "high";
      img.referrerPolicy = "no-referrer";
      img.src = thumbUrl(item.image, item);
      attachImageFallback(img, item.image);
      inner.appendChild(img);
    }

    const full = (item.content || item.summary || "").trim();
    let paragraphs = full ? full.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean) : [];
    // Some feeds send the whole story as one block. Split it so it is easy to read.
    if (paragraphs.length === 1 && paragraphs[0].length > 450) {
      const sentences = paragraphs[0].match(/[^.!?]+[.!?]+["')\]]*\s*/g) || [paragraphs[0]];
      const parts = [];
      let cur = "";
      sentences.forEach((x) => {
        if (cur && (cur + x).length > 360) { parts.push(cur.trim()); cur = ""; }
        cur += x;
      });
      if (cur.trim()) parts.push(cur.trim());
      if (parts.length > 1) paragraphs = parts;
    }
    if (paragraphs.length === 0) {
      const p = document.createElement("p");
      p.textContent = "No article text is available for this story. Open the source to read it.";
      inner.appendChild(p);
    } else {
      paragraphs.forEach((para) => {
        const p = document.createElement("p");
        p.textContent = para;
        inner.appendChild(p);
      });
    }

    if (item.kind !== "deal" && !hasFullText(item)) {
      const note = document.createElement("p");
      if (state.loadingArticles.has(item.id) || item.full) {
        note.className = "loading-note";
        note.textContent = "Loading the full article...";
      } else if (item.video) {
        // A video page has no article text. Say so plainly and point to the video.
        note.className = "more-note";
        note.textContent = "This is a video page on " + (item.source || "the source site") + ". Open it to watch the video.";
      } else {
        note.className = "more-note";
        note.textContent = "The rest of this story is on " + (item.source || "the source site") + ". Use the link below to read it.";
      }
      inner.appendChild(note);
    }

    const end = document.createElement("div");
    end.className = "sheet-end";
    const linkHref = safeLink(item.link);
    if (linkHref) {
      const link = document.createElement("a");
      link.className = "read-more";
      link.href = linkHref;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = (item.video && !hasFullText(item) ? "Watch on " : "Open on ") + (item.source || "source site") + " \u2197";
      end.appendChild(link);
    }
    const tip = document.createElement("span");
    tip.textContent = "Tap anywhere to close";
    end.appendChild(tip);
    inner.appendChild(end);

    return inner;
  }

  function buildStory(item, total) {
    const read = state.read.has(item.id);
    const story = document.createElement("article");
    story.className = "story" + (read ? " read" : "") + (state.expanded ? " expanded" : "") + (!item.image ? " no-image" : "") + (item.video ? " is-video" : "");
    story.dataset.id = item.id;
    story.setAttribute("role", "group");
    story.setAttribute("aria-label", item.title || "Untitled");

    const bgWrap = document.createElement("div");
    bgWrap.className = "story-bg";
    const bgEmpty = buildBgEmpty(item);
    // A story with no picture gets a large soft letter of its source, so the
    // card looks made on purpose instead of empty.
    if (!item.image) bgEmpty.textContent = String(item.source || "?").trim().charAt(0).toUpperCase() || "?";
    bgWrap.appendChild(bgEmpty);
    bgWrap.appendChild(buildScrim());
    story.appendChild(bgWrap);

    const media = document.createElement("div");
    media.className = "story-media";
    if (item.image) media.appendChild(buildPhoto(item));
    story.appendChild(media);

    const body = document.createElement("div");
    body.className = "story-body";
    body.appendChild(buildTags(item, read));

    if (item.kind === "deal") {
      const line = dealLine(item);
      if (line) {
        const badge = document.createElement("div");
        badge.className = "deal-badge";
        badge.textContent = line;
        body.appendChild(badge);
      }
    }

    const h2 = document.createElement("h2");
    h2.className = "story-title";
    h2.textContent = item.title || "Untitled";
    body.appendChild(h2);

    body.appendChild(buildMeta(item));

    if (item.summary) {
      const snip = document.createElement("p");
      snip.className = "story-snippet";
      snip.textContent = item.summary;
      body.appendChild(snip);
    }

    const foot = document.createElement("div");
    foot.className = "story-foot";
    const idx = document.createElement("span");
    idx.className = "story-index";
    idx.textContent = (state.index + 1) + " / " + total;
    const hint = document.createElement("span");
    hint.className = "story-hint";
    hint.textContent = read ? (item.video ? "Tap for video details" : "Tap to read again") : (item.video ? "Tap for video details" : "Tap to read");
    foot.append(idx, hint);
    body.appendChild(foot);

    story.appendChild(body);

    const actions = document.createElement("div");
    actions.className = "card-actions";
    if (hasTrailer(item)) {
      const tb = document.createElement("button");
      tb.type = "button";
      tb.className = "trailer-btn";
      tb.textContent = "\u25B6 Watch trailer";
      tb.title = "Find the trailer on YouTube";
      tb.addEventListener("click", (e) => {
        e.stopPropagation();
        openTrailer(item);
      });
      actions.appendChild(tb);
    }
    actions.appendChild(buildSaveBtn(item, ""));
    actions.appendChild(buildShareBtn(item, ""));
    const hide = document.createElement("button");
    hide.type = "button";
    hide.className = "hide-btn";
    hide.title = "Remove this story from your feed";
    hide.setAttribute("aria-label", "Hide this story");
    hide.textContent = "\u2715 Hide";
    hide.addEventListener("click", (e) => {
      e.stopPropagation();
      hideCurrent();
    });
    actions.appendChild(hide);
    story.appendChild(actions);

    const chip = document.createElement("div");
    chip.className = "swipe-chip";
    chip.setAttribute("aria-hidden", "true");
    story.appendChild(chip);

    story.addEventListener("click", (e) => {
      if (Date.now() < suppressClickUntil) return;
      if (state.animating || state.expanded) return;
      if (e.target.closest("a, button, .sheet")) return;
      const sel = window.getSelection ? String(window.getSelection()) : "";
      if (sel && sel.length > 0) return;
      expandStory(story, item);
    });

    attachGestures(story, chip);

    return story;
  }

  function onSheetClick(e) {
    if (Date.now() < suppressClickUntil || Date.now() < sheetGuardUntil) return;
    if (e.target.closest("a, button")) return;
    const sel = window.getSelection ? String(window.getSelection()) : "";
    if (sel && sel.length > 0) return;
    collapseStory();
  }

  // The full article view is built only when a story is opened. Swiping
  // between stories stays light because the article text is not built.
  // What the open article sheet shows. If this value did not change, the
  // sheet is not rebuilt (no flicker, no copied image work).
  function sheetSig(item) {
    return (item.content ? item.content.length : 0) + "|" + (item.full ? 1 : 0) + "|" +
      (item.image || "") + "|" + (state.loadingArticles.has(item.id) ? 1 : 0);
  }

  function ensureSheet(story, item) {
    let sheet = story.querySelector(".sheet");
    if (sheet) return sheet;
    sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.appendChild(buildSheetInner(item));
    sheet.dataset.sig = sheetSig(item);
    sheet.addEventListener("click", onSheetClick);
    story.appendChild(sheet);
    return sheet;
  }

  function renderDeck() {
    clearTimeout(prefetchTimer);
    prefetchTimer = null;
    if (!state.data) {
      updateProgress();
      return;
    }
    if (state.activeTab === "coming") {
      feedEl.textContent = "";
      state.expanded = false;
      updateProgress();
      renderComingList();
      return;
    }
    const items = currentItems();
    feedEl.textContent = "";
    updateProgress();
    if (items.length === 0) {
      state.expanded = false;
      const box = document.createElement("div");
      box.className = "deck-state";
      const p = document.createElement("p");
      p.textContent = state.query
        ? "No stories match \"" + state.query + "\". Clear the search or try another tab."
        : "No stories in this section right now. Check back later or press Refresh.";
      box.appendChild(p);
      feedEl.appendChild(box);
      return;
    }
    if (state.index < 0) state.index = 0;
    if (state.index >= items.length) state.index = items.length - 1;
    const item = items[state.index];
    const story = buildStory(item, items.length);
    if (state.expanded) ensureSheet(story, item);
    if (enterClass) {
      story.classList.add(enterClass);
      enterClass = "";
    }
    feedEl.appendChild(story);
    preloadNear(items, state.index);
    prefetchNext(items, state.index);
    if (state.expanded) loadFullArticle(item);
  }

  function renderComingList() {
    const wrap = document.createElement("div");
    wrap.className = "coming-wrap";
    const inner = document.createElement("div");
    inner.className = "coming-inner";
    const list = comingItems();
    if (list.length === 0) {
      const p = document.createElement("p");
      p.className = "coming-note";
      p.textContent = "No release dates are in today's stories. Check back after a refresh.";
      inner.appendChild(p);
    } else {
      const note = document.createElement("p");
      note.className = "coming-note";
      note.textContent = "Release dates found in story titles, soonest first. Tap a story to open it in the All tab.";
      inner.appendChild(note);
      list.forEach((row) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "coming-row";
        const d = document.createElement("span");
        d.className = "coming-date";
        d.textContent = row.label;
        const main = document.createElement("span");
        main.className = "coming-main";
        const t = document.createElement("span");
        t.className = "coming-title";
        t.textContent = row.item.title || "Untitled";
        const src = document.createElement("span");
        src.className = "coming-src";
        src.textContent = row.item.source || "";
        main.append(t, src);
        btn.append(d, main);
        btn.addEventListener("click", () => openInDeck(row.item));
        inner.appendChild(btn);
      });
    }
    wrap.appendChild(inner);
    feedEl.appendChild(wrap);
  }

  function openInDeck(item) {
    state.activeTab = "all";
    state.query = "";
    syncSearchUi();
    state.index = 0;
    state.expanded = false;
    state.animating = false;
    enterClass = "";
    invalidateItems();
    const items = currentItems();
    const i = items.findIndex((it) => it.id === item.id);
    if (i >= 0) state.index = i;
    renderTabs();
    renderDeck();
    if (i >= 0) toast("Showing this story in All.");
    else toast("This source is turned off. Turn it on in the ? panel.");
  }

  // Load and decode the next and previous story images in advance, so a swipe feels instant.
  // Each image is decoded only once.
  const preloaded = new Set();
  const preloadRefs = new Set();
  function preloadNear(items, index) {
    // Next three cards and the one before, so a fast swipe lands on a ready
    // picture. The first resize of an image can take about a second.
    const conn = navigator.connection;
    const slowNet = !!(conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || "")));
    // On a slow network, only the next picture is fetched in advance.
    const ahead = slowNet ? [index + 1] : [index + 1, index + 2, index + 3];
    ahead.concat([index - 1]).forEach((i) => {
      const it = items[i];
      if (!it || !it.image || preloaded.has(it.image)) return;
      if (preloaded.size > 200) preloaded.clear();
      preloaded.add(it.image);
      const img = new Image();
      img.decoding = "async";
      img.referrerPolicy = "no-referrer";
      // The next picture matters most. The ones after it wait their turn.
      img.fetchPriority = i === index + 1 ? "high" : "low";
      // Keep a reference until the load ends, so the browser does not drop it.
      // Set the handlers before src: a cached image can finish at once.
      preloadRefs.add(img);
      const drop = () => preloadRefs.delete(img);
      img.onload = drop;
      img.onerror = () => { preloaded.delete(it.image); drop(); };
      img.src = thumbUrl(it.image, it);
      if (img.decode) img.decode().catch(() => {});
    });
  }

  // Get the full text of the next 1-2 news stories in the background while
  // you read, so a tap shows the whole article at once. Skipped on Save-Data,
  // 2G, or when the phone is offline.
  function prefetchNext(items, index) {
    if (!items || state.activeTab === "coming") return;
    if (document.visibilityState === "hidden" || navigator.onLine === false) return;
    const conn = navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ""))) return;
    const targets = [];
    for (let k = 1; k <= 2; k++) {
      const it = items[index + k];
      if (!it) continue;
      if (it.kind === "deal" || hasFullText(it)) continue;
      if (state.loadingArticles.has(it.id) || state.articleTried.has(it.id) || state.prefetching.has(it.id)) continue;
      targets.push(it);
    }
    if (!targets.length) return;
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      targets.forEach((it) => {
        if (state.loadingArticles.has(it.id) || state.prefetching.has(it.id) || hasFullText(it)) return;
        state.prefetching.add(it.id);
        fetchArticleData(it.id)
          .then((data) => {
            if (!data || typeof data.content !== "string" || data.content.length <= (it.content || "").length) return;
            it.content = data.content;
            if (data.full) it.full = true;
            if (data.image && !it.image) it.image = data.image;
            if (!hasFullText(it)) return;
            syncLiveItem(it);
            saveArticleToPhone(it);
            const savedCopy = state.saved.find((s) => s.id === it.id);
            if (savedCopy) {
              savedCopy.content = it.content;
              savedCopy.image = it.image;
              savedCopy.full = it.full;
              saveSavedLocal();
            }
            if (state.expanded) {
              const cur = currentItem();
              if (cur && cur.id === it.id) refreshExpanded(cur);
            }
          })
          .catch(() => {
            // Offline or failed: the normal load runs when the story is opened.
          })
          .finally(() => state.prefetching.delete(it.id));
      });
    }, 500);
  }

  /* ===== Open and close the full article ===== */

  function expandStory(story, item) {
    state.expanded = true;
    if (!state.read.has(item.id)) {
      state.read.add(item.id);
      saveStore();
      const tags = story.querySelector(".story-tags");
      if (tags && !tags.querySelector(".pill-read")) {
        const pr = document.createElement("span");
        pr.className = "pill pill-read";
        pr.textContent = "Read";
        tags.appendChild(pr);
      }
    }
    const hint = story.querySelector(".story-hint");
    if (hint) hint.textContent = "Tap to read again";
    // Mark the load before the sheet is built, so the first build already
    // shows the loading note (one build, not two). A request already started by
    // the background prefetch is shared, not sent again.
    const needLoad = !hasFullText(item) && !state.loadingArticles.has(item.id) && !state.articleTried.has(item.id);
    if (needLoad) {
      state.loadingArticles.add(item.id);
      state.articleTried.add(item.id);
    }
    const sheet = ensureSheet(story, item);
    sheetGuardUntil = Date.now() + 420;
    void sheet.offsetHeight; // place it below the screen first, so it slides up
    story.classList.add("expanded", "read");
    sheet.scrollTop = 0;
    // A history entry lets the phone Back button close the article instead of
    // leaving the page.
    if (!(history.state && history.state.dgfSheet)) {
      try { history.pushState({ dgfSheet: true }, ""); } catch (e) { /* history is optional */ }
    }
    if (needLoad) startArticleWork(item);
    else loadFullArticle(item);
  }

  function collapseStory(useHistory) {
    const story = feedEl.querySelector(".story");
    if (!story || !state.expanded) return;
    state.expanded = false;
    story.classList.remove("expanded");
    // The card keeps the "read" class, so it turns grey now.
    if (useHistory !== false && history.state && history.state.dgfSheet) {
      try { history.back(); } catch (e) { /* history is optional */ }
    }
  }

  function refreshExpanded(item) {
    const storyEl = feedEl.querySelector(".story");
    if (!storyEl || storyEl.dataset.id !== item.id) return;
    const sheet = storyEl.querySelector(".sheet");
    if (!sheet) return;
    const sig = sheetSig(item);
    if (sheet.dataset.sig !== sig) {
      const top = sheet.scrollTop;
      const oldHero = sheet.querySelector("img.hero");
      sheet.replaceChildren(buildSheetInner(item));
      // Reuse the already decoded photo when it is the same copy.
      const newHero = sheet.querySelector("img.hero");
      if (oldHero && newHero && oldHero.getAttribute("src") === newHero.getAttribute("src")) {
        newHero.replaceWith(oldHero);
      }
      sheet.dataset.sig = sig;
      sheet.scrollTop = top;
    }
    const media = storyEl.querySelector(".story-media");
    if (item.image && media && !media.querySelector(".photo")) {
      media.appendChild(buildPhoto(item));
    }
  }

  // After a feed refresh the story list has new item objects. Copy the loaded
  // article onto the live item so the text is not lost or left loading.
  function syncLiveItem(item) {
    const items = state.data ? state.data.items : [];
    for (let i = 0; i < items.length; i++) {
      const live = items[i];
      if (live !== item && live.id === item.id) {
        live.content = item.content;
        live.image = item.image;
        live.full = item.full;
        return;
      }
    }
  }

  // One request per story, shared by the background prefetch and an open
  // article. A tap during prefetch waits for the same reply instead of
  // starting a second download.
  const articleRequests = new Map();
  function fetchArticleData(id) {
    const existing = articleRequests.get(id);
    if (existing) return existing;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    const p = fetch("/api/article?id=" + encodeURIComponent(id), { cache: "no-store", signal: ctl.signal })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .finally(() => {
        clearTimeout(timer);
        articleRequests.delete(id);
      });
    articleRequests.set(id, p);
    return p;
  }

  function startArticleWork(item) {
    fetchArticleData(item.id)
      .then((data) => {
        if (data && typeof data.content === "string" && data.content.length > (item.content || "").length) item.content = data.content;
        if (data && data.image) item.image = data.image;
        // Only real full content hides the calm note. If the article is still
        // short, keep the note and try again the next time the story is opened.
        item.full = !!(data && data.full);
        if (!hasFullText(item)) state.articleTried.delete(item.id);
        if (!hasFullText(item) && data && data.full === false) report("article_short");
        syncLiveItem(item);
        saveArticleToPhone(item);
        const savedCopy = state.saved.find((s) => s.id === item.id);
        if (savedCopy) {
          savedCopy.content = item.content;
          savedCopy.image = item.image;
          savedCopy.full = item.full;
          saveSavedLocal();
        }
      })
      .catch((err) => {
        // Could not get the text now (for example, offline). Show the calm
        // note instead of a loading message, and try again next time.
        report(err && err.name === "AbortError" ? "article_timeout" : "article_fail");
        state.articleTried.delete(item.id);
        item.full = false;
      })
      .finally(() => {
        state.loadingArticles.delete(item.id);
        const live = currentItem();
        if (state.expanded && live && live.id === item.id) refreshExpanded(live);
      });
  }

  function loadFullArticle(item) {
    // A story opened before the next feed load may still have its text on
    // the phone. Apply it now so no network request is needed.
    if (!hasFullText(item)) {
      const c = articleStore[item.id];
      if (c && typeof c.c === "string" && c.c.length > (item.summary || "").length) {
        item.content = c.c;
        item.full = true;
      }
    }
    if (hasFullText(item)) return;
    if (state.loadingArticles.has(item.id) || state.articleTried.has(item.id)) return;
    state.loadingArticles.add(item.id);
    state.articleTried.add(item.id);
    refreshExpanded(item); // show "Loading the full article..."
    startArticleWork(item);
  }

  /* ===== Moving between stories ===== */

  function moveStory(dir) {
    state.animating = false;
    const items = currentItems();
    const next = state.index + dir;
    if (next < 0) {
      toast("This is the first story.");
      return false;
    }
    if (next >= items.length) {
      toast("This is the last story.");
      return false;
    }
    state.index = next;
    state.expanded = false;
    state.animating = false;
    enterClass = dir > 0 ? "enter-next" : "enter-prev";
    renderDeck();
    return true;
  }

  function goDir(dir) {
    if (!state.data || state.animating || state.expanded) return;
    if (state.activeTab === "coming") return;
    moveStory(dir);
  }

  function hideCurrent() {
    if (Date.now() < hideGuardUntil) return;
    const item = currentItem();
    if (!item) return;
    hideGuardUntil = Date.now() + 450;
    const dataIdx = state.data ? state.data.items.findIndex((it) => it.id === item.id) : -1;
    const dataItems = state.data ? state.data.items : null;
    const wasSaved = state.saved.find((s) => s.id === item.id) || null;
    const wasRead = state.read.has(item.id);
    state.expanded = false;
    state.animating = false;
    state.read.delete(item.id);
    state.deleted.add(item.id);
    state.saved = state.saved.filter((s) => s.id !== item.id);
    saveSavedLocal();
    if (state.data) state.data.items = state.data.items.filter((it) => it.id !== item.id);
    invalidateItems();
    saveStore();
    const items = currentItems();
    if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
    enterClass = "enter-next";
    renderTabs();
    renderDeck();
    lastHidden = { item, dataItems, dataIdx, wasSaved, wasRead };
    toastUndo("Story hidden.", "Undo", undoHide);
  }

  // Put the last hidden story back where it was.
  function undoHide() {
    const h = lastHidden;
    lastHidden = null;
    if (!h || !state.data) return;
    state.deleted.delete(h.item.id);
    if (h.wasRead) state.read.add(h.item.id);
    if (h.wasSaved && !state.saved.some((s) => s.id === h.item.id)) state.saved.unshift(h.wasSaved);
    // Put the story back at the exact feed slot it came from, so ties in
    // time and source order do not move it to the end of the feed.
    const list = state.data.items;
    if (list && !list.some((it) => it.id === h.item.id)) {
      const at = h.dataIdx >= 0 ? Math.min(h.dataIdx, list.length) : list.length;
      list.splice(at, 0, h.item);
    }
    saveStore();
    saveSavedLocal();
    invalidateItems();
    const items = currentItems();
    const i = items.findIndex((it) => it.id === h.item.id);
    if (i >= 0) state.index = i;
    enterClass = "enter-prev";
    renderTabs();
    renderDeck();
    toast("Story restored.");
  }

  /* ===== Swipe gestures ===== */
  // Swipe up = next story, swipe down = previous story (TikTok style).
  // Swipe left = previous story, swipe right = next story.
  // Touch events are used for fingers, pointer events for mouse and pen.
  function attachGestures(story, chip) {
    let active = false;
    let dragging = false;
    let axis = null;
    let pid = null;
    let sx = 0;
    let sy = 0;
    let dx = 0;
    let dy = 0;
    let t0 = 0;
    let curDir = 0;
    let curInRange = false;
    let curPull = false;
    let tLock = 0;
    let tLast = 0;
    let chipLabel = "";
    let chipShown = false;
    let chipReady = null;

    function hideChip() {
      if (chipShown || chipReady) {
        chip.classList.remove("show", "ready");
        chipShown = false;
        chipReady = null;
      }
    }

    function resetVisuals() {
      story.classList.remove("dragging");
      story.style.transition = "transform 0.24s cubic-bezier(0.2, 0.8, 0.25, 1), opacity 0.24s ease";
      story.style.transform = "";
      story.style.opacity = "";
      hideChip();
      setTimeout(() => {
        if (!dragging) story.style.transition = "";
      }, 260);
    }

    function start(x, y) {
      active = true;
      dragging = false;
      axis = null;
      sx = x;
      sy = y;
      dx = 0;
      dy = 0;
      curDir = 0;
      curInRange = false;
      curPull = false;
      t0 = performance.now();
      tLock = t0;
      tLast = t0;
    }

    function move(x, y) {
      if (!active) return;
      dx = x - sx;
      dy = y - sy;
      if (!axis) {
        // Wait for a small move only, so a light flick is enough.
        if (Math.abs(dx) < AXIS_LOCK && Math.abs(dy) < AXIS_LOCK) return;
        axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
        dragging = true;
        tLock = performance.now();
        story.classList.add("dragging");
        story.style.transition = "none";
      }
      tLast = performance.now();
      let dir;
      if (axis === "x") dir = dx < 0 ? -1 : 1; // left = previous, right = next
      else dir = dy < 0 ? 1 : -1;              // up = next, down = previous
      const items = currentItems();
      const target = state.index + dir;
      const inRange = target >= 0 && target < items.length;
      const primary = axis === "x" ? dx : dy;
      const dist = Math.abs(primary);
      // Pull down on the first story = pull to refresh (there is no previous story there).
      const pull = axis === "y" && dir === -1 && !inRange;
      const movePx = inRange ? primary : pull ? Math.min(primary * 0.45, 80) : primary * 0.35;
      curDir = dir;
      curInRange = inRange;
      curPull = pull;

      if (axis === "x") story.style.transform = "translate3d(" + movePx + "px, 0, 0)";
      else story.style.transform = "translate3d(0, " + movePx + "px, 0)";
      story.style.opacity = String(Math.max(0.6, 1 - dist / 1400));

      let label;
      if (inRange) {
        if (axis === "x") label = dir > 0 ? "Next \u2192" : "\u2190 Previous";
        else label = dir > 0 ? "Next \u2191" : "\u2193 Previous";
      } else if (pull) {
        label = dist >= PULL_GO ? "Release to refresh" : "Pull to refresh";
      } else {
        label = dir > 0 ? "Last story" : "First story";
      }
      // Only touch the page when the chip text or state really changes.
      if (chipLabel !== label) { chip.textContent = label; chipLabel = label; }
      if (!chipShown) { chip.classList.add("show"); chipShown = true; }
      const ready = pull ? dist >= PULL_GO : (inRange && dist >= SWIPE_GO);
      if (chipReady !== ready) {
        chip.classList.toggle("ready", ready);
        chipReady = ready;
      }
    }

    function end() {
      if (!active) return;
      active = false;
      const wasDragging = dragging;
      dragging = false;
      if (!wasDragging) return;
      const primary = axis === "x" ? dx : dy;
      const dist = Math.abs(primary);
      const elapsed = Math.max(1, tLast - tLock);
      const speed = Math.max(0, dist - AXIS_LOCK) / elapsed;
      const ax = axis;
      const sign = primary < 0 ? -1 : 1;
      const dir = curDir;
      const inRange = curInRange;
      const wasPull = curPull;
      const shouldGo = inRange && (dist >= SWIPE_GO || (speed >= SWIPE_FAST && dist >= 10));

      suppressClickUntil = Date.now() + 420;
      axis = null;
      pid = null;
      dx = 0;
      dy = 0;
      curDir = 0;
      curPull = false;

      if (shouldGo) {
        hideChip();
        story.classList.remove("dragging");
        state.animating = true;
        story.style.transition = "transform 0.11s ease-in, opacity 0.11s ease-in";
        story.style.transform = ax === "x"
          ? "translate3d(" + (sign * 110) + "%, 0, 0)"
          : "translate3d(0, " + (sign * 110) + "%, 0)";
        story.style.opacity = "0";
        const tabAt = state.activeTab;
        const idAt = story.dataset.id;
        setTimeout(() => {
          // If the tab or the story changed during the short exit animation,
          // do not move a story in the new list.
          const cur = currentItem();
          if (state.activeTab !== tabAt || !cur || cur.id !== idAt) {
            state.animating = false;
            return;
          }
          moveStory(dir);
        }, 110);
      } else if (wasPull && dist >= PULL_GO) {
        resetVisuals();
        suppressClickUntil = Date.now() + 600;
        if (!state.loading) {
          toast("Refreshing...");
          load(true);
        }
      } else {
        resetVisuals();
        if (!inRange && !wasPull && dist >= SWIPE_GO) {
          toast(dir > 0 ? "This is the last story." : "This is the first story.");
        }
      }
    }

    function cancel() {
      const wasDragging = dragging;
      active = false;
      dragging = false;
      axis = null;
      pid = null;
      dx = 0;
      dy = 0;
      curPull = false;
      if (wasDragging) {
        suppressClickUntil = Date.now() + 420;
        resetVisuals();
      }
    }

    // Fingers: touch events (work on phones, tablets and touch screens).
    story.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) {
        if (active) cancel(); // a second finger cancels the drag
        return;
      }
      if (state.animating) return;
      if (e.target.closest("a, button, .sheet")) return;
      start(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    story.addEventListener("touchmove", (e) => {
      if (!active) return;
      if (e.touches.length !== 1) { cancel(); return; }
      if (e.cancelable) e.preventDefault();
      move(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: false });

    story.addEventListener("touchend", () => { if (active) end(); }, { passive: true });
    story.addEventListener("touchcancel", () => { if (active) cancel(); }, { passive: true });

    // Mouse and pen: pointer events.
    story.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "touch") return;
      if (state.animating) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.target.closest("a, button, .sheet")) return;
      pid = e.pointerId;
      start(e.clientX, e.clientY);
    });

    story.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" || !active || e.pointerId !== pid) return;
      const wasDragging = dragging;
      move(e.clientX, e.clientY);
      if (dragging && !wasDragging) {
        try { story.setPointerCapture(pid); } catch (err) { /* capture is optional */ }
      }
    });

    story.addEventListener("pointerup", (e) => {
      if (e.pointerType === "touch" || !active || e.pointerId !== pid) return;
      end();
    });

    story.addEventListener("pointercancel", (e) => {
      if (e.pointerType === "touch" || e.pointerId !== pid) return;
      cancel();
    });
  }

  /* ===== Info sheet ===== */

  function renderInfo() {
    infoCard.textContent = "";

    const h = document.createElement("h3");
    h.textContent = "How to use";
    infoCard.appendChild(h);

    const list = document.createElement("ul");
    [
      "Tap a story to open the full article. Tap the article to close it.",
      "A story turns grey after you open it. You can open it again at any time.",
      "Swipe left for the previous story. Swipe right for the next story.",
      "Swipe up for the next story. Swipe down for the previous story.",
      "On the first story, pull down to refresh the feed.",
      "Tap \u2606 Save to keep a story in the Saved tab. Saved stories stay on this phone.",
      "Tap \u2197 Share to send the story link to a friend or copy it.",
      "In an article, use A\u2212 and A+ in the top row to change the text size.",
      "After Hide, tap Undo on the message to get the story back.",
      "Tap the search button to find stories by title or source.",
      "Coming soon lists release dates from story titles, soonest first.",
      "Press Hide to remove a story from your feed.",
      "On a keyboard, use the arrow keys. Esc closes an open article."
    ].forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      list.appendChild(li);
    });
    infoCard.appendChild(list);

    if (state.data) {
      const d = state.data;
      const hf = document.createElement("h4");
      hf.textContent = "Your filters";
      infoCard.appendChild(hf);

      const hidden = [];
      if (d.hiddenSwitch2) hidden.push(d.hiddenSwitch2 + " Switch 2 exclusive " + (d.hiddenSwitch2 === 1 ? "story" : "stories"));
      if (d.hiddenSports) hidden.push(d.hiddenSports + " sports or racing " + (d.hiddenSports === 1 ? "story" : "stories"));
      const p1 = document.createElement("p");
      p1.textContent =
        "Your filters hid " + (hidden.length ? hidden.join(" and ") + " today." : "nothing today.") +
        " Pokemon Winds and Waves is always kept. Stories about games that also come to PC or mobile are kept.";
      infoCard.appendChild(p1);

      const hs = document.createElement("h4");
      hs.textContent = "Sources";
      infoCard.appendChild(hs);

      const bad = d.sources.filter((s) => !s.ok);
      const p2 = document.createElement("p");
      p2.textContent = "Checked " + d.sources.length + " sources: " + d.sources.filter((s) => s.ok).length + " worked" +
        (bad.length ? ", failed: " + bad.map((s) => s.name).join(", ") + "." : ".");
      if (bad.length) p2.className = "bad";
      infoCard.appendChild(p2);

      const pTap = document.createElement("p");
      pTap.textContent = "Tap a source to hide or show its stories. Hidden sources stay hidden on this phone.";
      infoCard.appendChild(pTap);

      // How many stories of each source have their full text in the app.
      const cov = new Map();
      let covFull = 0, covTotal = 0;
      d.items.forEach((it) => {
        if (it.kind === "deal") return;
        const c = cov.get(it.source) || { total: 0, full: 0 };
        c.total += 1;
        if (it.full) c.full += 1;
        cov.set(it.source, c);
        covTotal += 1;
        if (it.full) covFull += 1;
      });
      const pCov = document.createElement("p");
      pCov.textContent = covTotal ? (covFull + " of " + covTotal + " news stories have full text in the app.") : "";
      if (pCov.textContent) infoCard.appendChild(pCov);

      const srcList = document.createElement("div");
      srcList.className = "src-list";
      d.sources.forEach((s) => {
        const off = state.muted.has(s.name);
        const c = cov.get(s.name);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "src-toggle" + (off ? " off" : "") + (s.ok ? "" : " bad");
        const nm = document.createElement("span");
        nm.textContent = (off ? "\u2715 " : "\u2713 ") + s.name;
        btn.appendChild(nm);
        if (c && c.total) {
          const cv = document.createElement("span");
          cv.className = "src-cov";
          cv.textContent = c.full + "/" + c.total + " full";
          btn.appendChild(cv);
        }
        btn.title = (off ? "Hidden. Tap to show its stories." : "Shown. Tap to hide its stories.") +
          (c && c.total ? " " + c.full + " of " + c.total + " stories have full text." : "");
        btn.setAttribute("aria-pressed", off ? "false" : "true");
        btn.addEventListener("click", () => {
          if (state.muted.has(s.name)) state.muted.delete(s.name); else state.muted.add(s.name);
          saveMutedLocal();
          invalidateItems();
          const nowItems = currentItems();
          if (state.index >= nowItems.length) state.index = Math.max(0, nowItems.length - 1);
          renderTabs();
          renderDeck();
          renderInfo();
        });
        srcList.appendChild(btn);
      });
      infoCard.appendChild(srcList);

      const p3 = document.createElement("p");
      p3.textContent = "The page checks for new stories every 10 minutes. Press Refresh to check now.";
      infoCard.appendChild(p3);
    }

    const close = document.createElement("button");
    close.type = "button";
    close.className = "info-close";
    close.textContent = "Close";
    close.addEventListener("click", closeInfo);
    infoCard.appendChild(close);
  }

  function openInfo() {
    renderInfo();
    infoSheet.hidden = false;
    // The phone Back button closes this panel too, instead of leaving the page.
    if (!(history.state && (history.state.dgfSheet || history.state.dgfInfo))) {
      try { history.pushState({ dgfInfo: true }, ""); } catch (e) { /* history is optional */ }
    }
  }

  function closeInfo(useHistory) {
    if (infoSheet.hidden) return;
    infoSheet.hidden = true;
    if (useHistory !== false && history.state && history.state.dgfInfo) {
      try { history.back(); } catch (e) { /* history is optional */ }
    }
  }

  /* ===== Header ===== */

  function updateHeader() {
    const now = new Date();
    todayLine.textContent = now.toLocaleDateString(undefined, {
      weekday: "long", year: "numeric", month: "long", day: "numeric"
    });
    if (state.data) {
      updatedAt.textContent = "Updated " + relTime(state.data.generatedAt);
      updatedAt.title = new Date(state.data.generatedAt).toLocaleString();
    }
  }

  /* ===== Load the feed ===== */

  async function load(force, attempt, silent) {
    if (state.loading) return;
    state.loading = true;
    if (!silent) {
      refreshBtn.disabled = true;
      refreshBtn.classList.add("spinning");
    }
    const hadData = !!state.data;
    const prevItem = hadData ? currentItem() : null;
    const wasExpanded = state.expanded;
    const startedAt = Date.now();
    try {
      if (!hadData) {
        feedEl.textContent = "";
        const box = document.createElement("div");
        box.className = "deck-state";
        const sp = document.createElement("div");
        sp.className = "spinner";
        sp.setAttribute("aria-hidden", "true");
        const p = document.createElement("p");
        p.textContent = "Gathering the latest news...";
        box.appendChild(sp);
        box.appendChild(p);
        feedEl.appendChild(box);
      }
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      let res;
      try {
        // The page head preloads /api/news, so a normal load reuses that
        // request. The server already sends Cache-Control: no-store.
        res = await fetch("/api/news" + (force ? "?refresh=1" : ""), { cache: force ? "no-store" : "default", signal: ctl.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error("Server returned " + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error("Unexpected data from server");
      // An empty list (for example every source is down on a fresh server)
      // must not wipe the stories the page already shows. Treat it as a
      // failed refresh: keep the old stories, show a toast on a manual press.
      if (data.items.length === 0 && hadData && currentItems().length > 0) {
        throw new Error("Empty feed");
      }

      // Keep already loaded full articles across refreshes.
      if (state.data) {
        const old = new Map(state.data.items.map((it) => [it.id, it]));
        data.items.forEach((it) => {
          const prev = old.get(it.id);
          if (!prev) return;
          if (!it.image && prev.image) it.image = prev.image;
          if (prev.content && (!it.content || (prev.full && !it.full))) {
            it.content = prev.content;
            it.full = prev.full || it.full;
          }
        });
      }

      // Put back article text saved on the phone, then drop saved hidden and
      // read marks for stories that left the feed.
      applyPhoneArticles(data.items);
      const present = new Set(data.items.map((i) => i.id));
      for (const id of [...state.deleted]) if (!present.has(id)) state.deleted.delete(id);
      for (const id of [...state.read]) if (!present.has(id)) state.read.delete(id);
      data.items = data.items.filter((it) => !state.deleted.has(it.id));
      state.data = data;
      invalidateItems();
      saveFeedCache(data);

      // Count stories that were published since the last visit or the last refresh.
      const seenBefore = state.lastSeen;
      if (seenBefore) {
        let fresh = 0;
        for (const it of data.items) {
          if (it.timestamp && it.timestamp > seenBefore && !state.deleted.has(it.id)) fresh++;
        }
        state.newCount = fresh;
      } else {
        state.newCount = 0;
      }
      state.lastSeen = Date.now();
      saveSeenLocal();
      updateNewPill();

      // Stay on the same story after a refresh, if it still exists.
      if (prevItem) {
        const items = currentItems();
        const i = items.findIndex((it) => it.id === prevItem.id);
        state.index = i >= 0 ? i : Math.min(state.index, Math.max(0, items.length - 1));
      } else {
        state.index = Math.min(state.index, Math.max(0, currentItems().length - 1));
      }

      updateHeader();
      renderTabs();

      const openStoryEl = prevItem
        ? feedEl.querySelector('.story[data-id="' + String(prevItem.id).replace(/"/g, "") + '"]')
        : null;
      const openStillThere = !!(wasExpanded && openStoryEl && currentItems().some((it) => it.id === prevItem.id));
      if (openStillThere) {
        // The list may have a new length after a refresh. Keep the footer
        // counter of the story on screen in step with the tab counts.
        const idxEl = openStoryEl.querySelector(".story-index");
        const list = currentItems();
        if (idxEl && list.length) idxEl.textContent = (state.index + 1) + " / " + list.length;
      } else {
        state.expanded = false;
        renderDeck();
      }
    } catch (err) {
      // One quiet retry is only worth it for a fast failure (a cold server or a
      // short network drop). After a slow timeout, show the message at once.
      const fastFail = Date.now() - startedAt < 8000;
      if (!hadData && !force && !attempt && fastFail) {
        setTimeout(() => { if (!state.data) load(false, 1); }, 800);
      } else if (!hadData) {
        report("feed_fail");
        feedEl.textContent = "";
        const box = document.createElement("div");
        box.className = "deck-state";
        const p = document.createElement("p");
        const timedOut = err && err.name === "AbortError";
        p.textContent = timedOut
          ? "Could not load the news right now. The server did not answer in time. Try the Refresh button in a moment."
          : "Could not load the news right now. " + (err && err.message ? "(" + err.message + ") " : "") + "Try the Refresh button in a moment.";
        box.appendChild(p);
        feedEl.appendChild(box);
      } else if (force) {
        report("feed_fail");
        toast("Refresh failed. Try again in a moment.");
      }
    } finally {
      state.loading = false;
      if (!silent) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove("spinning");
      }
    }
  }

  /* ===== Events ===== */

  refreshBtn.addEventListener("click", () => load(true));
  infoBtn.addEventListener("click", openInfo);
  infoSheet.addEventListener("click", (e) => {
    if (e.target === infoSheet) closeInfo();
  });

  // A long press on a story image must not open the browser image menu.
  feedEl.addEventListener("contextmenu", (e) => {
    if (e.target && e.target.closest && e.target.closest("img.photo, img.hero")) e.preventDefault();
  });

  if (newPill) {
    newPill.addEventListener("click", () => {
      state.newCount = 0;
      updateNewPill();
    });
  }

  if (searchBtn && searchRow && searchInput) {
    searchBtn.addEventListener("click", () => {
      state.searchOpen = !state.searchOpen;
      if (!state.searchOpen) {
        state.query = "";
        invalidateItems(true);
        state.index = 0;
        state.expanded = false;
      }
      syncSearchUi();
      syncHudHeight();
      if (state.searchOpen) setTimeout(() => { try { searchInput.focus(); } catch (e) { /* focus is optional */ } }, 30);
      else { renderTabs(); renderDeck(); }
    });
    searchInput.addEventListener("input", () => {
      state.query = searchInput.value.trim();
      state.searchOpen = true;
      invalidateItems(true);
      state.index = 0;
      state.expanded = false;
      renderTabs();
      renderDeck();
    });
    if (searchClear) {
      searchClear.addEventListener("click", () => {
        state.query = "";
        state.searchOpen = false;
        syncSearchUi();
        invalidateItems(true);
        state.index = 0;
        state.expanded = false;
        renderTabs();
        renderDeck();
        syncHudHeight();
      });
    }
  }

  document.addEventListener("keydown", (e) => {
    if (e.target && e.target.tagName === "INPUT") {
      if (e.key === "Escape") {
        state.query = "";
        state.searchOpen = false;
        syncSearchUi();
        invalidateItems(true);
        state.index = 0;
        renderTabs();
        renderDeck();
        syncHudHeight();
        if (e.target.blur) e.target.blur();
      }
      return;
    }
    if (e.key === "Escape") {
      if (!infoSheet.hidden) closeInfo();
      else if (state.expanded) collapseStory();
      return;
    }
    if (!infoSheet.hidden) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); goDir(-1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); goDir(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); goDir(1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); goDir(-1); }
  });

  window.addEventListener("popstate", () => {
    if (state.expanded) collapseStory(false);
    else if (!infoSheet.hidden) closeInfo(false);
  });

  window.addEventListener("resize", syncHudHeight);
  if (window.ResizeObserver) {
    try { new ResizeObserver(syncHudHeight).observe(hudEl); } catch (e) { /* not needed */ }
  }

  // Auto-refresh only while the page is visible. This saves battery and data.
  setInterval(() => { if (document.visibilityState !== "hidden") load(false); }, 10 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || !state.data) return;
    const age = Date.now() - Date.parse(state.data.generatedAt || 0);
    if (age > 10 * 60 * 1000) load(false);
  });
  setInterval(updateHeader, 60 * 1000);

  // A reload while an article or the info panel was open leaves its history
  // entry behind. Drop it so the next Back press behaves as expected.
  if (history.state && (history.state.dgfSheet || history.state.dgfInfo)) {
    try { history.replaceState(null, ""); } catch (e) { /* history is optional */ }
  }

  loadStore();
  applyFontScale();
  syncHudHeight();
  if (restoreFeedCache()) {
    // Show the last feed at once, then quietly get the newest stories.
    updateHeader();
    renderTabs();
    renderDeck();
    load(false, 0, true);
  } else {
    load(false);
  }

  // Offline helper and home-screen app (optional; the page works without it).
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      try {
        navigator.serviceWorker.register("/sw.js").catch(() => { report("sw_fail"); /* optional */ });
      } catch (e) { /* optional */ }
    });
  }
})();
