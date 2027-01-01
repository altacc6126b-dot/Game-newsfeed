(function () {
  "use strict";

  const GAME_TABS = [
    { id: "all", label: "All" },
    { id: "jrpg", label: "Anime & JRPG", tags: ["jrpg"] },
    { id: "pokemon", label: "Pokemon", tags: ["pokemon"] },
    { id: "trending", label: "Trending", tags: ["trending"] },
    { id: "releases", label: "Releases & Trailers", tags: ["releases", "trailers"] },
    { id: "deals", label: "Deals", tags: ["deals"] },
    { id: "saved", label: "Saved" },
    { id: "hidden", label: "Hidden" },
    { id: "coming", label: "Coming soon" }
  ];

  const AI_TABS = [
    { id: "all", label: "All" },
    { id: "cheap", label: "Cheap & Strong", tags: ["cheap"] },
    { id: "pricing", label: "Pricing & Deals", tags: ["pricing"] },
    { id: "agents", label: "Coding Agents", tags: ["agents"] },
    { id: "apps", label: "Apps & Beginner", tags: ["apps"] },
    { id: "saved", label: "Saved" },
    { id: "hidden", label: "Hidden" },
    { id: "coming", label: "Coming soon" }
  ];

  const TAG_LABEL = {
    jrpg: "Anime & JRPG",
    pokemon: "Pokemon",
    trending: "Trending",
    releases: "Release",
    trailers: "Trailer",
    deals: "Deal",
    cheap: "Cheap & Strong",
    pricing: "Pricing & Deals",
    agents: "Coding Agents",
    apps: "Apps & Beginner"
  };

  const TAG_ORDER = {
    game: ["pokemon", "jrpg", "deals", "releases", "trailers", "trending"],
    ai: ["cheap", "pricing", "agents", "apps"]
  };

  // Coming soon words: gaming release dates, and AI launches, releases and
  // offer end dates.
  const GAME_RELEASE_WORD_RE = /\b(launch\w*|releas\w*|arriv\w*|drops?|dropping|debut\w*|premiere\w*|available|hits?|starts?|begins?|set for|delayed|comes out|coming out)\b/i;
  const GAME_NOT_RELEASE_RE = /\b(event|events|reveal\w*|beta|betas|test|tests|testing|showcase|stream\w*|preview\w*|demo|demos|trailer\w*)\b/i;
  const AI_RELEASE_WORD_RE = /\b(launch\w*|releas\w*|available|available now|rolls? out|rolling out|coming to|general availability|ga|out now|waitlists?|betas?|ends?|expir\w*|until|deadlines?)\b/i;
  const AI_NOT_RELEASE_RE = /\b(event|events|reveal\w*|showcase|stream\w*|preview\w*|demos?|trailer\w*)\b/i;

  const FEED_ORDER = ["game", "ai"];
  const FEED_DEFS = {
    game: {
      id: "game", prefix: "dgf", title: "Daily Game Feed",
      loading: "Gathering the latest news...", tabs: GAME_TABS,
      comingWordRe: GAME_RELEASE_WORD_RE, comingNotRe: GAME_NOT_RELEASE_RE,
      filters: "Your filters hid " // full text is built in renderInfo
    },
    ai: {
      id: "ai", prefix: "aif", title: "Daily AI Feed",
      loading: "Gathering the latest AI news...", tabs: AI_TABS,
      comingWordRe: AI_RELEASE_WORD_RE, comingNotRe: AI_NOT_RELEASE_RE,
      filters: "Your filters hid "
    }
  };

  // Storage keys come from the feed prefix. Gaming keeps its old dgf.* keys,
  // so old saved, read and hidden stories stay after the update.
  function storageKey(feedId, name) { return FEED_DEFS[feedId].prefix + "." + name; }
  const FONT_KEY = "dgf.fontScale";
  const SWIPE_GO = 34;      // how far you must drag to change story (px)
  const SWIPE_FAST = 0.16;  // fast flick speed (px per ms)
  const AXIS_LOCK = 6;      // direction is chosen after this small move (px)
  const PULL_GO = 90;       // how far you must pull down on the first story to refresh (px)
  const FEED_GO = 60;       // how far you must drag sideways to change feed (px)
  const SWIPE_MS = 110;     // story and feed exit animation (ms)
  const HIDDEN_TTL = 72 * 60 * 60 * 1000; // hidden snapshots expire after 72 hours
  const HIDDEN_MAX = 200;   // at most this many hidden snapshots per feed
  const HIDDEN_CHARS_MAX = 300000; // content + summary characters kept per feed
  const HIDDEN_PRUNE_MS = 30 * 60 * 1000; // clean expired snapshots while open

  let fontScale = 1;

  // Each feed keeps its own story, tab, saved list, read marks, hidden list,
  // muted sources, search, cached feed and article cache.
  function makeFeedState(id) {
    return {
      id: id,
      def: FEED_DEFS[id],
      data: null,
      activeTab: "all",
      index: 0,
      expanded: false,
      animating: false,
      read: new Set(),
      deleted: new Set(),
      saved: [],
      hidden: [],
      muted: new Set(),
      query: "",
      searchOpen: false,
      lastSeen: 0,
      newCount: 0,
      loadingArticles: new Set(),
      articleTried: new Set(),
      prefetching: new Set(),
      loading: false,
      itemsCache: null,
      comingCache: null,
      articleStore: {},
      lastHidden: null,
      loadedAt: 0,
      tabEls: [],
      storeLoaded: false
    };
  }

  const FEEDS = { game: makeFeedState("game"), ai: makeFeedState("ai") };
  let activeFeedId = "game";
  // state is the feed on screen. Switch it only in showFeed().
  let state = FEEDS[activeFeedId];
  let feedSwitching = false;

  let deferPreload = false;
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
  const brandTitleEl = document.getElementById("brandTitle");
  const feedSwitchEl = document.getElementById("feedSwitch");

  /* ===== Saved state (read, hidden recycle bin, saved, muted sources) ===== */

  function loadStore(fs) {
    if (fs.storeLoaded) return;
    fs.storeLoaded = true;
    const k = (name) => storageKey(fs.id, name);
    try {
      const r = JSON.parse(localStorage.getItem(k("read")) || "[]");
      if (Array.isArray(r)) r.forEach((id) => fs.read.add(String(id)));
    } catch (e) { /* no saved read list */ }
    try {
      const d = JSON.parse(localStorage.getItem(k("deleted")) || "[]");
      if (Array.isArray(d)) d.forEach((id) => fs.deleted.add(String(id)));
    } catch (e) { /* no saved hidden list */ }
    try {
      const s = JSON.parse(localStorage.getItem(k("saved")) || "[]");
      if (Array.isArray(s)) fs.saved = s.filter((x) => x && x.id && x.title);
    } catch (e) { /* no saved stories */ }
    try {
      const h = JSON.parse(localStorage.getItem(k("hidden")) || "[]");
      if (Array.isArray(h)) fs.hidden = h.filter((x) => x && x.id && x.title);
    } catch (e) { /* no hidden stories */ }
    try {
      const m = JSON.parse(localStorage.getItem(k("mutedSources")) || "[]");
      if (Array.isArray(m)) m.forEach((name) => fs.muted.add(String(name)));
    } catch (e) { /* no muted sources */ }
    try {
      const v = Number(localStorage.getItem(k("lastSeen")) || 0);
      if (Number.isFinite(v) && v > 0) fs.lastSeen = v;
    } catch (e) { /* no last visit time */ }
    try {
      const a = JSON.parse(localStorage.getItem(k("articles")) || "{}");
      if (a && typeof a === "object" && !Array.isArray(a)) fs.articleStore = a;
    } catch (e) { /* no saved articles on the phone */ }
    try {
      const f = Number(localStorage.getItem(FONT_KEY) || 1);
      if (Number.isFinite(f) && f >= 0.8 && f <= 1.5) fontScale = f;
    } catch (e) { /* default text size */ }
    // Hidden snapshots can use article text saved on the phone, and anything
    // older than 72 hours is cleared now. The deleted tombstones stay.
    applyPhoneArticles(fs.hidden, fs);
    pruneHidden(fs);
  }

  function saveStore(fs) {
    fs = fs || state;
    try {
      localStorage.setItem(storageKey(fs.id, "read"), JSON.stringify([...fs.read]));
      localStorage.setItem(storageKey(fs.id, "deleted"), JSON.stringify([...fs.deleted]));
    } catch (e) { /* storage is full or blocked */ }
  }

  function saveSavedLocal(fs) {
    fs = fs || state;
    try { localStorage.setItem(storageKey(fs.id, "saved"), JSON.stringify(fs.saved)); } catch (e) { /* storage full */ }
  }
  function saveHiddenLocal(fs) {
    fs = fs || state;
    try { localStorage.setItem(storageKey(fs.id, "hidden"), JSON.stringify(fs.hidden)); } catch (e) { report("storage_fail"); }
  }
  function saveMutedLocal(fs) {
    fs = fs || state;
    try { localStorage.setItem(storageKey(fs.id, "mutedSources"), JSON.stringify([...fs.muted])); } catch (e) { /* storage blocked */ }
  }
  function saveSeenLocal(fs) {
    fs = fs || state;
    try { localStorage.setItem(storageKey(fs.id, "lastSeen"), String(fs.lastSeen)); } catch (e) { /* storage blocked */ }
  }

  /* ===== Hidden recycle bin ===== */

  // Hidden snapshots are a 72 hour recycle bin, newest first. They never
  // replace fs.deleted: pruning a snapshot leaves the tombstone that keeps the
  // story out of the main feed, so an expired hidden story cannot come back
  // until it leaves the server feed. The list is small enough for localStorage:
  // at most HIDDEN_MAX entries and HIDDEN_CHARS_MAX content+summary characters.
  function hiddenChars(it) {
    return String((it && it.content) || "").length + String((it && it.summary) || "").length;
  }

  function pruneHidden(fs, now) {
    fs = fs || state;
    now = now || Date.now();
    let changed = !Array.isArray(fs.hidden);
    const source = Array.isArray(fs.hidden) ? fs.hidden : [];
    const kept = [];
    const seen = new Set();
    for (const it of source) {
      const at = Number(it && it.hiddenAt);
      if (!it || !it.id || !it.title || !Number.isFinite(at) || now - at >= HIDDEN_TTL || seen.has(it.id)) {
        changed = true;
        continue;
      }
      seen.add(it.id);
      kept.push(it);
    }
    if (kept.length > HIDDEN_MAX) {
      kept.length = HIDDEN_MAX;
      changed = true;
    }
    let chars = 0;
    for (const it of kept) chars += hiddenChars(it);
    while (kept.length && chars > HIDDEN_CHARS_MAX) {
      chars -= hiddenChars(kept.pop());
      changed = true;
    }
    if (!changed) return false;
    fs.hidden = kept;
    invalidateItems(true, fs);
    saveHiddenLocal(fs);
    return true;
  }

  // Clean every feed's recycle bin on a timer and when the page becomes
  // visible. The active Hidden deck is redrawn if something expired.
  function pruneAllHidden() {
    let activeChanged = false;
    for (const id of FEED_ORDER) {
      const fs = FEEDS[id];
      if (!fs.storeLoaded) continue;
      if (pruneHidden(fs) && fs === state) activeChanged = true;
    }
    if (!activeChanged) return;
    if (state.activeTab === "hidden") {
      const items = currentItems();
      if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
      state.expanded = false;
      state.animating = false;
      renderTabs();
      renderDeck();
    } else {
      renderTabs();
    }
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
  function matchesQuery(item, fs) {
    fs = fs || state;
    if (!fs.query) return true;
    if (fs.queryLower === undefined || fs.queryCached !== fs.query) {
      fs.queryCached = fs.query;
      fs.queryLower = fs.query.toLowerCase();
    }
    const q = fs.queryLower;
    return itemTitleLc(item).includes(q) || itemSourceLc(item).includes(q);
  }

  function itemsForTab(tabId, fs) {
    fs = fs || state;
    if (tabId === "saved") {
      return fs.saved.filter((it) => !fs.deleted.has(it.id) && matchesQuery(it, fs));
    }
    if (tabId === "hidden") {
      // The recycle bin shows hidden snapshots even when their source is muted
      // or their deleted tombstone is still set, just like Saved copies.
      return fs.hidden.filter((it) => matchesQuery(it, fs));
    }
    if (tabId === "coming") return [];
    if (!fs.data) return [];
    const tab = fs.def.tabs.find((t) => t.id === tabId) || fs.def.tabs[0];
    return fs.data.items.filter((it) =>
      !fs.deleted.has(it.id) && !fs.muted.has(it.source) && matchesTab(it, tab) && matchesQuery(it, fs)
    );
  }

  // The list for the open tab is kept until the feed, tab, saved set or hidden set changes.
  function invalidateItems(keepComing, fs) {
    fs = fs || state;
    fs.itemsCache = null;
    if (!keepComing) fs.comingCache = null;
  }

  function currentItemsOf(fs) {
    if (!fs.itemsCache) fs.itemsCache = itemsForTab(fs.activeTab, fs);
    return fs.itemsCache;
  }

  function currentItems() {
    return currentItemsOf(state);
  }

  function currentItem() {
    const items = currentItems();
    return items[state.index] || null;
  }

  function sortedTags(item) {
    const order = TAG_ORDER[state.id] || TAG_ORDER.game;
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
    document.documentElement.style.setProperty("--art", String(fontScale));
  }

  function changeFontScale(delta) {
    fontScale = Math.round(Math.min(1.5, Math.max(0.8, fontScale + delta)) * 100) / 100;
    try { localStorage.setItem(FONT_KEY, String(fontScale)); } catch (e) { /* storage blocked */ }
    applyFontScale();
    toast("Text size: " + Math.round(fontScale * 100) + "%");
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

  // Run a task after the screen has painted. Two frames wait for the paint,
  // the short timer keeps the work out of the fast local-network window.
  function afterFirstPaint(fn) {
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(fn, 350)));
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
  function attachImageFallback(img, src, onFail) {
    img.addEventListener("error", () => {
      const step = img.dataset.retried || "0";
      if (!src || step === "2") {
        img.style.display = "none";
        report("image_fail");
        if (typeof onFail === "function") onFail();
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
  function saveArticleToPhone(item, fs) {
    fs = fs || state;
    if (!item || item.kind === "deal" || !hasFullText(item)) return;
    // A broken value must never stop saving.
    if (typeof item.content !== "string") return;
    const text = item.content || "";
    if (text.length <= (item.summary || "").length + 20) return;
    const store = fs.articleStore;
    store[item.id] = { c: text, f: !!item.full };
    const keys = Object.keys(store);
    let total = 0;
    for (const k of keys) total += (store[k] && store[k].c ? store[k].c.length : 0);
    let i = 0;
    while ((keys.length - i > 80 || total > 300000) && i < keys.length) {
      const k = keys[i++];
      total -= (store[k] && store[k].c ? store[k].c.length : 0);
      delete store[k];
    }
    try { localStorage.setItem(storageKey(fs.id, "articles"), JSON.stringify(store)); } catch (e) { /* storage full */ report("storage_fail"); }
  }

  // Put phone-saved article text back on stories that came without it.
  function applyPhoneArticles(items, fs) {
    fs = fs || state;
    if (!Array.isArray(items)) return;
    const store = fs.articleStore;
    for (const it of items) {
      if (it.kind === "deal" || hasFullText(it)) continue;
      const c = store[it.id];
      if (c && typeof c.c === "string" && c.c.length > (it.summary || "").length) {
        it.content = c.c;
        it.full = true;
      }
    }
  }

  // Keep the last feed on the phone so the first story shows at once on the
  // next visit. The fresh feed replaces it as soon as it arrives.
  function saveFeedCache(data, fs) {
    fs = fs || state;
    try {
      const light = {
        generatedAt: data.generatedAt,
        hiddenSwitch2: data.hiddenSwitch2,
        hiddenSports: data.hiddenSports,
        hiddenNotAi: data.hiddenNotAi,
        sources: data.sources,
        items: data.items.map((it) => ({
          id: it.id, title: it.title, link: it.link, date: it.date, timestamp: it.timestamp,
          summary: it.summary, content: "", full: !!it.full, image: it.image, author: it.author,
          source: it.source, kind: it.kind, tags: it.tags, video: !!it.video
        }))
      };
      localStorage.setItem(storageKey(fs.id, "feedCache"), JSON.stringify(light));
    } catch (e) { /* storage is full or blocked */ report("storage_fail"); }
  }

  function restoreFeedCache(fs) {
    try {
      const raw = localStorage.getItem(storageKey(fs.id, "feedCache"));
      if (!raw) return false;
      const c = JSON.parse(raw);
      if (!c || !Array.isArray(c.items) || !c.items.length) return false;
      const gen = Date.parse(c.generatedAt || 0);
      if (!Number.isFinite(gen) || Date.now() - gen > 12 * 3600 * 1000) return false;
      c.items = c.items.filter((it) => it && it.id && it.title && !fs.deleted.has(it.id));
      if (!c.items.length) return false;
      if (!Array.isArray(c.sources)) c.sources = [];
      applyPhoneArticles(c.items, fs);
      fs.data = c;
      fs.loadedAt = gen;
      invalidateItems(false, fs);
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

  // Only titles that talk about a launch, release or end date count. A date in
  // a title like "event starts Dec. 30" or "reveal on Jan. 5" does not count.
  function comingItems() {
    if (!state.data) return [];
    if (state.comingCache) return state.comingCache;
    const wordRe = state.def.comingWordRe;
    const notRe = state.def.comingNotRe;
    const list = [];
    state.data.items.forEach((it) => {
      if (it.kind === "deal" || state.deleted.has(it.id) || state.muted.has(it.source)) return;
      const title = it.title || "";
      if (!wordRe.test(title) || notRe.test(title)) return;
      const d = parseReleaseDate(title);
      if (d) list.push({ item: it, ts: d.ts, label: d.label });
    });
    list.sort((a, b) => a.ts - b.ts);
    state.comingCache = list;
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

  // Build a Hidden tab card's Restore button. Put the story back into this
  // feed's data at its timestamp position, clear its deleted tombstone and
  // remove its hidden snapshot.
  function restoreHidden(item) {
    const fs = state;
    const snapIdx = fs.hidden.findIndex((s) => s.id === item.id);
    if (snapIdx < 0) return;
    const snap = fs.hidden[snapIdx];
    fs.hidden.splice(snapIdx, 1);
    fs.deleted.delete(item.id);
    if (fs.data) {
      const list = fs.data.items;
      if (!list.some((it) => it.id === item.id)) {
        const ts = Number(snap.timestamp) || 0;
        let at = list.findIndex((it) => (Number(it.timestamp) || 0) < ts);
        if (at < 0) at = list.length;
        list.splice(at, 0, snap);
      }
    }
    saveStore(fs);
    saveHiddenLocal(fs);
    invalidateItems(false, fs);
    if (fs === state) {
      if (state.activeTab === "hidden") {
        const items = currentItems();
        if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
        state.expanded = false;
      }
      renderTabs();
      renderDeck();
    }
    toast("Story restored.");
  }

  function buildRestoreBtn(item) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "restore-btn";
    b.textContent = "\u21A9 Restore";
    b.title = "Put this story back in your feed";
    b.setAttribute("aria-label", "Restore this story");
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      restoreHidden(item);
    });
    return b;
  }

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
  /* ===== Share a story ===== */

  function buildShareBtn(item, cls) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls || "share-btn";
    b.textContent = "\u2197 Share";
    b.title = "Share this story";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      runLate("shareStory", [item]);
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

  function renderTabs() {
    pruneHidden(state);
    const tabs = state.def.tabs;
    // Count the stories for every tab in one pass over the feed, so a search
    // keystroke does not walk the list once per tab.
    const counts = {};
    for (const tab of tabs) counts[tab.id] = 0;
    const tagTabs = tabs.filter((t) => t.tags);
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
    counts.hidden = state.hidden.filter((it) => !hasQuery || matchesQuery(it, state)).length;
    counts.coming = comingItems().length;
    // Build the buttons once per feed, then only change the numbers and the
    // active mark. A search keystroke does not rebuild the tab row.
    if (state.tabEls.length !== tabs.length) {
      tabsEl.textContent = "";
      state.tabEls.length = 0;
      tabs.forEach((tab) => {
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
          const pruned = pruneHidden(state);
          if (state.activeTab === tab.id) {
            if (pruned) {
              if (state.activeTab === "hidden") {
                const items = currentItems();
                if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
                state.expanded = false;
              }
              renderTabs();
              if (state.activeTab === "hidden") renderDeck();
            }
            return;
          }
          state.activeTab = tab.id;
          state.index = 0;
          state.expanded = false;
          state.animating = false;
          enterClass = "";
          invalidateItems();
          renderTabs();
          renderDeck();
        });
        state.tabEls.push(btn);
        tabsEl.appendChild(btn);
      });
    }
    tabs.forEach((tab, i) => {
      const btn = state.tabEls[i];
      const on = state.activeTab === tab.id;
      btn.className = "tab" + (on ? " active" : "");
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const txt = String(counts[tab.id]);
      if (btn._count.textContent !== txt) btn._count.textContent = txt;
    });
    renderFeedSwitch();
    syncHudHeight();
  }

  /* ===== Newsfeeds: Gaming and AI ===== */

  function prefersReducedMotion() {
    try { return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }

  function feedShortName(id) { return id === "ai" ? "AI" : "Gaming"; }

  function renderFeedSwitch() {
    if (!feedSwitchEl) return;
    FEED_ORDER.forEach((id) => {
      let btn = feedSwitchEl.querySelector('[data-feed="' + id + '"]');
      if (!btn) {
        btn = document.createElement("button");
        btn.type = "button";
        btn.className = "feed-btn";
        btn.setAttribute("data-feed", id);
        const dot = document.createElement("span");
        dot.className = "feed-dot";
        const label = document.createElement("span");
        label.textContent = feedShortName(id);
        btn.append(dot, label);
        btn.title = id === "ai" ? "AI news. Swipe left." : "Gaming news. Swipe right.";
        btn.addEventListener("click", () => {
          if (state.id === id || feedSwitching || state.animating || state.expanded) return;
          switchFeed(id);
        });
        feedSwitchEl.appendChild(btn);
      }
      const on = state.id === id;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  // Show a feed that is already in memory. Its own tab, story, saved list,
  // search and caches stay as they were.
  function showFeed(feedId) {
    activeFeedId = feedId;
    state = FEEDS[feedId];
    if (!state.storeLoaded) loadStore(state);
    document.title = state.def.title;
    if (brandTitleEl) brandTitleEl.textContent = state.def.title;
    syncSearchUi();
    updateNewPill();
    updateHeader();
    tabsEl.textContent = "";
    state.tabEls.length = 0;
    renderTabs();
    renderDeck();
    syncHudHeight();
    if (!infoSheet.hidden) runLate("renderInfo", []);
  }

  // The loading deck used when the active feed has no stories yet.
  function showFeedLoading(fs) {
    feedEl.textContent = "";
    const box = document.createElement("div");
    box.className = "deck-state";
    const sp = document.createElement("div");
    sp.className = "spinner";
    sp.setAttribute("aria-hidden", "true");
    const p = document.createElement("p");
    p.textContent = fs.def.loading;
    box.appendChild(sp);
    box.appendChild(p);
    feedEl.appendChild(box);
  }

  // Load a feed once. Cached data shows at once; a feed older than 10 minutes
  // refreshes quietly in the background.
  function ensureFeed(feedId) {
    const fs = FEEDS[feedId];
    if (!fs.storeLoaded) loadStore(fs);
    if (fs.loading) {
      // A quiet prefetch is already fetching this feed. If the user just
      // switched here, show the normal loading deck; the request is shared.
      if (activeFeedId === feedId && !fs.data) showFeedLoading(fs);
      return;
    }
    if (!fs.data) {
      // Show the feed saved on this phone at once, then get fresh stories quietly.
      if (restoreFeedCache(fs)) {
        if (activeFeedId === feedId) {
          deferPreload = true;
          updateHeader();
          tabsEl.textContent = "";
          fs.tabEls.length = 0;
          renderTabs();
          renderDeck();
          syncHudHeight();
        } else {
          preloadInactiveFirstImageWhenIdle(fs);
        }
        loadFor(feedId, false, 0, true);
        return;
      }
      // A background call is for the feed that is not on screen; stay quiet.
      loadFor(feedId, false, 0, activeFeedId !== feedId);
      return;
    }
    const age = Date.now() - Date.parse(fs.data.generatedAt || 0);
    if (!Number.isFinite(age) || age > 10 * 60 * 1000) loadFor(feedId, false, 0, true);
  }

  let aiWarmScheduled = false;
  // Warm the AI feed once, after the first gaming card has painted and the
  // browser is idle, so the first switch to AI does not wait for the network.
  // Skipped on Save-Data/2G, offline or a hidden page; the switch still loads.
  function warmAiWhenIdle() {
    if (aiWarmScheduled || activeFeedId !== "game" || !FEEDS.game.data || FEEDS.ai.data) return;
    aiWarmScheduled = true;
    afterFirstPaint(() => {
      if (activeFeedId !== "game" || !FEEDS.game.data || FEEDS.ai.data) { aiWarmScheduled = false; return; }
      const run = () => {
        if (activeFeedId !== "game" || FEEDS.ai.data) { aiWarmScheduled = false; return; }
        if (FEEDS.ai.loading) return;
        if (document.visibilityState === "hidden" || navigator.onLine === false) { aiWarmScheduled = false; return; }
        const conn = navigator.connection;
        if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ""))) return;
        if (feedSwitching) { aiWarmScheduled = false; return; }
        ensureFeed("ai");
      };
      if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 2000 });
      else setTimeout(run, 900);
    });
  }

  // Switch feeds with a short sideways slide. fromGesture is true when a
  // finger swipe already started the exit animation.
  function switchFeed(targetId, fromGesture) {
    if (!FEED_DEFS[targetId] || targetId === state.id) return false;
    if (feedSwitching || state.expanded || !infoSheet.hidden) return false;
    if (state.animating && !fromGesture) return false;
    const fromIdx = FEED_ORDER.indexOf(state.id);
    const toIdx = FEED_ORDER.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return false;
    // A finger to the left goes to the next feed: the deck leaves to the left
    // and the new feed comes in from the right.
    const dir = toIdx > fromIdx ? -1 : 1;
    const fs = state;
    fs.animating = true;
    feedSwitching = true;
    suppressClickUntil = Date.now() + 420;
    // Start the target feed while the old card slides out, instead of after
    // the animation. This is most useful for the first Gaming -> AI switch.
    ensureFeed(targetId);
    const oldEl = feedEl.firstElementChild;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      fs.animating = false;
      showFeed(targetId);
      const el = feedEl.firstElementChild;
      if (el && !prefersReducedMotion()) {
        el.style.transition = "none";
        el.style.transform = "translate3d(" + (dir < 0 ? "44px" : "-44px") + ", 0, 0)";
        el.style.opacity = "0.55";
        void el.offsetWidth;
        el.style.transition = "transform 0.17s ease-out, opacity 0.17s ease-out";
        el.style.transform = "";
        el.style.opacity = "";
        setTimeout(() => {
          el.style.transition = "";
          el.style.transform = "";
          el.style.opacity = "";
        }, 220);
      }
      feedSwitching = false;
      ensureFeed(targetId);
    };
    if (oldEl && !prefersReducedMotion()) {
      oldEl.style.transition = "transform 0.11s ease-in, opacity 0.11s ease-in";
      oldEl.style.transform = "translate3d(" + (dir * 110) + "%, 0, 0)";
      oldEl.style.opacity = "0";
      setTimeout(finish, 110);
    } else {
      finish();
    }
    return true;
  }

  /* ===== Story view ===== */

  // Tells the reader if a story picture is still loading, or if the story
  // really has no picture (in the feed or after all image fallbacks failed).
  function buildMediaState(kind) {
    const box = document.createElement("div");
    if (kind === "loading") {
      box.className = "media-state media-state-loading";
      box.setAttribute("role", "status");
      box.setAttribute("aria-label", "Loading image");
      const sp = document.createElement("span");
      sp.className = "spinner";
      sp.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = "Loading image\u2026";
      box.append(sp, label);
    } else {
      box.className = "media-state media-state-none";
      box.textContent = "No image";
    }
    return box;
  }

  function buildPhoto(item, state) {
    const img = document.createElement("img");
    img.className = "photo";
    img.alt = "";
    img.dataset.img = item.image || "";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.fetchPriority = "high";
    if (state) {
      img.addEventListener("load", () => { if (state.isConnected) state.remove(); });
    }
    attachImageFallback(img, item.image, () => {
      if (state && state.isConnected) state.replaceWith(buildMediaState("none"));
    });
    img.src = thumbUrl(item.image, item);
    return img;
  }

  // Replace the "No image" chip when a picture arrives later from the article.
  function updateStoryMedia(item) {
    if (!item || !item.image) return;
    const storyEl = feedEl.querySelector(".story");
    if (!storyEl || storyEl.dataset.id !== item.id) return;
    const media = storyEl.querySelector(".story-media");
    if (!media) return;
    const existing = media.querySelector(".photo");
    // A failed picture is hidden and can be replaced when the article finds
    // one. A visible picture for the same image URL stays as it is.
    if (existing && existing.style.display !== "none" && existing.dataset.img === item.image) return;
    const chip = buildMediaState("loading");
    media.replaceChildren(buildPhoto(item, chip), chip);
    const bg = storyEl.querySelector(".bg-empty");
    if (bg) bg.textContent = "";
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
    if (item.image) {
      const state = buildMediaState("loading");
      media.appendChild(buildPhoto(item, state));
      media.appendChild(state);
    } else {
      media.appendChild(buildMediaState("none"));
    }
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
        runLate("openTrailer", [item]);
      });
      actions.appendChild(tb);
    }
    actions.appendChild(buildSaveBtn(item, ""));
    actions.appendChild(buildShareBtn(item, ""));
    if (state.activeTab === "hidden") {
      actions.appendChild(buildRestoreBtn(item));
    } else {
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
    }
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
      runLate("expandStory", [story, item]);
    });

    attachGestures(story, chip);

    return story;
  }

  // The full article view is built only when a story is opened. Swiping
  // between stories stays light because the article text is not built.
  // What the open article sheet shows. If this value did not change, the
  // sheet is not rebuilt (no flicker, no copied image work).
  function renderDeck() {
    stopPrefetch();
    pruneHidden(state);
    // Hidden comes from this phone's recycle bin, so it can be read even
    // before a fresh feed arrives. Every other tab waits for the feed.
    if (!state.data && state.activeTab !== "hidden") {
      showFeedLoading(state);
      updateProgress();
      return;
    }
    if (state.activeTab === "coming") {
      feedEl.textContent = "";
      state.expanded = false;
      updateProgress();
      runLate("renderComingList", []);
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
      if (state.query) {
        p.textContent = "No stories match \"" + state.query + "\". Clear the search or try another tab.";
      } else if (state.activeTab === "hidden") {
        p.textContent = "Nothing hidden right now. Stories you hide stay here for 72 hours.";
      } else {
        p.textContent = "No stories in this section right now. Check back later or press Refresh.";
      }
      box.appendChild(p);
      feedEl.appendChild(box);
      return;
    }
    if (state.index < 0) state.index = 0;
    if (state.index >= items.length) state.index = items.length - 1;
    const item = items[state.index];
    const story = buildStory(item, items.length);
    if (state.expanded) runLate("ensureSheet", [story, item]);
    if (enterClass) {
      story.classList.add(enterClass);
      enterClass = "";
    }
    feedEl.appendChild(story);
    scheduleLate();
    warmAiWhenIdle();
    if (deferPreload) {
      deferPreload = false;
      // The first story is on screen; warm the next pictures after the paint
      // so they do not share the link with the main picture.
      afterFirstPaint(() => {
        if (!state.data) return;
        const list = currentItems();
        if (list.length) preloadNear(list, state.index);
      });
    } else {
      preloadNear(items, state.index);
    }
    // Automatic prefetch waits for the idle load; it must not start the file.
    runLate("prefetchNext", [items, state.index], true);
    if (state.expanded) runLate("loadFullArticle", [item]);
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

  // Warm the first picture of a feed that is not on screen (normally AI while
  // the Gaming card is being read). It runs at idle and with low priority, so
  // it never holds up the visible card or the first image.
  function preloadInactiveFirstImage(fs) {
    if (!fs || !fs.data || activeFeedId === fs.id) return;
    if (document.visibilityState === "hidden" || navigator.onLine === false) return;
    const conn = navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ""))) return;
    const list = itemsForTab(fs.activeTab, fs);
    const it = list[fs.index] || list[0];
    if (!it || !it.image || preloaded.has(it.image)) return;
    preloaded.add(it.image);
    const img = new Image();
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.fetchPriority = "low";
    preloadRefs.add(img);
    const drop = () => preloadRefs.delete(img);
    img.onload = drop;
    img.onerror = () => { preloaded.delete(it.image); drop(); };
    img.src = thumbUrl(it.image, it);
    if (img.decode) img.decode().catch(() => {});
  }

  function preloadInactiveFirstImageWhenIdle(fs) {
    if (!fs || !fs.data || activeFeedId === fs.id) return;
    afterFirstPaint(() => {
      if (!fs.data || activeFeedId === fs.id) return;
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(() => { if (fs.data && activeFeedId !== fs.id) preloadInactiveFirstImage(fs); }, { timeout: 1500 });
      } else {
        setTimeout(() => { if (fs.data && activeFeedId !== fs.id) preloadInactiveFirstImage(fs); }, 400);
      }
    });
  }

  // Get the full text of the next 1-2 news stories in the background while
  // you read, so a tap shows the whole article at once. Skipped on Save-Data,
  // 2G, or when the phone is offline.
  /* ===== Open and close the full article ===== */

  // After a feed refresh the story list has new item objects. Copy the loaded
  // article onto the live item so the text is not lost or left loading.
  // One request per story, shared by the background prefetch and an open
  // article. A tap during prefetch waits for the same reply instead of
  // starting a second download.
  /* ===== Moving between stories ===== */

  function moveStory(dir) {
    if (state.expanded) return false;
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
    // Keep a snapshot for the Hidden recycle bin. The deleted tombstone below
    // still does the suppressing, so a refresh cannot bring the story back.
    const snapshot = snapshotOf(item);
    snapshot.hiddenAt = Date.now();
    state.hidden = state.hidden.filter((s) => s.id !== item.id);
    state.hidden.unshift(snapshot);
    state.expanded = false;
    state.animating = false;
    state.read.delete(item.id);
    state.deleted.add(item.id);
    state.saved = state.saved.filter((s) => s.id !== item.id);
    saveSavedLocal();
    if (state.data) state.data.items = state.data.items.filter((it) => it.id !== item.id);
    invalidateItems();
    pruneHidden(state, snapshot.hiddenAt);
    saveHiddenLocal(state);
    saveStore();
    const items = currentItems();
    if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
    enterClass = "enter-next";
    renderTabs();
    renderDeck();
    state.lastHidden = { feedId: state.id, item, dataItems, dataIdx, wasSaved, wasRead, at: Date.now() };
    toastUndo("Story hidden.", "Undo", undoHide);
  }

  // Put the last hidden story back where it was.
  function undoHide() {
    // The Undo button can still be visible after feed switches, so restore
    // whichever feed hid a story most recently, not just the current feed.
    let fs = state;
    let h = fs.lastHidden;
    for (const id of FEED_ORDER) {
      const cand = FEEDS[id];
      const ch = cand.lastHidden;
      if (ch && (!h || (ch.at || 0) > (h.at || 0))) { fs = cand; h = ch; }
    }
    fs.lastHidden = null;
    if (!h || !FEEDS[h.feedId]) return;
    const target = FEEDS[h.feedId];
    target.deleted.delete(h.item.id);
    // Undo also takes the snapshot out of Hidden, so the story only appears
    // in the main tabs again.
    const hiddenIdx = target.hidden.findIndex((s) => s.id === h.item.id);
    if (hiddenIdx >= 0) {
      target.hidden.splice(hiddenIdx, 1);
      saveHiddenLocal(target);
    }
    if (h.wasRead) target.read.add(h.item.id);
    if (h.wasSaved && !target.saved.some((s) => s.id === h.item.id)) target.saved.unshift(h.wasSaved);
    // Put the story back at the exact feed slot it came from, so ties in
    // time and source order do not move it to the end of the feed.
    const list = target.data ? target.data.items : null;
    if (list && !list.some((it) => it.id === h.item.id)) {
      const at = h.dataIdx >= 0 ? Math.min(h.dataIdx, list.length) : list.length;
      list.splice(at, 0, h.item);
    }
    saveStore(target);
    saveSavedLocal(target);
    invalidateItems(false, target);
    if (target !== state) { toast("Story restored in the other feed."); return; }
    const items = currentItems();
    const i = items.findIndex((it) => it.id === h.item.id);
    if (i >= 0) state.index = i;
    else if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
    enterClass = "enter-prev";
    renderTabs();
    renderDeck();
    toast("Story restored.");
  }

  /* ===== Swipe gestures ===== */
  // Swipe up = next story, swipe down = previous story (TikTok style).
  // Swipe left = next newsfeed, swipe right = previous newsfeed.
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
    let curTarget = "";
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
      let inRange;
      let targetId = "";
      const primary = axis === "x" ? dx : dy;
      const dist = Math.abs(primary);
      if (axis === "x") {
        // Finger left = next feed (Gaming to AI), finger right = previous feed.
        dir = dx < 0 ? 1 : -1;
        const at = FEED_ORDER.indexOf(state.id);
        targetId = FEED_ORDER[at + dir] || "";
        inRange = !!targetId;
        // A sideways drag is a clear intent to switch. Start loading the target
        // feed now, during the gesture, so the switch does not wait for data.
        if (inRange) ensureFeed(targetId);
      } else {
        dir = dy < 0 ? 1 : -1; // up = next, down = previous
        const items = currentItems();
        const target = state.index + dir;
        inRange = target >= 0 && target < items.length;
      }
      // Pull down on the first story = pull to refresh (there is no previous story there).
      const pull = axis === "y" && dir === -1 && !inRange;
      const movePx = inRange ? primary : pull ? Math.min(primary * 0.45, 80) : primary * 0.35;
      curDir = dir;
      curInRange = inRange;
      curPull = pull;
      curTarget = targetId;

      if (axis === "x") story.style.transform = "translate3d(" + movePx + "px, 0, 0)";
      else story.style.transform = "translate3d(0, " + movePx + "px, 0)";
      story.style.opacity = String(Math.max(0.6, 1 - dist / 1400));

      let label;
      if (inRange) {
        if (axis === "x") label = dir > 0 ? feedShortName(targetId) + " \u2192" : "\u2190 " + feedShortName(targetId);
        else label = dir > 0 ? "Next \u2191" : "\u2193 Previous";
      } else if (pull) {
        label = dist >= PULL_GO ? "Release to refresh" : "Pull to refresh";
      } else if (axis === "x") {
        label = feedShortName(state.id) + " feed";
      } else {
        label = dir > 0 ? "Last story" : "First story";
      }
      // Only touch the page when the chip text or state really changes.
      if (chipLabel !== label) { chip.textContent = label; chipLabel = label; }
      if (!chipShown) { chip.classList.add("show"); chipShown = true; }
      const ready = axis === "x" ? (inRange && dist >= FEED_GO) : pull ? dist >= PULL_GO : (inRange && dist >= SWIPE_GO);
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
      const targetId = curTarget;
      const shouldGo = inRange && (ax === "x"
        ? (dist >= FEED_GO || (speed >= SWIPE_FAST && dist >= 10))
        : (dist >= SWIPE_GO || (speed >= SWIPE_FAST && dist >= 10)));

      suppressClickUntil = Date.now() + 420;
      axis = null;
      pid = null;
      dx = 0;
      dy = 0;
      curDir = 0;
      curPull = false;
      curTarget = "";

      if (shouldGo) {
        hideChip();
        story.classList.remove("dragging");
        state.animating = true;
        story.style.transition = "transform 0.11s ease-in, opacity 0.11s ease-in";
        story.style.transform = ax === "x"
          ? "translate3d(" + (sign * 110) + "%, 0, 0)"
          : "translate3d(0, " + (sign * 110) + "%, 0)";
        story.style.opacity = "0";
        if (ax === "x") {
          // Sideways swipe: switch to the other feed.
          if (!switchFeed(targetId, true)) {
            state.animating = false;
            resetVisuals();
          }
        } else {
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
          }, SWIPE_MS);
        }
      } else if (wasPull && dist >= PULL_GO) {
        resetVisuals();
        suppressClickUntil = Date.now() + 600;
        if (!state.loading) {
          toast("Refreshing...");
          load(true);
        }
      } else {
        resetVisuals();
        if (ax === "y" && !inRange && dist >= SWIPE_GO) {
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

  /* ===== Header ===== */

  // The date text is the same all day and locale formatting is not cheap, so
  // format it once per day instead of on every header update (boot + feed).
  let headerDayKey = "";
  let headerDayText = "";
  let updatedTitleFor = "";
  function updateHeader() {
    const now = new Date();
    const dayKey = now.getFullYear() + "-" + (now.getMonth() + 1) + "-" + now.getDate();
    if (dayKey !== headerDayKey) {
      headerDayKey = dayKey;
      headerDayText = now.toLocaleDateString(undefined, {
        weekday: "long", year: "numeric", month: "long", day: "numeric"
      });
      todayLine.textContent = headerDayText;
    } else if (todayLine.textContent !== headerDayText) {
      todayLine.textContent = headerDayText;
    }
    if (brandTitleEl && brandTitleEl.textContent !== state.def.title) brandTitleEl.textContent = state.def.title;
    if (document.title !== state.def.title) document.title = state.def.title;
    if (state.data) {
      updatedAt.textContent = "Updated " + relTime(state.data.generatedAt);
      // The full date tooltip is not visible until hover. Set it after the
      // first paint so its locale work is out of the boot path.
      const stamp = state.data.generatedAt;
      if (updatedTitleFor !== stamp) {
        updatedTitleFor = stamp;
        updatedAt.title = "";
        afterFirstPaint(() => {
          if (state.data && state.data.generatedAt === stamp) {
            updatedAt.title = new Date(stamp).toLocaleString();
          }
        });
      }
    } else {
      updatedTitleFor = "";
      updatedAt.textContent = "";
      updatedAt.title = "";
    }
  }

  /* ===== Load the feed ===== */

  // Load one feed. The feed may not be the one on screen if the user switched
  // while the request was running, so every UI update checks it.
  async function loadFor(feedId, force, attempt, silent) {
    const fs = FEEDS[feedId];
    if (!fs || fs.loading) return;
    fs.loading = true;
    const isActive = () => activeFeedId === feedId;
    if (isActive() && !silent) {
      refreshBtn.disabled = true;
      refreshBtn.classList.add("spinning");
    }
    const hadData = !!fs.data;
    const prevItem = hadData ? (itemsForTab(fs.activeTab, fs)[fs.index] || null) : null;
    const wasExpanded = fs.expanded;
    const startedAt = Date.now();
    try {
      if (!hadData && isActive()) showFeedLoading(fs);
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      let res;
      try {
        // The page head preloads the gaming feed, so a normal load reuses that
        // request. The AI feed loads with its feed id.
        const base = feedId === "ai" ? "/api/news?feed=ai" : "/api/news";
        const url = base + (force ? (feedId === "ai" ? "&refresh=1" : "?refresh=1") : "");
        res = await fetch(url, { cache: force ? "no-store" : "default", signal: ctl.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error("Server returned " + res.status);
      const data = await res.json();
      if (!data || !Array.isArray(data.items)) throw new Error("Unexpected data from server");
      // An empty list (for example every source is down on a fresh server)
      // must not wipe the stories the page already shows, even when the open
      // tab or search happens to be empty. Treat it as a failed refresh.
      if (data.items.length === 0 && hadData && fs.data.items.length > 0) {
        throw new Error("Empty feed");
      }

      // Keep already loaded full articles across refreshes.
      if (fs.data) {
        const old = new Map(fs.data.items.map((it) => [it.id, it]));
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
      applyPhoneArticles(data.items, fs);
      // A partial feed is missing the failed sources' stories, so dropping
      // their ids here would make hidden stories come back when the source
      // recovers. Only prune marks from a complete feed.
      if (!data.partial) {
        const present = new Set(data.items.map((i) => i.id));
        for (const id of [...fs.deleted]) if (!present.has(id)) fs.deleted.delete(id);
        for (const id of [...fs.read]) if (!present.has(id)) fs.read.delete(id);
      }
      data.items = data.items.filter((it) => !fs.deleted.has(it.id));
      fs.data = data;
      fs.loadedAt = Date.now();
      invalidateItems(false, fs);
      // The phone cache is not needed for the first paint. Write it after the
      // screen has the first story, so its JSON work is not in the boot path.
      afterFirstPaint(() => { if (fs.data === data) saveFeedCache(data, fs); });
      // While the user is still reading the other feed, warm the first picture
      // of this one in the background so a switch paints the photo at once.
      if (!isActive()) preloadInactiveFirstImageWhenIdle(fs);

      // Count stories that were published since the last visit or the last refresh.
      const seenBefore = fs.lastSeen;
      if (seenBefore) {
        let fresh = 0;
        for (const it of data.items) {
          if (it.timestamp && it.timestamp > seenBefore && !fs.deleted.has(it.id)) fresh++;
        }
        fs.newCount = fresh;
      } else {
        fs.newCount = 0;
      }
      fs.lastSeen = Date.now();
      saveSeenLocal(fs);
      if (!isActive()) return;
      updateNewPill();

      // Stay on the same story after a refresh, if it still exists.
      if (prevItem) {
        const items = currentItems();
        const i = items.findIndex((it) => it.id === prevItem.id);
        fs.index = i >= 0 ? i : Math.min(fs.index, Math.max(0, items.length - 1));
      } else {
        fs.index = Math.min(fs.index, Math.max(0, currentItems().length - 1));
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
        if (idxEl && list.length) idxEl.textContent = (fs.index + 1) + " / " + list.length;
      } else {
        fs.expanded = false;
        if (!hadData) deferPreload = true;
        renderDeck();
      }
    } catch (err) {
      // One quiet retry is only worth it for a fast failure (a cold server or a
      // short network drop). After a slow timeout, show the message at once.
      const fastFail = Date.now() - startedAt < 8000;
      // A prefetch that fails while its feed is still in the background stays
      // quiet. One that became the active feed follows the normal retry path.
      const quiet = silent && !isActive();
      if (!hadData && !force && !attempt && fastFail && !quiet) {
        setTimeout(() => { if (!fs.data) loadFor(feedId, false, 1); }, 800);
      } else if (!hadData) {
        if (quiet) return;
        report("feed_fail");
        if (!isActive()) return;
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
        if (isActive()) toast("Refresh failed. Try again in a moment.");
      }
    } finally {
      fs.loading = false;
      if (isActive()) {
        refreshBtn.disabled = false;
        refreshBtn.classList.remove("spinning");
      }
    }
  }

  function load(force, attempt, silent) {
    return loadFor(state.id, force, attempt, silent);
  }

  /* ===== Late features: loaded when idle after the first story paints ===== */

  // The article view, info panel, coming list, share/trailer links and the
  // background article prefetch live in /app-late.js. Boot code calls them
  // through runLate(). If the file is not ready yet (a very fast tap), the
  // call starts the file at once and runs it as soon as it installs.
  const late = {};
  const lateQueue = [];
  let lateLoading = false;
  let lateInstalled = false;
  let lateScheduled = false;
  let lateIdle = null;
  let lateIdleTimer = null;

  function installLate(fns) {
    lateInstalled = true;
    Object.assign(late, fns);
    while (lateQueue.length) {
      const job = lateQueue.shift();
      try { job(); } catch (e) { /* one late feature must not break the deck */ }
    }
  }
  function loadLate(urgent) {
    if (lateInstalled || lateLoading) return;
    if (lateIdle !== null && typeof cancelIdleCallback === "function") {
      cancelIdleCallback(lateIdle);
      lateIdle = null;
    }
    if (lateIdleTimer !== null) { clearTimeout(lateIdleTimer); lateIdleTimer = null; }
    lateLoading = true;
    const s = document.createElement("script");
    s.src = "/app-late.js";
    s.async = true;
    if ("fetchPriority" in s) s.fetchPriority = urgent ? "high" : "low";
    s.onload = () => { lateLoading = false; };
    s.onerror = () => { lateLoading = false; report("late_fail"); };
    document.head.appendChild(s);
  }
  function scheduleLate() {
    if (lateInstalled || lateLoading || lateScheduled) return;
    lateScheduled = true;
    // After the first story paints, wait for an idle moment so parsing the
    // late file does not compete with the first swipe. The timeout loads it
    // anyway, and a tap starts it at once.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (lateInstalled || lateLoading) return;
      if (typeof requestIdleCallback === "function") {
        lateIdle = requestIdleCallback(() => { lateIdle = null; loadLate(false); }, { timeout: 2000 });
      } else {
        lateIdleTimer = setTimeout(() => { lateIdleTimer = null; loadLate(false); }, 900);
      }
    }));
  }
  function runLate(name, args, lazy) {
    if (late[name]) return late[name].apply(null, args || []);
    lateQueue.push(() => { if (late[name]) late[name].apply(null, args || []); });
    if (!lazy && !lateInstalled && !lateLoading) loadLate(true);
    return undefined;
  }
  function stopPrefetch() {
    if (late.stopPrefetch) late.stopPrefetch();
  }
  window.__dgfBoot = {
    get state() { return state; },
    get activeFeedId() { return activeFeedId; },
    get suppressClickUntil() { return suppressClickUntil; },
    get sheetGuardUntil() { return sheetGuardUntil; },
    set sheetGuardUntil(v) { sheetGuardUntil = v; },
    get enterClass() { return enterClass; },
    set enterClass(v) { enterClass = v; },
    feedEl, infoSheet, infoCard,
    relTime, hasFullText, changeFontScale, safeLink, thumbUrl, attachImageFallback, buildPhoto,
    buildMediaState, updateStoryMedia,
    buildShareBtn, buildSaveBtn, toast, report, saveStore, saveSavedLocal, saveHiddenLocal, saveMutedLocal,
    saveArticleToPhone, invalidateItems, currentItems, currentItem, comingItems, syncSearchUi,
    pruneHidden, pruneAllHidden, restoreHidden,
    renderTabs, renderDeck, installLate
  };

  /* ===== Events ===== */

  refreshBtn.addEventListener("click", () => load(true));
  infoBtn.addEventListener("click", () => runLate("openInfo", []));
  infoSheet.addEventListener("click", (e) => {
    if (e.target === infoSheet) runLate("closeInfo", []);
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
      if (!infoSheet.hidden) runLate("closeInfo", []);
      else if (state.expanded) runLate("collapseStory", []);
      return;
    }
    if (!infoSheet.hidden) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); switchFeed(FEED_ORDER[FEED_ORDER.indexOf(state.id) - 1]); }
    else if (e.key === "ArrowRight") { e.preventDefault(); switchFeed(FEED_ORDER[FEED_ORDER.indexOf(state.id) + 1]); }
    else if (e.key === "ArrowUp") { e.preventDefault(); goDir(1); }
    else if (e.key === "ArrowDown") { e.preventDefault(); goDir(-1); }
  });

  window.addEventListener("popstate", () => {
    if (state.expanded) runLate("collapseStory", [false]);
    else if (!infoSheet.hidden) runLate("closeInfo", [false]);
  });

  window.addEventListener("resize", syncHudHeight);
  if (window.ResizeObserver) {
    try { new ResizeObserver(syncHudHeight).observe(hudEl); } catch (e) { /* not needed */ }
  }

  // Auto-refresh only while the page is visible. This saves battery and data.
  setInterval(() => { if (document.visibilityState !== "hidden") load(false); }, 10 * 60 * 1000);
  // Hidden snapshots expire after 72 hours. Clean them while the page stays
  // open and when it returns from the background; deleted tombstones stay.
  setInterval(pruneAllHidden, HIDDEN_PRUNE_MS);
  document.addEventListener("visibilitychange", () => {
    pruneAllHidden();
    if (document.visibilityState !== "visible") return;
    warmAiWhenIdle();
    if (!state.data) return;
    const age = Date.now() - Date.parse(state.data.generatedAt || 0);
    if (age > 10 * 60 * 1000) load(false);
  });
  window.addEventListener("online", () => warmAiWhenIdle());
  setInterval(updateHeader, 60 * 1000);

  // A reload while an article or the info panel was open leaves its history
  // entry behind. Drop it so the next Back press behaves as expected.
  if (history.state && (history.state.dgfSheet || history.state.dgfInfo)) {
    try { history.replaceState(null, ""); } catch (e) { /* history is optional */ }
  }

  loadStore(FEEDS.game);
  loadStore(FEEDS.ai);
  applyFontScale();
  updateHeader();
  renderFeedSwitch();
  syncHudHeight();
  if (restoreFeedCache(FEEDS.game)) {
    // Show the last gaming feed at once, then quietly get the newest stories.
    // Keep the next-image warm-up until after this first card has painted too.
    deferPreload = true;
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
