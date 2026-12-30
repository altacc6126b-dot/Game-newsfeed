# Prompt: build a phone-first news feed like Daily Game Feed

Copy the text below into a new chat or code section. Replace every `[bracket]` with your own topic and sources.

---

Build a phone-first daily news feed for **[CATEGORY, e.g. anime news / movie news / tech news / football news]**.

## What it is
- A full-screen story deck (TikTok-style) on a white background (light mode only).
- Each story is one full-screen card: whole image (never cropped or zoomed), title, source, time, short teaser, tags, "Tap to read", and a Hide button.
- Tap the card: the full article opens in a sheet that slides up. Tap the text (or the Close button, or the phone Back button) to close it. A story turns grey with a "Read" tag after you open it.
- Swipe: finger up = next, finger down = previous, finger left = previous, finger right = next. Swipe up or down must work with a light flick. Mouse and pen drag also work. Arrow keys work on a keyboard; Esc closes an open article.
- Tabs across the top with counts: All, [TAB 1], [TAB 2], [TAB 3], [TAB 4]. Press Refresh to get new stories. Press ? for how-to-use, hidden-story counts, and source health.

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

## Architecture (keep it small and same-origin)
- Small Node.js server with no npm dependencies + static `public/` (`index.html`, `style.css`, `app.js`). Font: system font stack. No frameworks, no external scripts. Node server: `GET` only on `/api/*` (other methods get 405), path-traversal check on static files.
- Routes: `GET /api/news`, `GET /api/article?id=<hash>`, `GET /api/img?u=<encoded url>`.
- `/api/news` returns items at once (max ~120, max 14 per feed). Enrich articles in the background (Node) or only when a story is opened (Worker).
- `/api/article` looks up the id in the feed only (never fetch a URL from the user). Try direct page fetch, read JSON-LD `articleBody`, then the article/entry-content container, then all `<p>` tags. If that fails, try readers in this order: (1) the page through Google's translate proxy: `https://<host with . -> - and - -> -->.translate.goog/<path>?_x_tr_sl=auto&_x_tr_tl=en&_x_tr_hl=en` and run the normal HTML article extractor on it (it answers for sites that block Worker IPs with a Cloudflare check, e.g. Gematsu; use `auto` to `en`, not `en` to `en`); (2) `https://r.jina.ai/<link>`; (3) `https://urltomarkdown.herokuapp.com/?url=<encoded link>` (this one rate-limits after about 5 requests per IP, so keep it last). Some readers reject Worker IPs. Make the markdown parser stop at sidebar headings (`Upcoming Events`, `What's Popular`, `Game Info`, `Recent Comments`) and skip event-date lines. If all readers fail, show the teaser and a calm note. A reader that returns real text (150+ chars) marks the story `full`, even when short. The HTML tag stripper must accept `>` inside quoted attributes (`title="Games > X"`), or link junk leaks into the text.
- Never mark a short text as `full`. Only mark `full` when the content is real (about 500+ characters) or a reader returned real text (about 150+ characters), or the text came from the page's own article container or JSON-LD `articleBody` (150+ characters; short posts like Pokemon Blog's one-paragraph news are then complete). A reader gives the whole page text, so a short trailer post is complete. If nothing usable comes back, keep the teaser and the note.
- `/api/img` only proxies URLs present in the current feed (allow-list), tries the origin with a Referer, then `https://i0.wp.com/<host><path>`; needs a browser User-Agent; rejects non-http(s), non-image and > 8 MB. Cap the image cache by total bytes (about 32 MB Worker, 64 MB Node), not only by count.
- Cache `/api/news` for 10 minutes in memory (plus Cache API in a Worker); send `Cache-Control: no-store` on JSON; keep `Cache-Control: no-cache` / `max-age=0, must-revalidate` on static files so deploys show up. If every feed fails or gives nothing, keep the last good feed and retry in a minute. Never cache or return an empty feed.
- If you deploy on Cloudflare Workers, port the server to one ESM `worker.js` (same routes, static files through `env.ASSETS`), use `deploy.json` with `type: "esm"`, and test the deployed preview.

## Cloudflare Worker rule (this one bites hard)
- **Never store a Promise in a module-global variable.** A Worker ties a Promise to the request that made it. If that request ends early (the user reloads or closes the page), the Promise can never finish. Every later request in that Worker copy that awaits it fails with a 500 and the message "This promise was created by a request that has since ended..." — for all users on that copy until it is replaced.
- So: no shared "in-flight refresh" Promise and no shared "in-flight article" Promise. Each request does its own fetch. Store only plain data in globals (objects, strings, numbers, `Set`, byte buffers). Always read the real error body when you test a 500.

## Client rules (do not break these)
- Build the DOM with `textContent` and `createElement` only. Never put feed text in `innerHTML`.
- Expect bad or missing feed fields without breaking: title fallback "Untitled", source fallback "Source". Put a link in the Open button only if it starts with `http(s)`; otherwise show no link. Give the author line and teaser `overflow-wrap: anywhere` and `min-width: 0` so a long unbroken word wraps instead of spilling out. After both the direct image and `/api/img` fail, hide the image (no broken icon).
- Build the article sheet only when a story is opened. Keep the filtered list cached until the feed, tab or hidden set changes.
- Count tab numbers in one pass. Update header height, chips and images only when the value changes.
- Preload the next and previous story images with `decode()`; decode each image once. If a direct image fails, try `/api/img?u=` once.
- Fetch feed with a 25 s timeout, article with a 12 s timeout. Nothing may load forever.
- First load fails fast (under about 8 s): retry quietly one time (about 0.8 s later) before you show any error. If it timed out at 25 s, do not retry again; show a plain message ("The server did not answer in time") — never the raw error name. A failed refresh keeps the current story and shows a short toast.
- An empty new feed must never wipe the stories already on screen: treat it as a failed refresh (silent for the 10-minute auto refresh, toast for a manual Refresh).
- When an article is not full, show: "The rest of this story is on `<source>`. Use the link below to read it." Never show an alarming error. Retry on the next open.
- When an article arrives, find the live item by **id** (the feed list may have new item objects after a refresh), copy content/image/full onto it, and refresh the open sheet by id. Otherwise the sheet can stay on "Loading the full article..." forever.
- After a Refresh: stay on the same story if it is still there. An open article stays open and keeps its text and scroll position; if the story list length changed, update the footer counter "n / total" of the open story.
- Quick double taps: ignore taps on the article sheet for about 420 ms after it opens (else a double tap opens and closes at once), and ignore Hide for about 450 ms after a hide (else a double tap hides two stories).
- Phone Back button: push one history entry when an article opens (`{dgfSheet:true}`) and one when the ? panel opens (`{dgfInfo:true}`). `popstate` closes the open sheet or panel. A normal close calls `history.back()`. On page start, `replaceState(null)` if a leftover entry exists, so Back works after a reload.
- While the article is open, swipes and arrow keys must not change the story. Scrolling the article with a finger must not close it. A tap on the text closes it (but not when text is selected, and not when pressing a link or button).
- Swipe exit animation: remember the tab id and story id when the swipe ends. If the tab or story changed during the short exit animation, do not move the new list.
- A second finger during a drag cancels the drag. A slow short drag must not change the story.
- Save read/hidden ids in localStorage with your own prefix, e.g. `[prefix].read` and `[prefix].deleted`. Ignore broken saved JSON. Drop saved ids that left the feed. Hidden stories leave all tabs and counts and never come back.

## Look
- White background, dark text (#1a1826), soft grey read state, accent gradient #7452e0 to #d94f93 with white text, light pills for tags.
- No blurred background image, no backdrop-filter, no CSS filters, no infinite animations (only a spinner while loading and a short swipe transition). Respect `prefers-reduced-motion`.
- Image uses `object-fit: contain` and auto size, centered, never cropped.
- Wide screens (min-width 600px and height 640px or more): image area above, text below, in one column (flex column) so they never overlap, with top padding for the Hide button. Add `margin-top: auto` on the body so a story without an image keeps its text at the bottom.
- Short wide screens (min-width 520px and max-height 639px): image left, text right, `justify-content: safe center` so tall text starts at the top and never goes under the Hide button. Add a compact block for height 380px or less (hide the teaser, smaller title and buttons).
- Portrait phones (max-width 599px and orientation portrait): use the same flex column layout for **all** portrait phones, top padding of header + 46px, image area `flex: 1 1 auto; min-height: 96px`, body `flex: 0 0 auto; margin-top: auto`. The text then can never sit on the image, even with a long title or 150% system text. For height 700 px or less, use compact text (smaller title, 2-line teaser, smaller gaps).
- Article sheet: inner text max-width about 780px, centered, so desktop and Steam Deck lines are easy to read. On phones it fills the screen.

## Work style
- Test in browser emulation at 412 x 916 (DPR 2.7, touch on), 372 x 827, 360 x 640, 320 x 568, 915 x 412, 568 x 320 and 1280 x 800, at normal text and with root font-size 20px and 24px. Use real touch events for swipes.
- Feed text audit on the live `/api/news`: zero leftover tails (`Read more` at the end, `appeared first on`), zero shortcodes, zero HTML entities or tags, zero empty content; count kept items per source; list stories flagged as possible near-duplicates and judge each pair by eye.
- Article audit over every story that is not `full` (a small Node script, 3–4 requests at a time): status 200, time, text growth, `full` flag, paragraph count and average paragraph size, duplicated paragraphs, and junk words in the text (cookie, subscribe, advertise, navigate, shortcode, entity, HTML, captcha). Real article text may mention "comment" or "share" — read the match before you flag it. `full:true` must always mean real text (150+ chars); read a few short `full` items to confirm the text is complete, not a cut teaser. List every item that stays not `full` and give the reason (for example a `/videos/` page).
- Card audit in the browser: walk **all** cards with the arrow keys and check each one: title, source, teaser not empty and no `undefined`/`null`, no entity or junk tail in the text, photo loaded (or correctly hidden after both tries), photo whole (shown ratio matches natural ratio within ~5%), photo at least about 70 px, no sideways scroll, no duplicate titles. Check the story with the longest title at 412 x 916, 372 x 827, 360 x 640 and 320 x 568.
- Article opening time: from tap to ready text, expect roughly 0.25–0.6 s for sites that allow direct fetch and under ~1 s for a blocked site's calm note.
- Selection: drag to select text inside the article, then click the selected text — the article must stay open. Clear the selection and tap the text — it closes.
- Gesture timing needs in-page events: CDP round trips add 50–150 ms and make fast swipes look slower than they are. Dispatch `TouchEvent`s inside `page.evaluate` to test: a second swipe that starts 40 ms after the first ends (inside the 150 ms exit animation) is ignored (one step only); a click 150 ms after a swipe ends is ignored; a click 650 ms later opens.
- Refresh order: feed adds two new items on top → the current story stays, the counter goes e.g. 3 / 5 → 5 / 7, the title updates; feed removes the current story → the deck shows the next story at the same slot, the counter and tabs update, no crash.
- Story without an image whose article returns an image: the sheet shows the hero image and text, no calm note; after closing, the card photo appears whole.
- Very big article (600 paragraphs, ~145k characters): opens without freezing, scrolls to the bottom, the Read more button is in view at the end, Esc closes, and the card gets the grey read state (`story read`).
- Saved state: 5000 read ids + 3000 hidden ids still load in about 2 s; when `localStorage.getItem/setItem/removeItem` throw (private mode), the page still loads, opens/closes articles and hides stories with no errors; duplicate ids in the feed → Hide removes all copies.
- Before you call it done, check: no page errors; no failed requests; no text over the image, no clipped text, no sideways scroll at any screen size or text size; open/close by tap, Close button, Esc and phone Back (also after a reload, and for the ? panel); quick double tap does not close the article; quick double tap on Hide removes only one story; read turns grey and survives reload; all four swipes plus a fast flick; slow short drag does nothing; second finger cancels; first/last story toast; hide removes the story and survives reload; tab counts equal the stories shown; refresh keeps the current story and an open article, with the footer counter in step; failed feed on first load (quiet retry, only for fast failures), hanging feed (plain message at about 25 s), empty feed on refresh (toast, stories kept) and failed refresh; failed article and 12 s timeout leave a calm note and retry; long article scrolls without closing and the whole image shows; broken localStorage does not break the page; Node server and Worker routes return the right codes (404 bad id/route/img, 405 POST).
- Feed-data checks with a fake `/api/news` response: HTML/script text shows as plain text and never runs; missing title/source/link/tags/image show fallbacks and no `javascript:` link; very long unbroken words wrap on the card and in the sheet; a story with no image keeps its text at the bottom; tall and wide images show whole; an empty feed shows the empty message; hiding the only story shows the empty message.
- Behavior extras: offline (open story shows the calm note, Refresh shows the toast, online works again); rotate to landscape with an article open and back; `prefers-reduced-motion`; shorten the 10-minute timer in a test to about 4 s and check the auto refresh keeps the story, the open article and its scroll position; scroll the tab strip with a finger on a narrow phone.
- Worker extra checks: abort several `refresh=1` requests in the middle, then confirm normal requests still return 200; if every feed fails, the last good feed stays; `article` with `full:true` always has real text (150+ chars); HEAD works; 3 parallel `refresh=1` all return 200; no id / 4000-char id / `%00` id return 404 quickly; a deal id returns `full:true` fast; body of every 500 is read and shown; static files with `?v=123` return 200; a missing asset returns 404 with an empty body; POST `/api/news` and `/api/article` return 405 JSON; the second call for the same article comes from cache (about 20 ms); keep a repeatable Worker test script (about 20 checks) and run it after every deploy.
- Measure request times (cold and warm), compressed transfer sizes, and DOM node count and JS heap after many real swipes.
- Do not claim it is faster or works on a phone unless you measured or saw it.
- Check every provider for the "full article" issue: list items that are not `full` after `/api/article` and find the cause. Video pages (`/videos/...`, for example on GameSpot) only have a short description and no article; that is correct, not a bug. If most articles of one provider stay short and cannot be read through the fallbacks, remove that provider. Known limits to state honestly: some feeds have items without an image (show the text only, no empty box); video pages show the teaser and the calm note.
- Keep changes small and safe. Speed work must never cost reliability.

---

## Example fill-ins

- Game news: sources Gematsu, RPGamer, RPG Site, RPGFan, Niche Gamer, Pokemon Blog, IGN, GameSpot, Eurogamer, Steam/GOG deals; filters: hide Switch 2 exclusives (keep Pokemon Winds and Waves) and sports/racing; tabs: All, Anime & JRPG, Pokemon, Trending, Releases & Trailers, Deals; prefix `dgf`.
- Anime news: sources Anime News Network, Crunchyroll News, Otaku USA, MyAnimeList News; filters: hide live-action-only casting news; tabs: All, New Series, Movies, Manga, Trailers; prefix `anf`.
- Tech news: sources The Verge, Ars Technica, Engadget, 9to5Mac, Android Authority; filters: hide crypto and deals roundups; tabs: All, Phones, PC, AI, Deals; prefix `tnf`.
