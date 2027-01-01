// Late features for Daily Game Feed and Daily AI Feed: article view, info
// panel, coming soon list, share and trailer links, and background article
// prefetch. app.js loads this file after the first story paints. It reaches
// the boot code through window.__dgfBoot and installs its functions there.
(function () {
  "use strict";
  const B = window.__dgfBoot;
  if (!B) return;

  let prefetchTimer = null;
  const articleRequests = new Map();

  const GAME_HOW_TO = [
    "Tap a story to open the full article. Tap the article to close it.",
    "A story turns grey after you open it. You can open it again at any time.",
    "Swipe left or right to change newsfeed: Gaming and AI.",
    "Swipe up for the next story. Swipe down for the previous story.",
    "On the first story, pull down to refresh the feed.",
    "Tap \u2606 Save to keep a story in the Saved tab. Saved stories stay on this phone.",
    "Tap \u2197 Share to send the story link to a friend or copy it.",
    "In an article, use A\u2212 and A+ in the top row to change the text size.",
    "After Hide, tap Undo on the message to get the story back.",
    "Tap the search button to find stories by title or source.",
    "Coming soon lists release dates from story titles, soonest first.",
    "Press Hide to remove a story from your feed.",
    "On a keyboard, use the arrow keys. Left and right change feed. Esc closes an open article."
  ];

  const AI_HOW_TO = [
    "Tap a story to open the full article. Tap the article to close it.",
    "A story turns grey after you open it. You can open it again at any time.",
    "Swipe left or right to change newsfeed: AI and Gaming.",
    "Swipe up for the next story. Swipe down for the previous story.",
    "On the first story, pull down to refresh the feed.",
    "Tabs: Cheap & Strong models, Pricing & Deals, Coding Agents, Apps & Beginner.",
    "Tap \u2606 Save to keep an AI story in this feed's Saved tab. Saved stories stay on this phone.",
    "Tap \u2197 Share to send the story link to a friend or copy it.",
    "In an article, use A\u2212 and A+ in the top row to change the text size.",
    "After Hide, tap Undo on the message to get the story back.",
    "Tap the search button to find AI stories by title or source.",
    "Coming soon lists launch and deal end dates from story titles, soonest first.",
    "This feed is separate from Gaming: its saved, hidden and read stories stay here.",
    "On a keyboard, use the arrow keys. Left and right change feed. Esc closes an open article."
  ];

  const HOW_TO = { game: GAME_HOW_TO, ai: AI_HOW_TO };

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

  function shareStory(item) {
    const url = B.safeLink(item.link);
    if (!url) {
      B.toast("This story has no link to share.");
      return;
    }
    const title = item.title || B.state.def.title;
    if (navigator.share) {
      try {
        navigator.share({ title: title, text: title, url: url }).catch(() => { /* closed or blocked */ });
        return;
      } catch (e) { /* fall through to copy */ }
    }
    const done = () => B.toast("Link copied.");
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
      B.toast("Could not copy the link.");
    }
  }

  function buildSheetInner(item) {
    const inner = document.createElement("div");
    inner.className = "sheet-inner";

    const bar = document.createElement("div");
    bar.className = "sheet-bar";
    const left = document.createElement("span");
    const barWhen = item.date ? B.relTime(item.date) : "";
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
    right.append(B.buildShareBtn(item, "sheet-share"), B.buildSaveBtn(item, "sheet-save"), closeBtn);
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
      B.changeFontScale(-0.1);
    });
    const bigger = document.createElement("button");
    bigger.type = "button";
    bigger.className = "sheet-size-btn";
    bigger.textContent = "A+";
    bigger.title = "Larger text";
    bigger.setAttribute("aria-label", "Larger text");
    bigger.addEventListener("click", (e) => {
      e.stopPropagation();
      B.changeFontScale(0.1);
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
      img.src = B.thumbUrl(item.image, item);
      B.attachImageFallback(img, item.image);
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

    if (item.kind !== "deal" && !B.hasFullText(item)) {
      const note = document.createElement("p");
      if (B.state.loadingArticles.has(item.id) || item.full) {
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
    const linkHref = B.safeLink(item.link);
    if (linkHref) {
      const link = document.createElement("a");
      link.className = "read-more";
      link.href = linkHref;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = (item.video && !B.hasFullText(item) ? "Watch on " : "Open on ") + (item.source || "source site") + " \u2197";
      end.appendChild(link);
    }
    const tip = document.createElement("span");
    tip.textContent = "Tap anywhere to close";
    end.appendChild(tip);
    inner.appendChild(end);

    return inner;
  }

  function onSheetClick(e) {
    if (Date.now() < B.suppressClickUntil || Date.now() < B.sheetGuardUntil) return;
    if (e.target.closest("a, button")) return;
    const sel = window.getSelection ? String(window.getSelection()) : "";
    if (sel && sel.length > 0) return;
    collapseStory();
  }

  function sheetSig(item) {
    return (item.content ? item.content.length : 0) + "|" + (item.full ? 1 : 0) + "|" +
      (item.image || "") + "|" + (B.state.loadingArticles.has(item.id) ? 1 : 0);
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

  function renderComingList() {
    if (B.state.activeTab !== "coming") return;
    const wrap = document.createElement("div");
    wrap.className = "coming-wrap";
    const inner = document.createElement("div");
    inner.className = "coming-inner";
    const list = B.comingItems();
    if (list.length === 0) {
      const p = document.createElement("p");
      p.className = "coming-note";
      p.textContent = B.state.id === "ai"
        ? "No launch or deal end dates are in today's stories. Check back after a refresh."
        : "No release dates are in today's stories. Check back after a refresh.";
      inner.appendChild(p);
    } else {
      const note = document.createElement("p");
      note.className = "coming-note";
      note.textContent = B.state.id === "ai"
        ? "Launch and deal end dates found in story titles, soonest first. Tap a story to open it in the All tab."
        : "Release dates found in story titles, soonest first. Tap a story to open it in the All tab.";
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
    B.feedEl.appendChild(wrap);
  }

  function openInDeck(item) {
    B.state.activeTab = "all";
    B.state.query = "";
    B.syncSearchUi();
    B.state.index = 0;
    B.state.expanded = false;
    B.state.animating = false;
    B.enterClass = "";
    B.invalidateItems();
    const items = B.currentItems();
    const i = items.findIndex((it) => it.id === item.id);
    if (i >= 0) B.state.index = i;
    B.renderTabs();
    B.renderDeck();
    if (i >= 0) B.toast("Showing this story in All.");
    else B.toast("This source is turned off. Turn it on in the ? panel.");
  }

  function prefetchNext(items, index) {
    // A newer render replaces any prefetch that was waiting to start.
    if (prefetchTimer) { clearTimeout(prefetchTimer); prefetchTimer = null; }
    const fs = B.state;
    const feedId = fs.id;
    if (!items || fs.activeTab === "coming") return;
    if (items !== B.currentItems() || fs.index !== index) return;
    if (document.visibilityState === "hidden" || navigator.onLine === false) return;
    const conn = navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ""))) return;
    const targets = [];
    for (let k = 1; k <= 2; k++) {
      const it = items[index + k];
      if (!it) continue;
      if (it.kind === "deal" || B.hasFullText(it)) continue;
      if (fs.loadingArticles.has(it.id) || fs.articleTried.has(it.id) || fs.prefetching.has(it.id)) continue;
      targets.push(it);
    }
    if (!targets.length) return;
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      if (B.activeFeedId !== feedId || B.state !== fs || B.currentItems() !== items || fs.index !== index) return;
      targets.forEach((it) => {
        if (fs.loadingArticles.has(it.id) || fs.prefetching.has(it.id) || B.hasFullText(it)) return;
        fs.prefetching.add(it.id);
        fetchArticleData(it.id)
          .then((data) => {
            if (!data || typeof data.content !== "string" || data.content.length <= (it.content || "").length) return;
            it.content = data.content;
            if (data.full) it.full = true;
            if (data.image && !it.image) it.image = data.image;
            if (!B.hasFullText(it)) return;
            syncLiveItem(it, fs);
            B.saveArticleToPhone(it, fs);
            const savedCopy = fs.saved.find((s) => s.id === it.id);
            if (savedCopy) {
              savedCopy.content = it.content;
              savedCopy.image = it.image;
              savedCopy.full = it.full;
              B.saveSavedLocal(fs);
            }
            syncHiddenCopy(it, fs);
            if (B.activeFeedId === feedId && fs.expanded) {
              const cur = B.currentItem();
              if (cur && cur.id === it.id) refreshExpanded(cur);
            }
          })
          .catch(() => {
            // Offline or failed: the normal load runs when the story is opened.
          })
          .finally(() => fs.prefetching.delete(it.id));
      });
    }, 500);
  }

  function expandStory(story, item) {
    // A tap queued while app-late.js was loading must not open an article on
    // a card that has since been replaced or while another sheet is open.
    const cur = B.currentItem();
    if (!story || !story.isConnected || !cur || cur.id !== story.dataset.id || B.state.expanded) return;
    B.state.expanded = true;
    if (!B.state.read.has(item.id)) {
      B.state.read.add(item.id);
      B.saveStore();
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
    const needLoad = !B.hasFullText(item) && !B.state.loadingArticles.has(item.id) && !B.state.articleTried.has(item.id);
    if (needLoad) {
      B.state.loadingArticles.add(item.id);
      B.state.articleTried.add(item.id);
    }
    const sheet = ensureSheet(story, item);
    B.sheetGuardUntil = Date.now() + 420;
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
    const story = B.feedEl.querySelector(".story");
    if (!story || !B.state.expanded) return;
    B.state.expanded = false;
    story.classList.remove("expanded");
    // The card keeps the "read" class, so it turns grey now.
    if (useHistory !== false && history.state && history.state.dgfSheet) {
      try { history.back(); } catch (e) { /* history is optional */ }
    }
  }

  function refreshExpanded(item) {
    const storyEl = B.feedEl.querySelector(".story");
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
    B.updateStoryMedia(item);
  }

  function syncLiveItem(item, fs) {
    fs = fs || B.state;
    const items = fs.data ? fs.data.items : [];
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

  // Keep a Hidden recycle-bin snapshot in step with article text found for
  // the same story, so it still reads fully after a reload. A hidden card can
  // be the snapshot itself, so save that too.
  function syncHiddenCopy(item, fs) {
    fs = fs || B.state;
    const hiddenCopy = fs.hidden.find((s) => s.id === item.id);
    if (!hiddenCopy) return;
    if (hiddenCopy !== item) {
      hiddenCopy.content = item.content;
      hiddenCopy.image = item.image;
      hiddenCopy.full = item.full;
    }
    B.saveHiddenLocal(fs);
  }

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
    const fs = B.state;
    const feedId = fs.id;
    fetchArticleData(item.id)
      .then((data) => {
        if (data && typeof data.content === "string" && data.content.length > (item.content || "").length) item.content = data.content;
        if (data && data.image) item.image = data.image;
        // Only real full content hides the calm note. If the article is still
        // short, keep the note and try again the next time the story is opened.
        item.full = !!(data && data.full);
        if (!B.hasFullText(item)) fs.articleTried.delete(item.id);
        if (!B.hasFullText(item) && data && data.full === false) B.report("article_short");
        syncLiveItem(item, fs);
        B.saveArticleToPhone(item, fs);
        const savedCopy = fs.saved.find((s) => s.id === item.id);
        if (savedCopy) {
          savedCopy.content = item.content;
          savedCopy.image = item.image;
          savedCopy.full = item.full;
          B.saveSavedLocal(fs);
        }
        syncHiddenCopy(item, fs);
      })
      .catch((err) => {
        // Could not get the text now (for example, offline). Show the calm
        // note instead of a loading message, and try again next time.
        B.report(err && err.name === "AbortError" ? "article_timeout" : "article_fail");
        fs.articleTried.delete(item.id);
        item.full = false;
      })
      .finally(() => {
        fs.loadingArticles.delete(item.id);
        if (B.activeFeedId !== feedId) return;
        const live = B.currentItem();
        if (live && live.id === item.id) B.updateStoryMedia(live);
        if (fs.expanded && live && live.id === item.id) refreshExpanded(live);
      });
  }

  function loadFullArticle(item) {
    // A story opened before the next feed load may still have its text on
    // the phone. Apply it now so no network request is needed.
    if (!B.hasFullText(item)) {
      const c = B.state.articleStore[item.id];
      if (c && typeof c.c === "string" && c.c.length > (item.summary || "").length) {
        item.content = c.c;
        item.full = true;
      }
    }
    if (B.hasFullText(item)) return;
    if (B.state.loadingArticles.has(item.id) || B.state.articleTried.has(item.id)) return;
    B.state.loadingArticles.add(item.id);
    B.state.articleTried.add(item.id);
    refreshExpanded(item); // show "Loading the full article..."
    startArticleWork(item);
  }

  function renderInfo() {
    B.infoCard.textContent = "";

    const h = document.createElement("h3");
    h.textContent = "How to use";
    B.infoCard.appendChild(h);

    const list = document.createElement("ul");
    HOW_TO[B.state.id].forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      list.appendChild(li);
    });
    B.infoCard.appendChild(list);

    if (B.state.data) {
      const d = B.state.data;
      const hf = document.createElement("h4");
      hf.textContent = "Your filters";
      B.infoCard.appendChild(hf);

      const hidden = [];
      let hiddenSuffix;
      if (B.state.id === "ai") {
        if (d.hiddenNotAi) hidden.push(d.hiddenNotAi + " non-AI " + (d.hiddenNotAi === 1 ? "story" : "stories"));
        hiddenSuffix = " General tech sources only keep stories that talk about AI.";
      } else {
        if (d.hiddenSwitch2) hidden.push(d.hiddenSwitch2 + " Switch 2 exclusive " + (d.hiddenSwitch2 === 1 ? "story" : "stories"));
        if (d.hiddenSports) hidden.push(d.hiddenSports + " sports or racing " + (d.hiddenSports === 1 ? "story" : "stories"));
        hiddenSuffix = " Pokemon Winds and Waves is always kept. Stories about games that also come to PC or mobile are kept.";
      }
      const p1 = document.createElement("p");
      p1.textContent =
        "Your filters hid " + (hidden.length ? hidden.join(" and ") + " today." : "nothing today.") + hiddenSuffix;
      B.infoCard.appendChild(p1);

      const hs = document.createElement("h4");
      hs.textContent = "Sources";
      B.infoCard.appendChild(hs);

      const bad = d.sources.filter((s) => !s.ok);
      const p2 = document.createElement("p");
      p2.textContent = "Checked " + d.sources.length + " sources: " + d.sources.filter((s) => s.ok).length + " worked" +
        (bad.length ? ", failed: " + bad.map((s) => s.name).join(", ") + "." : ".");
      if (bad.length) p2.className = "bad";
      B.infoCard.appendChild(p2);

      const pTap = document.createElement("p");
      pTap.textContent = "Tap a source to hide or show its stories. Hidden sources stay hidden on this phone.";
      B.infoCard.appendChild(pTap);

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
      if (pCov.textContent) B.infoCard.appendChild(pCov);

      const srcList = document.createElement("div");
      srcList.className = "src-list";
      d.sources.forEach((s) => {
        const off = B.state.muted.has(s.name);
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
          if (B.state.muted.has(s.name)) B.state.muted.delete(s.name); else B.state.muted.add(s.name);
          B.saveMutedLocal();
          B.invalidateItems();
          const nowItems = B.currentItems();
          if (B.state.index >= nowItems.length) B.state.index = Math.max(0, nowItems.length - 1);
          B.renderTabs();
          B.renderDeck();
          renderInfo();
        });
        srcList.appendChild(btn);
      });
      B.infoCard.appendChild(srcList);

      const p3 = document.createElement("p");
      p3.textContent = "The page checks for new stories every 10 minutes. Press Refresh to check now.";
      B.infoCard.appendChild(p3);
    }

    const close = document.createElement("button");
    close.type = "button";
    close.className = "info-close";
    close.textContent = "Close";
    close.addEventListener("click", closeInfo);
    B.infoCard.appendChild(close);
  }

  function openInfo() {
    renderInfo();
    B.infoSheet.hidden = false;
    // The phone Back button closes this panel too, instead of leaving the page.
    if (!(history.state && (history.state.dgfSheet || history.state.dgfInfo))) {
      try { history.pushState({ dgfInfo: true }, ""); } catch (e) { /* history is optional */ }
    }
  }

  function closeInfo(useHistory) {
    if (B.infoSheet.hidden) return;
    B.infoSheet.hidden = true;
    if (useHistory !== false && history.state && history.state.dgfInfo) {
      try { history.back(); } catch (e) { /* history is optional */ }
    }
  }

  B.installLate({
    openTrailer, shareStory, copyText, onSheetClick, sheetSig, ensureSheet,
    renderComingList, openInDeck, prefetchNext,
    stopPrefetch: function () { clearTimeout(prefetchTimer); prefetchTimer = null; },
    expandStory, collapseStory, refreshExpanded, syncLiveItem, startArticleWork,
    loadFullArticle, renderInfo, openInfo, closeInfo
  });
})();
