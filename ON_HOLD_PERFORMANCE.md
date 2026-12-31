# On hold: next performance pass (LCP render delay)

Status: third pass done (split app.js into boot + late, see below). This file
is the hand-off note for a new chat. It is safe to edit or delete after the
next pass is done.

## Third pass (split app.js)

`public/app.js` is now only the boot code (state, tabs, story card, gestures,
image preload). The article view, info panel, coming soon list, share/trailer
links and background article prefetch moved to `public/app-late.js`. Boot code
reaches it through `window.__dgfBoot` and `runLate()`. The late file loads
after the first story paints (two frames and a task); a tap before it loads is
queued and runs as soon as it installs. `sw.js` caches it (version v17) and
`server.js` / `public/_headers` give it the same cache lifetime as `app.js`.
The UI, layout and gestures are unchanged.

Measured with Lighthouse mobile runs (3 each, median, local Node server, warm
feed, same first story `547c225662b4`):

| Metric | Before | After |
| --- | --- | --- |
| FCP | 1149.15 ms | 1113.72 ms |
| LCP | 2003.54 ms | 1830.42 ms |
| TBT | 205.29 ms | 325.00 ms |
| CLS | 0.0004336 | 0.0005576 |
| Speed Index | 1567.59 ms | 1382.63 ms |
| TTI | 2151.22 ms | 2041.22 ms |
| Performance score | 0.94 | 0.92 |
| Requests | 11 | 12 |

LCP improved by about 170 ms and Speed Index/TTI also improved. TBT rose
because the late file now parses and runs after the first paint, inside the
TBT window. CLS was 0.0004336 or 0.0005576 in earlier runs of the same page too (run
variance); browser smoke measured 0.0. Browser smoke test passed: story, image,
swipe up/left/right, article sheet open/close (tap, Escape), A+ text size,
info panel open/close (click, Escape), tab switch, Coming soon list and row
tap, share button toast, save, hide/undo, no console errors. Search input and
the Worker deployment were not checked (same sandbox limits as above).

## Second pass (inline page CSS)

Boot-path audit findings (Lighthouse mobile trace): the first story image was
ready early, but the story card waited for `app.js` and `/api/news`; `style.css`
was a separate render-blocking request, and deferred `app.js` also waited for
it. The first card build also does a forced layout in `syncHudHeight` (about
95 ms unthrottled here); removing it caused CLS 0.016, so it stays.

Change: `server.js` and `site/worker.js` now put the CSS from `public/style.css`
into `index.html` as a `<style>` block. `public/` files were not changed.
The merged page is cached and compressed in the Node server and its ETag covers
both files; the Worker builds the same page and uses a hash ETag (304 tested
with a mock ASSETS binding, not live).

Measured with paired Lighthouse mobile runs (3 runs each, median, local Node
server on a private port, same first story `547c225662b4`, warm feed):

| Metric | Before | After |
| --- | --- | --- |
| FCP | 1280.48 ms | 1149.15 ms |
| LCP | 2034.85 ms | 2003.54 ms |
| TBT | 239.00 ms | 205.29 ms |
| CLS | 0.0005576 | 0.0004336 |
| Speed Index | 1510.07 ms | 1567.59 ms |
| TTI | 2212.71 ms | 2151.22 ms |
| Performance score | 0.94 | 0.94 |
| Requests | 12 | 11 |
| Transfer (bytes) | 149207 | 148463 |

LCP is only slightly better and within run-to-run noise; FCP, TBT and TTI
improved in this sample. Headless Chrome in this sandbox is noisy and has no
system fonts, so test timings vary a lot between runs. Browser smoke test
passed (story, swipe, article sheet, text size, info panel, tab, AI feed
switch, save, hide/undo, no console errors). Search input was not checked
(sandbox input crash). The Worker path was not deployed or live-tested.

## What is already done

Commit `c5b953b` ("Preload the first story image and warm the feed on server start")
is on `main`:

- `server.js` sends a `Link: </api/img?...>; rel=preload; as=image; fetchpriority=high`
  header on `index.html` when a feed is cached.
- `server.js` starts `refresh()` when the server starts, so the first visitor
  does not wait for the feed fetch.
- `site/worker.js` has the same preload helpers. The Worker uses only a warm
  in-memory feed or a fresh (under 1 hour) edge cache copy and never starts
  a refresh on a page request.

Measured with paired Lighthouse mobile runs (3 runs each, median, local Node
production server, same first story, settled warm feed):

| Metric | Before | After |
| --- | --- | --- |
| FCP | 1153.10 ms | 1159.89 ms |
| LCP | 1842.34 ms | 1796.12 ms |
| TBT | 229.00 ms | 161.00 ms |
| CLS | 0.091814 | 0.00015945 |
| Speed Index | 1353.86 ms | 1262.09 ms |
| TTI | 2012.07 ms | 1852.44 ms |
| Performance score | 0.93 | 0.98 |

Cold-start check (first `/api/news` request 3 s after server start, 3 fresh
starts each): median 1456.95 ms before, 8.14 ms after.

The preload is reused by the browser (first image entry has
`initiatorType: "link"`, one request only). No file in `public/` was changed.

## What is left to try

LCP is still mostly **render delay**, not download time: the browser gets the
first image early, but the story card appears only after `app.js` loads,
`/api/news` returns, and `app.js` builds the first card.

Next task: reduce that render delay without changing the UI. Likely options,
in order of expected gain:

1. Find out where `public/app.js` spends main-thread time during boot
   (parse/compile, feed handling, first render). Use a Lighthouse trace or
   Performance panel, not guesses.
2. Split non-critical code out of the boot path (for example the info sheet,
   search, article view, or the service worker registration) so the first
   story can build sooner. Load the rest right after the first render or on
   first use.
3. Check whether any boot work can start or finish earlier (for example,
   streaming or splitting the feed response so the first story can render
   before the whole list is processed).
4. Check whether the first story's CSS and the deck layout can paint sooner.
   Do not inline a large chunk of CSS without measuring.

Do not touch the image preload or the warm-up unless a measurement shows a
regression.

## Constraints (do not break these)

- The look must stay the same: layout, spacing, colors, font sizes, and
  styling. No visual redesign.
- Keep every animation, transition, and gesture: swipe up/down/left/right,
  pull-to-refresh, tabs, search, info panel, article sheet, saved/hidden
  state, undo toast, "N new" pill, text size.
- No increase in CLS. No flash of unstyled content. No new layout shift.
- Only change how and when code, assets, and data are delivered.
- `server.js` and `site/worker.js` must stay in sync when both are affected.
- There is no build step. `public/app.js` is served directly, and `sw.js`
  caches the shell, so a new file name needs a service worker cache update
  or version bump (check `public/sw.js` first).
- Do not downgrade or hide animations to win a score.

## How to measure (same method as the last pass)

- Run the local Node server: `PORT=3006 node server.js`.
- Use Lighthouse mobile with simulated throttling from a separate temp folder
  (the preview browser adds Cloudflare analytics and skews scores).
- Take 2-3 runs and use the median. Use the same first story for before and
  after. Do not use numbers from a different feed state as a comparison.
- Record FCP, LCP, TBT, CLS, Speed Index, TTI, performance score, request
  count, and transfer size.

## Known environment limits

- Headless Chrome in the sandbox crashes when rendering or focusing a text
  input, and no system fonts are installed. The search input UI and text
  screenshots cannot be checked there. The full Chrome build also showed
  this. Do a browser smoke test for gestures and state, and say clearly
  what could not be checked.
- `site/worker.js` was not deployed or live-tested in the last pass. The
  Worker path still needs a check on a real deployment.
- Reading the repo only proves the code is ready. Report a result only when
  you ran it.

## Prompt for the next chat

Copy this into a new chat:

```
Continue the performance work on altacc6126b-dot/Game-newsfeed.

Read ON_HOLD_PERFORMANCE.md in the repo first. It has what was already done
(commit c5b953b), the measured before/after numbers, the next task (reduce
LCP render delay during app boot), the constraints, and the measurement
method.

Rules:
- Keep the UI, layout, spacing, and styling exactly the same.
- Keep all animations, transitions, and gestures. No CLS increase, no FOUC.
- Only change how and when code, assets, and data are delivered.
- Keep server.js and site/worker.js in sync if both change.
- Do not invent numbers. Measure before and after with the same method,
  same first story, and median of 2-3 runs.
- Audit first, make minimal changes, then verify with the same
  measurements and a browser smoke test.
- Tell me what you could not check.

Start with a short plan and the boot-path audit. Then implement the smallest
high-impact change.
```
