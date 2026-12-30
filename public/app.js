(function () {
  "use strict";

  const TABS = [
    { id: "all", label: "All" },
    { id: "jrpg", label: "Anime & JRPG", tags: ["jrpg"] },
    { id: "pokemon", label: "Pokemon", tags: ["pokemon"] },
    { id: "trending", label: "Trending", tags: ["trending"] },
    { id: "releases", label: "Releases & Trailers", tags: ["releases", "trailers"] },
    { id: "deals", label: "Deals", tags: ["deals"] }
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
  const SWIPE_GO = 34;      // how far you must drag to change story (px)
  const SWIPE_FAST = 0.16;  // fast flick speed (px per ms)
  const AXIS_LOCK = 6;      // direction is chosen after this small move (px)

  const state = {
    data: null,
    activeTab: "all",
    index: 0,
    expanded: false,
    animating: false,
    read: new Set(),
    deleted: new Set(),
    loadingArticles: new Set(),
    articleTried: new Set(),
    loading: false
  };

  let suppressClickUntil = 0;
  // A quick second tap (double tap) must not close a just-opened article or
  // hide a second story.
  let sheetGuardUntil = 0;
  let hideGuardUntil = 0;
  let enterClass = "";
  let toastTimer = null;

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

  /* ===== Saved state (read stories and hidden stories) ===== */

  function loadStore() {
    try {
      const r = JSON.parse(localStorage.getItem(READ_KEY) || "[]");
      if (Array.isArray(r)) r.forEach((id) => state.read.add(String(id)));
    } catch (e) { /* no saved read list */ }
    try {
      const d = JSON.parse(localStorage.getItem(DELETED_KEY) || "[]");
      if (Array.isArray(d)) d.forEach((id) => state.deleted.add(String(id)));
    } catch (e) { /* no saved hidden list */ }
  }

  function saveStore() {
    try {
      localStorage.setItem(READ_KEY, JSON.stringify([...state.read]));
      localStorage.setItem(DELETED_KEY, JSON.stringify([...state.deleted]));
    } catch (e) { /* storage is full or blocked */ }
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

  function matchesTab(item, tab) {
    if (!tab.tags) return true;
    const tags = item.tags || [];
    return tab.tags.some((t) => tags.includes(t));
  }

  function itemsForTab(tabId) {
    if (!state.data) return [];
    const tab = TABS.find((t) => t.id === tabId) || TABS[0];
    return state.data.items.filter((it) => !state.deleted.has(it.id) && matchesTab(it, tab));
  }

  // The list for the open tab is kept until the feed, tab or hidden set changes.
  let itemsCache = null;
  function invalidateItems() { itemsCache = null; }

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
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1700);
  }

  let lastHudH = -1;
  function syncHudHeight() {
    const h = hudEl.offsetHeight;
    if (h === lastHudH) return;
    lastHudH = h;
    document.documentElement.style.setProperty("--hud-h", h + "px");
  }

  // Some sites block direct image loads. Try our own image route as a fallback.
  function attachImageFallback(img, src) {
    img.addEventListener("error", () => {
      if (!img.dataset.retried && src) {
        img.dataset.retried = "1";
        img.src = "/api/img?u=" + encodeURIComponent(src);
      } else {
        // Both the direct image and our fallback failed. Show nothing, not a broken icon.
        img.style.display = "none";
      }
    });
  }

  // Only web links are safe to put in an anchor. Anything else is shown as plain text.
  function safeLink(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url) ? url : "";
  }

  /* ===== Tabs ===== */

  function renderTabs() {
    tabsEl.textContent = "";
    // Count the stories for every tab in one pass.
    const counts = {};
    const live = state.data ? state.data.items.filter((it) => !state.deleted.has(it.id)) : [];
    TABS.forEach((tab) => {
      let n = 0;
      for (let i = 0; i < live.length; i++) if (matchesTab(live[i], tab)) n++;
      counts[tab.id] = n;
    });
    TABS.forEach((tab) => {
      const count = counts[tab.id];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tab" + (state.activeTab === tab.id ? " active" : "");
      btn.setAttribute("aria-pressed", state.activeTab === tab.id ? "true" : "false");
      const label = document.createElement("span");
      label.textContent = tab.label;
      const c = document.createElement("span");
      c.className = "count";
      c.textContent = String(count);
      btn.append(label, c);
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
      tabsEl.appendChild(btn);
    });
    syncHudHeight();
  }

  /* ===== Story view ===== */

  function buildPhoto(item) {
    const img = document.createElement("img");
    img.className = "photo";
    img.alt = "";
    img.decoding = "async";
    img.src = item.image;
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
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "sheet-close";
    closeBtn.textContent = "\u2715 Close";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      collapseStory();
    });
    bar.append(left, closeBtn);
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
      img.src = item.image;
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

    if (!item.full && item.kind !== "deal") {
      const note = document.createElement("p");
      if (state.loadingArticles.has(item.id)) {
        note.className = "loading-note";
        note.textContent = "Loading the full article...";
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
      link.textContent = "Open on " + (item.source || "source site") + " \u2197";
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
    story.className = "story" + (read ? " read" : "") + (state.expanded ? " expanded" : "");
    story.dataset.id = item.id;
    story.setAttribute("role", "group");
    story.setAttribute("aria-label", item.title || "Untitled");

    const bgWrap = document.createElement("div");
    bgWrap.className = "story-bg";
    bgWrap.appendChild(buildBgEmpty(item));
    bgWrap.appendChild(buildScrim());
    story.appendChild(bgWrap);

    const media = document.createElement("div");
    media.className = "story-media";
    if (item.image) media.appendChild(buildPhoto(item));
    story.appendChild(media);

    const body = document.createElement("div");
    body.className = "story-body";
    body.appendChild(buildTags(item, read));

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
    hint.textContent = read ? "Tap to read again" : "Tap to read";
    foot.append(idx, hint);
    body.appendChild(foot);

    story.appendChild(body);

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
    story.appendChild(hide);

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
  function ensureSheet(story, item) {
    let sheet = story.querySelector(".sheet");
    if (sheet) return sheet;
    sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.appendChild(buildSheetInner(item));
    sheet.addEventListener("click", onSheetClick);
    story.appendChild(sheet);
    return sheet;
  }

  function renderDeck() {
    if (!state.data) return;
    const items = currentItems();
    feedEl.textContent = "";
    if (items.length === 0) {
      state.expanded = false;
      const box = document.createElement("div");
      box.className = "deck-state";
      const p = document.createElement("p");
      p.textContent = "No stories in this section right now. Check back later or press Refresh.";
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
    if (state.expanded) loadFullArticle(item);
  }

  // Load and decode the next and previous story images in advance, so a swipe feels instant.
  // Each image is decoded only once.
  const preloaded = new Set();
  function preloadNear(items, index) {
    [index + 1, index - 1].forEach((i) => {
      const it = items[i];
      if (!it || !it.image || preloaded.has(it.image)) return;
      if (preloaded.size > 200) preloaded.clear();
      preloaded.add(it.image);
      const img = new Image();
      img.decoding = "async";
      img.src = it.image;
      if (img.decode) img.decode().catch(() => {});
    });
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
    loadFullArticle(item);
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
    const top = sheet.scrollTop;
    sheet.replaceChildren(buildSheetInner(item));
    sheet.scrollTop = top;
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

  function loadFullArticle(item) {
    if (item.full || state.loadingArticles.has(item.id) || state.articleTried.has(item.id)) return;
    state.loadingArticles.add(item.id);
    state.articleTried.add(item.id);
    refreshExpanded(item); // show "Loading the full article..."
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    fetch("/api/article?id=" + encodeURIComponent(item.id), { cache: "no-store", signal: ctl.signal })
      .then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      })
      .then((data) => {
        if (data && typeof data.content === "string" && data.content.length > (item.content || "").length) item.content = data.content;
        if (data && data.image) item.image = data.image;
        // Only real full content hides the calm note. If the article is still
        // short, keep the note and try again the next time the story is opened.
        item.full = !!(data && data.full);
        if (!item.full) state.articleTried.delete(item.id);
        syncLiveItem(item);
      })
      .catch(() => {
        state.articleTried.delete(item.id);
      })
      .finally(() => {
        clearTimeout(timer);
        state.loadingArticles.delete(item.id);
        const live = currentItem();
        if (state.expanded && live && live.id === item.id) refreshExpanded(live);
      });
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
    moveStory(dir);
  }

  function hideCurrent() {
    if (Date.now() < hideGuardUntil) return;
    const item = currentItem();
    if (!item) return;
    hideGuardUntil = Date.now() + 450;
    state.expanded = false;
    state.animating = false;
    state.read.delete(item.id);
    state.deleted.add(item.id);
    if (state.data) state.data.items = state.data.items.filter((it) => it.id !== item.id);
    invalidateItems();
    saveStore();
    const items = currentItems();
    if (state.index >= items.length) state.index = Math.max(0, items.length - 1);
    enterClass = "enter-next";
    renderTabs();
    renderDeck();
    toast("Story hidden. It will not show again.");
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
      const movePx = inRange ? primary : primary * 0.35;
      curDir = dir;
      curInRange = inRange;

      if (axis === "x") story.style.transform = "translate3d(" + movePx + "px, 0, 0)";
      else story.style.transform = "translate3d(0, " + movePx + "px, 0)";
      story.style.opacity = String(Math.max(0.6, 1 - dist / 1400));

      let label;
      if (inRange) {
        if (axis === "x") label = dir > 0 ? "Next \u2192" : "\u2190 Previous";
        else label = dir > 0 ? "Next \u2191" : "\u2193 Previous";
      } else {
        label = dir > 0 ? "Last story" : "First story";
      }
      // Only touch the page when the chip text or state really changes.
      if (chipLabel !== label) { chip.textContent = label; chipLabel = label; }
      if (!chipShown) { chip.classList.add("show"); chipShown = true; }
      const ready = inRange && dist >= SWIPE_GO;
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
      const shouldGo = inRange && (dist >= SWIPE_GO || (speed >= SWIPE_FAST && dist >= 10));

      suppressClickUntil = Date.now() + 420;
      axis = null;
      pid = null;
      dx = 0;
      dy = 0;
      curDir = 0;

      if (shouldGo) {
        hideChip();
        story.classList.remove("dragging");
        state.animating = true;
        story.style.transition = "transform 0.15s ease-in, opacity 0.15s ease-in";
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
        }, 150);
      } else {
        resetVisuals();
        if (!inRange && dist >= SWIPE_GO) {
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

  async function load(force, attempt) {
    if (state.loading) return;
    state.loading = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add("spinning");
    const hadData = !!state.data;
    const prevItem = hadData ? currentItem() : null;
    const wasExpanded = state.expanded;
    const startedAt = Date.now();
    try {
      if (!hadData) {
        feedEl.innerHTML = '<div class="deck-state"><div class="spinner" aria-hidden="true"></div><p>Gathering the latest news...</p></div>';
      }
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      let res;
      try {
        res = await fetch("/api/news" + (force ? "?refresh=1" : ""), { cache: "no-store", signal: ctl.signal });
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
          if (prev && prev.full && !it.full) { it.content = prev.content; it.full = true; }
          if (prev && !it.image && prev.image) it.image = prev.image;
        });
      }

      // Drop saved hidden and read marks for stories that left the feed.
      const present = new Set(data.items.map((i) => i.id));
      for (const id of [...state.deleted]) if (!present.has(id)) state.deleted.delete(id);
      for (const id of [...state.read]) if (!present.has(id)) state.read.delete(id);
      data.items = data.items.filter((it) => !state.deleted.has(it.id));
      state.data = data;
      invalidateItems();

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
        toast("Refresh failed. Try again in a moment.");
      }
    } finally {
      state.loading = false;
      refreshBtn.disabled = false;
      refreshBtn.classList.remove("spinning");
    }
  }

  /* ===== Events ===== */

  refreshBtn.addEventListener("click", () => load(true));
  infoBtn.addEventListener("click", openInfo);
  infoSheet.addEventListener("click", (e) => {
    if (e.target === infoSheet) closeInfo();
  });

  document.addEventListener("keydown", (e) => {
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

  setInterval(() => load(false), 10 * 60 * 1000);
  setInterval(updateHeader, 60 * 1000);

  // A reload while an article or the info panel was open leaves its history
  // entry behind. Drop it so the next Back press behaves as expected.
  if (history.state && (history.state.dgfSheet || history.state.dgfInfo)) {
    try { history.replaceState(null, ""); } catch (e) { /* history is optional */ }
  }

  loadStore();
  syncHudHeight();
  load(false);
})();
