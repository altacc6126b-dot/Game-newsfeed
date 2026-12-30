# Prompt: build a phone-first news feed like Daily Game Feed

Copy the text below into a new chat or code section. Replace every `[bracket]` with your own topic and sources.

Reference build (working code, tests, deploy setup): `https://github.com/altacc6126b-dot/Game-newsfeed` (branch `main`), live at `https://game-newsfeed.jisoobabi.workers.dev/`. For a different subject, make a copy with your own names and keys (see "Change the subject" at the end).

---

Build a phone-first daily news feed for **[CATEGORY, e.g. anime news / movie news / tech news / football news]**.

## What it is
- A full-screen story deck (TikTok-style) on a white background (light mode only).
- Each story is one full-screen card: whole image (never cropped or zoomed), title, source, time, short teaser, tags, card buttons (Watch trailer, Save, Share, Hide where they apply), "Tap to read", and progress line.
- Tap the card: the full article opens in a sheet that slides up. Tap the text (or the Close button, or the phone Back button) to close it. A story turns grey with a "Read" tag after you open it.
- In the article: Share, Save, Close, and A− / A+ buttons to change the text size (80%–150%, saved on the phone).
- Swipe: finger up = next, finger down = previous, finger left = previous, finger right = next. Swipe up or down must work with a light flick. Mouse and pen drag also work. Arrow keys work on a keyboard; Esc closes an open article.
- Pull down on the **first** story to refresh (settings: pull 90 px; elsewhere swipe down = previous). Show "Pull to refresh" / "Release to refresh" on the swipe chip. Never refresh when a refresh is already running, or from inside an open article.
- Tabs across the top with counts: All, [TAB 1], [TAB 2], [TAB 3], [TAB 4], [optional: Releases & Trailers, Deals], Saved, Coming soon. The active tab is remembered in memory only.
  - Saved: stories kept with the Save button (full snapshot in localStorage, so they survive even when they leave the feed).
  - Coming soon: releases/launch dates found in story titles (month/day parsing, release words only, future dates up to 550 days, soonest first; row tap opens the story in All; hidden/muted sources are skipped).
- Header: brand, date line, "Updated X ago", "N new" pill (stories newer than the last visit; tap clears), search toggle (filters title + source, with clear button), ? panel, Refresh button.
- ? panel: how-to list, counts of stories the filters hid, source health and a source on/off toggle per source (muted sources saved on the phone; skip them in tabs, counts and Coming soon).
- Undo: after Hide, show a 6-second toast with an Undo button. Undo puts the story back at the same place, with its read mark and its Saved copy.
- Search: one input, filters the open tab live (1–2 ms per keystroke).

## Targets
- Main phone: 412 x 916 CSS pixels (20:9), also check 372 x 827, 360 x 640, 320 x 568, landscape 915 x 412, small landscape 568 x 320, and Steam Deck / desktop 1280 x 800. No text may overlap the image on any screen size, also when the phone uses big system text (125% and 150%).
- Public site, no sign-in. Real phone cannot be reached by the agent, so say clearly what was only tested in browser emulation.

## Sources
- [N] RSS/Atom feeds. List them: [FEED NAME = URL, topic].
- News window: [72] hours. Deals/offers window: [168] hours if you have them.
- Drop duplicates by link and by near-identical title (shared words ratio). Keep the rule tight: the same event written with different words by two outlets may stay (that is better than merging two different stories). Check any change on real data before you loosen it. Keep only `http(s)` links.
- Clean feed text while parsing (both server and Worker): decode HTML entities, collapse spaces, strip the feed-cut tail (`Continue reading...`), a trailing `Read more` (end of text only — normal words like "read more about the game" in the middle must stay), a trailing `The post <title> appeared first on <site>` line, and WordPress shortcodes such as `[foogallery id="..."]`, `[caption ...]` ... `[/caption]`, `[gallery]`, `[embed]`, `[video]`. Keep normal editorial brackets (e.g. `[developers]`).
- Filters: hide [things the user does not want] and keep [exceptions]. Show how many stories the filters hid in the ? panel.
- Tags for tabs come from the source topic plus keyword rules on the title.
- Deal cards show a shop/price line built from the link host and the title (discount %, price, "Free").
- "Watch trailer" button: only on non-deal stories whose title has trailer/teaser; opens a YouTube search for the title.

## Architecture (keep it small and same-origin)
- Small Node.js server with no npm dependencies + static `public/` (`index.html`, `style.css`, `app.js`, plus PWA files below). Font: system font stack. No frameworks, no external scripts. Node server: `GET` only on `/api/*` (other methods get 405), path-traversal check on static files.
- Production: one Cloudflare Worker (`site/worker.js`, ESM) serves `public/` through `env.ASSETS` and all API routes. Repo has `wrangler.jsonc` (name, `main`, `assets` binding `ASSETS`, `compatibility_date`, `triggers.crons`). Cloudflare Workers Builds deploys on every push to `main` (deploy command `npx wrangler deploy`, no build command). Deploy latency is about 60–90 s. Static cache rules live in `public/_headers` (`/app.js` and `/style.css`: `public, max-age=60, stale-while-revalidate=604800`; `/sw.js`: `no-cache`; icons: `max-age=86400`; `/` and `/index.html`: `max-age=0, must-revalidate`).
- Routes: `GET /api/news` (`?refresh=1` forces fresh feeds), `GET /api/article?id=<hash>`, `GET /api/img?u=<encoded url>&w=<width>`, `GET /api/health`.
- `/api/news` must stay light: max ~120 items, max 14 per feed, **no long article text** (`content: ""`; keep `full` as the server's flag). The full text comes from `/api/article` when the story is opened or prefetched. This keeps the list around 70–80 KB.
- `/api/article` looks up the id in the feed only (never fetch a URL from the user). Try direct page fetch, read JSON-LD `articleBody`, then the article/entry-content container, then all `<p>` tags. If that fails, try readers in this order: (1) the page through Google's translate proxy: `https://<host with . -> - and - -> -->.translate.goog/<path>?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en` and run the normal HTML article extractor on it (it answers for sites that block Worker IPs with a Cloudflare check, e.g. Gematsu; use `auto` to `en`, not `en` to `en`); (2) `https://r.jina.ai/<link>`; (3) `https://urltomarkdown.herokuapp.com/?url=<encoded link>` (this one rate-limits after about 5 requests per IP, so keep it last). Some readers reject Worker IPs. Make the markdown parser stop at sidebar headings (`Upcoming Events`, `What's Popular`, `Game Info`, `Recent Comments`) and skip event-date lines. If all readers fail, show the teaser and a calm note. A reader that returns real text (150+ chars) marks the story `full`, even when short. The HTML tag stripper must accept `>` inside quoted attributes (`title="Games > X"`), or link junk leaks into the text.
- Never mark a short text as `full`. Only mark `full` when the content is real (about 500+ characters) or a reader returned real text (about 150+ characters), or the text came from the page's own article container or JSON-LD `articleBody` (150+ characters; short posts like Pokemon Blog's one-paragraph news are then complete). A reader gives the whole page text, so a short trailer post is complete. If nothing usable comes back, keep the teaser and the note.
- `/api/img`: only proxies URLs present in the current feed (allow-list), needs a browser User-Agent, rejects non-http(s), non-image and > 8 MB (resized copies > 4 MB).
  - With `w` between 120 and 1600: try the free resize service `https://wsrv.nl/?url=<encoded>&w=<w>&output=webp&q=60&we` (5 s timeout), then the second resize helper `https://i0.wp.com/<host><path>?w=<w>&quality=60&strip=all` (4.5 s timeout), and return the smaller copy. Cache by `url#w` in memory AND in Cloudflare's shared cache (`caches.default`, by `hashId(url#w)`) so every Worker copy answers at once; check memory and the shared cache before the feed allow-list wait (only allowed images are ever stored there). Long `Cache-Control` (`max-age=604800, immutable`) for resized copies. If both resize helpers fail, fall through to the full image. Invalid/missing `w` = full image. The client uses `w=600` for cards and article photos (same copy for both, 2× less data than 800; first resize 0.2–1.4 s cold, then instant).
  - Full image: origin with a Referer, then `https://i0.wp.com/<host><path>`; cache by URL. Cap the image cache by total bytes (about 32 MB Worker, 64 MB Node) and count.
- Caching: keep the feed 10 minutes in memory plus Cloudflare Cache API (`caches.default`). If the cached feed is older than the TTL but under 1 hour, **send it at once** and refresh in the background (`ctx.waitUntil(refresh())`, guarded by a plain boolean, never a stored Promise). `?refresh=1` always waits for fresh feeds. Send `Cache-Control: no-store` on JSON. If every feed fails or gives nothing, keep the last good feed and retry in a minute. Never cache or return an empty feed.
- `/api/health`: quick status from the cached feed (no waiting for refresh): `{ ok, generatedAt, stories, sources, failed, client }`, 200 or 503. `client` holds small unnamed error counts from `/api/report?k=<fixed key>` (for example article timeout, image fail). The page sends each kind once per visit with `keepalive`; never send story text or ids. Add a cron trigger (`triggers.crons`) that refreshes all feeds and, when there are problems (failed sources or fewer than 10 stories), posts one short message to `ALERT_WEBHOOK_URL` (optional Worker secret; JSON body has both `content` and `text`). Without the secret the cron still logs and fails visibly in the dashboard.
- PWA: `public/manifest.webmanifest` (name, short_name, start_url, standalone, white theme/background, 192/512 PNG icons plus a maskable 512 icon), icons generated as simple gradient PNGs, and `public/sw.js`:
  - cache only the shell (`/`, `/style.css`, `/app.js`, `/manifest.webmanifest`, icons); never cache `/api/`;
  - navigation = network first, fall back to the cached `/` when offline;
  - other same-origin files = answer from cache at once, update in the background;
  - bump the cache name (`dgf-shell-vN`) whenever shell files change.
  - Register `/sw.js` on `window.load`; ignore failures (the page works without it).

## Cloudflare Worker rule (this one bites hard)
- **Never store a Promise in a module-global variable.** A Worker ties a Promise to the request that made it. If that request ends early (the user reloads or closes the page), the Promise can never finish. Every later request in that Worker copy that awaits it fails with a 500 and the message "This promise was created by a request that has since ended..." — for all users on that copy until it is replaced.
- So: no shared "in-flight refresh" Promise and no shared "in-flight article" Promise. Each request does its own fetch. Store only plain data in globals (objects, strings, numbers, `Set`, byte buffers). Always read the real error body when you test a 500.

## Client rules (do not break these)
- Build the DOM with `textContent` and `createElement` only. Never put feed text in `innerHTML`.
- Expect bad or missing feed fields without breaking: title fallback "Untitled", source fallback "Source". Put a link in the Open button only if it starts with `http(s)`; otherwise show no link. Give the author line and teaser `overflow-wrap: anywhere` and `min-width: 0` so a long unbroken word wraps instead of spilling out. After all image fallbacks fail, hide the image (no broken icon).
- Build the article sheet only when a story is opened. Keep the filtered list cached until the feed, tab or hidden set changes. Count tab numbers in one pass. Update header height, chips and images only when the value changes.
- Full text on the phone:
  - `hasFullText(item)` = deal, or `full` and non-empty `content`. The feed arrives without `content`; `loadFullArticle` fetches it when the sheet opens (with a 12 s timeout) and shows "Loading the full article..." while it loads.
  - Save full text in localStorage per phone (`dgf.articles`, max 80 entries, max ~300k characters; trim oldest; skip tiny/summary-only text). Apply saved text to feed items on boot, on refresh and on restored cached feed.
  - On failure (offline or error): set `item.full = false` so the sheet shows the calm note, **never** a forever "Loading..." note, and retry on the next open.
  - Prefetch the next 1–2 news stories after a 500 ms settle (`/api/article` in the background, at most 2 at a time); skip deals, stories already having text, Save-Data, 2G (`effectiveType` ends with `2g`), hidden page, offline, and cancel the timer on every render (including switching to Coming soon). When text arrives, copy it to the live item, the Saved copy, the phone store, and refresh the open sheet if it is that story.
- Images: card photo and sheet hero use `/api/img?u=...&w=600`; on error try the direct URL, then `/api/img?u=` (full image), then hide. Preload the next three and the previous card image (same URL) with `decode()`; decode each once. Images: `referrerpolicy="no-referrer"`, `decoding="async"`, current photo `fetchpriority="high"`.
- Last feed cache: save the light feed (no `content`) in localStorage (`dgf.feedCache`) after each load. On boot, if it is under 12 hours old, show it at once (no spinner), then load fresh quietly in the background and keep the same story by id. If the fetch fails, keep showing the cached feed with no error box.
- Fetch feed with a 25 s timeout. First load fails fast (under about 8 s): retry quietly one time (about 0.8 s later) before you show any error. If it timed out, do not retry again; show a plain message ("The server did not answer in time"). A failed refresh keeps the current story and shows a short toast.
- An empty new feed must never wipe the stories already on screen: treat it as a failed refresh (silent for the 10-minute auto refresh, toast for a manual Refresh).
- When an article is not full, show: "The rest of this story is on `<source>`. Use the link below to read it." Never show an alarming error.
- When an article arrives, find the live item by **id** (the feed list may have new item objects after a refresh), copy content/image/full onto it and refresh the open sheet by id. Carry already loaded text across refreshes (copy `prev.content` when the new item has none).
- After a Refresh: stay on the same story if it is still there. An open article stays open and keeps its text and scroll position; update the footer counter "n / total" if the list length changed.
- Quick double taps: ignore taps on the article sheet for about 420 ms after it opens, and ignore Hide for about 450 ms after a hide. Ignore a click within 420 ms after a swipe. A fast second hide replaces the Undo target; only one Undo at a time.
- Phone Back button: push one history entry when an article opens (`{dgfSheet:true}`) and one when the ? panel opens (`{dgfInfo:true}`). `popstate` closes the open sheet or panel. A normal close calls `history.back()`. On page start, `replaceState(null)` if a leftover entry exists.
- While the article is open, swipes and arrow keys must not change the story. Scrolling the article with a finger must not close it. A tap on the text closes it (but not when text is selected, and not when pressing a link or button).
- Swipe exit animation: use about 110 ms (measured tap-to-next ~117 ms). Remember the tab id and story id when the swipe ends; if the tab or story changed during the exit animation, do not move the new list.
- A second finger during a drag cancels the drag. A slow short drag must not change the story.
- Save read/hidden/saved/muted ids and last-seen time in localStorage with your own prefix, e.g. `[prefix].read`, `[prefix].deleted`, `[prefix].saved`, `[prefix].mutedSources`, `[prefix].lastSeen`, `[prefix].feedCache`, `[prefix].articles`, `[prefix].fontScale`. Ignore broken saved JSON. Drop saved ids that left the feed. Hidden stories leave all tabs and counts and never come back.
- "N new": count items with `timestamp > lastSeen` on each load; tap clears the pill. `lastSeen` updates on load.
- Source toggles: muting a source hides its stories everywhere (tabs, counts, Coming soon) but keeps it in Saved. Saved copies stay even when muted or hidden.
- Text size: `--art` CSS variable on `:root` (default 1, range 0.8–1.5, step 0.1); all `.sheet p` font sizes use `calc(<base> * var(--art, 1))`.
- Toast with action: text + Undo button; only `.toast.has-action` gets `pointer-events: auto` so a hidden toast never blocks taps.

## Look
- White background, dark text (#1a1826), soft grey read state, accent gradient #7452e0 to #d94f93 with white text, light pills for tags.
- No blurred background image, no backdrop-filter, no CSS filters, no infinite animations (only a spinner while loading and a short swipe transition). Respect `prefers-reduced-motion`.
- Image uses `object-fit: contain` and auto size, centered, never cropped.
- Wide screens (min-width 600px and height 640px or more): image area above, text below, in one column (flex column) so they never overlap, with top padding for the Hide button. Add `margin-top: auto` on the body so a story without an image keeps its text at the bottom.
- Short wide screens (min-width 520px and max-height 639px): image left, text right, `justify-content: safe center` so tall text starts at the top and never goes under the Hide button. Add a compact block for height 380px or less.
- Portrait phones (max-width 599px and orientation portrait): use the same flex column layout for **all** portrait phones, top padding of header + 46px, image area `flex: 1 1 auto; min-height: 96px`, body `flex: 0 0 auto; margin-top: auto`. The text then can never sit on the image, even with a long title or 150% system text. For height 700 px or less, use compact text.
- Article sheet: inner text max-width about 780px, centered, so desktop and Steam Deck lines are easy to read. On phones it fills the screen. Top row (`sheet-bar`) may wrap: source/time, A−/A+ size buttons, then Share / Save / Close. At 412 px and 150% text every button must stay inside the screen and no sideways scroll may appear.
- Thin deck progress line under the tabs: width = (index + 1) / total, min 0.6%; hidden in Coming soon.

## Work style
- Test in browser emulation at 412 x 916 (DPR 2.7, touch on), 372 x 827, 360 x 640, 320 x 568, 915 x 412, 568 x 320 and 1280 x 800, at normal text and with root font-size 20px and 24px. Use real touch events for swipes.
- Feed text audit on the live `/api/news`: zero leftover tails (`Read more` at the end, `appeared first on`), zero shortcodes, zero HTML entities or tags, zero empty content; count kept items per source; list stories flagged as possible near-duplicates and judge each pair by eye.
- Article audit over every story that is not `full` (a small Node script, 3–4 requests at a time): status 200, time, text growth, `full` flag, paragraph count and average paragraph size, duplicated paragraphs, and junk words in the text (cookie, subscribe, advertise, navigate, shortcode, entity, HTML, captcha). Real article text may mention "comment" or "share" — read the match before you flag it. `full:true` must always mean real text (150+ chars); read a few short `full` items to confirm the text is complete, not a cut teaser. List every item that stays not `full` and give the reason (for example a `/videos/` page).
- Card audit in the browser: walk **all** cards with the arrow keys and check each one: title, source, teaser not empty and no `undefined`/`null`, no entity or junk tail in the text, photo loaded (or correctly hidden after all tries), photo whole (shown ratio matches natural ratio within ~5%), no sideways scroll, no duplicate titles. Check the story with the longest title at 412 x 916, 372 x 827, 360 x 640 and 320 x 568.
- Selection: drag to select text inside the article, then click the selected text — the article must stay open. Clear the selection and tap the text — it closes.
- Gesture timing needs in-page events: dispatch `TouchEvent`s inside `page.evaluate`. A second swipe that starts 40 ms after the first ends (inside the exit animation) is ignored; a click 150 ms after a swipe ends is ignored; a click 650 ms later opens. Measure swipe time from `touchend` to the story index change (expect about 120 ms, mostly the exit animation).
- Pull to refresh: a small pull (under 90 px) snaps back with no request; a pull of 160 px on the first story shows "Refreshing..." and sends exactly one `?refresh=1`; a pull during a running refresh sends no second request; a pull on an open article does nothing; a pull on story 2+ goes to the previous story.
- Search: typing 7 letters shows counts changing within 1–3 ms per keystroke; no-match shows a calm message; clear restores the list; search also works in Saved.
- Saved, Undo, Hide: Save from card and sheet stay in sync; Save twice keeps one copy; hiding a saved story removes it from Saved; Undo brings back the story at the same index, its read mark and its Saved copy, also from another tab and the Coming soon count returns; after 6.5 s the Undo button is gone and the toast lets taps through; double-clicking Hide removes only one story.
- Source toggles: muting a source drops its stories from tabs/counts and from Coming soon rows; unmuting restores them.
- Coming soon: release-date rows sorted soonest first; a date in a title without a release word (event, reveal, starts a beta) is skipped; row tap opens the story in All; keyboard arrows do nothing there.
- Text size: 90% → 14.4 px, 150% → 24 px on 16px base; no horizontal overflow at 150%; stored value survives reload; clamped at 80% and 150%.
- Images: card and hero use `/api/img?u=...&w=600`; check `naturalWidth` (about 600 or the source size if smaller). Block `&w=` and the direct image in the browser → the full image via `/api/img?u=` loads. Invalid `w` (`abc`, `99999`, `50`) returns the full image; a non-feed URL or missing `u` returns 404.
- Phone article cache and prefetch: opening a story stores its text (`dgf.articles`); reload + offline → the same story still opens with full text and zero requests; an uncached story offline shows the calm note (not a forever loader) and loads when back online and opened again; prefetched next 1–2 stories open with no loading note; a saved story receives prefetched text without opening; prefetch makes 0 requests with Save-Data or 2G; switching to Coming soon within the 500 ms wait makes 0 prefetch requests; with 100 fake cache entries, saving 2 real ones trims the store to 80 entries.
- Offline/PWA: after one online visit, the service worker controls the page and caches the shell; offline reload shows the cached feed with no error box; Refresh offline shows "Refresh failed. Try again in a moment." and stops the spinner; a card image that cannot load is hidden (no broken icon); after going back online Refresh works. Check manifest 200 (name, icons) and icons 200 `image/png`.
- Stress: 8 quick open/close of articles, 25 fast arrow moves, 8 tab clicks, 6 Save taps, double Hide → no page errors, DOM node count flat (within ~20), JS heap flat (about 4 MB), index valid, localStorage size in order of ~100 KB.
- Wide screen 1280 x 800: image and text never overlap, no sideways scroll, sheet top row one line, all buttons fit, image is requested at w=600.
- Refresh order: feed adds two new items on top → the current story stays, the counter goes e.g. 3 / 5 → 5 / 7; feed removes the current story → next story in the same slot, no crash.
- Story without an image whose article returns an image: the sheet shows the hero image and text, no calm note; after closing, the card photo appears whole.
- Very big article (600 paragraphs, ~145k characters): opens without freezing, scrolls to the bottom, the Open button is in view at the end, Esc closes, the card gets the grey read state.
- Broken storage: huge read/hidden lists (5000/3000) still load; when `localStorage` throws (private mode), the page still loads, opens/closes articles and hides stories with no errors; duplicate ids → Hide removes all copies.
- Feed-data checks with a fake `/api/news`: HTML/script text shows as plain text and never runs; missing title/source/link/tags/image show fallbacks and no `javascript:` link; very long unbroken words wrap; a story without an image keeps its text at the bottom; empty feed shows the empty message; hiding the only story shows the empty message.
- Behavior extras: rotate to landscape with an article open and back; `prefers-reduced-motion`; shorten the 10-minute timer in a test to ~4 s and check the auto refresh keeps the story, the open article and its scroll position; scroll the tab strip with a finger on a narrow phone.
- Worker extra checks: abort several `refresh=1` requests in the middle, then confirm normal requests still return 200; if every feed fails, the last good feed stays; `article` with `full:true` always has real text (150+ chars); HEAD works; 3 parallel `refresh=1` all return 200; no id / 4000-char id / `%00` id return 404 quickly; a deal id returns `full:true` fast; body of every 500 is read and shown; static files with `?v=123` return 200; a missing asset returns 404 with an empty body; POST `/api/news` and `/api/article` return 405 JSON; the second call for the same article comes from cache (about 20 ms); 6 parallel `/api/article` requests all return 200; keep a repeatable Worker test script (~25 checks, including `/api/health` and the cron alert with a fake webhook URL) and run it after every deploy; also run it against the live URL.
- Measure: cold and warm start to first story, swipe time, search per keystroke, tab switch, DOM nodes and JS heap after many real swipes, request sizes (`/api/news` ~75 KB compressed already light), image size before/after resize, and that 25 swipes cause only image requests (no `/api/` calls).
- Do not claim it is faster or works on a phone unless you measured or saw it.
- Check every provider for the "full article" issue: list items that are not `full` after `/api/article` and find the cause. Video pages (`/videos/...`) only have a short description and no article; that is correct, not a bug. If most articles of one provider stay short and cannot be read through the fallbacks, remove that provider. Known limits to state honestly: some feeds have items without an image (text only); video pages show the teaser and the calm note; the resize service `wsrv.nl` is a third-party helper (when it fails, the full image is used).
- Keep changes small and safe. Speed work must never cost reliability.

---

## Change the subject (make a news feed for other stuff)

1. **Name and keys**: pick a short prefix (for example `anf` for anime, `tnf` for tech). Use it in every localStorage key and in the sheet history state (`{anfSheet:true}`). Change the title, `manifest.webmanifest` name/short_name, icon colors in the icon script, and the info text.
2. **Feeds list**: put your feeds in `FEEDS` (Worker) and `feeds.js` (Node): name, URL, kind (`news` or `deal`), topic (used for tabs). Keep 5–15 working feeds.
3. **Tabs and tags**: list your tabs and their tag names. Write keyword rules for tags on titles. Update `itemsForTab`, the tags list, and the sorted tag order.
4. **Filters**: replace the hide rules (sports/racing, Switch 2 exclusives, etc.) with yours; keep the "kept exceptions" rule if needed. Keep the hidden-count lines in the ? panel.
5. **Coming soon**: adapt the release words and date parser to your subject (e.g. "season 2", "in cinemas", "launch", "release") or drop the tab if it does not fit.
6. **Deals**: adapt the shop list and price/discount parsing to your offers; remove the deal box if you have none.
7. **Worker**: new `name` in `wrangler.jsonc`, same routes; test with the Worker test script; push to a new GitHub repo and connect it to a new Cloudflare Worker.
8. **Test**: real feeds on the live site; article audit; browser checks above; then tell the user what was only tested in emulation.

## Example fill-ins

- Game news: sources Gematsu, RPGamer, RPG Site, RPGFan, Niche Gamer, Pokemon Blog, IGN, GameSpot, Eurogamer, Steam/GOG deals; filters: hide Switch 2 exclusives (keep Pokemon Winds and Waves) and sports/racing; tabs: All, Anime & JRPG, Pokemon, Trending, Releases & Trailers, Deals; prefix `dgf`.
- Anime news: sources Anime News Network, Crunchyroll News, Otaku USA, MyAnimeList News; filters: hide live-action-only casting news; tabs: All, New Series, Movies, Manga, Trailers; prefix `anf`.
- Tech news: sources The Verge, Ars Technica, Engadget, 9to5Mac, Android Authority; filters: hide crypto and deals roundups; tabs: All, Phones, PC, AI, Deals; prefix `tnf`.
- Football news: sources BBC Sport, ESPN, The Athletic, Goal; filters: hide transfer rumors from low-tier sources; tabs: All, Transfers, Premier League, Europe, Fixtures; prefix `ffd`.
