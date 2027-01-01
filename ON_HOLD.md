# On hold: AI feed audit and reliability

Status: parked on 2026-12-31 because of token limits. No work is in progress.
This is the hand-off note for a new chat. Edit or delete it after the next pass.

- Repo: https://github.com/altacc6126b-dot/Game-newsfeed
- Branch: `main`, last commit `a2d89a9`
- Live site: https://game-newsfeed.jisoobabi.workers.dev
- Audit rules: `NEWSFEED_PROMPT.md` and `AI_FEED_PROMPT.md` in the repo root
  (`AI_FEED_PROMPT.md` is not committed; it came from the user)

## Goal

Run the full `NEWSFEED_PROMPT.md` audit on the AI feed: cards, articles,
saved/undo, source toggles, offline/PWA, text size, and long titles at all
screen sizes. Fix failures. Remove duplicate articles (same story, or the same
game deal in several posts). Make sure AI articles open with full text. Find
more AI articles. Do not break the Gaming feed. Push to `main`.

## Already done (commits on `main`)

`dc38ae1` added the swipeable AI feed with its own sources, tabs, and state
(this is the base for this pass). `422a401` made Node and Worker retry
partial feeds after two minutes (later changed to stale-while-revalidate: a
partial feed is served stale for up to 1 hour while a background refresh retries).

In this audit pass:

- `8feb290` (Drop duplicate deals, clean AI articles, add AI sources and fit
  long titles)
  - Deal duplicates: one normalized product key (`dealTitleKey`), canonical
    store links (`storeDealLink`), tracking parameters removed (`snr`, `cmpid`,
    `campaign`). Free deals in the same store within 75 minutes count as one.
    Epic mobile deals stay separate from Epic main deals.
  - News near-duplicates: stricter title similarity, digits kept as tokens, and
    `seriesNumbers` stops merging Part 2 with Part 3 and Version 2.0 with
    other versions.
  - Article cleaning: looped HTML strip and decode, bot-check page reject
    (`BOT_CHECK_RE`), promo/paywall tail cut (`PROMO_TAIL_RE`,
    `trimPromoText`), more named entities, and summary fill from article text
    when the summary is missing.
  - AI sources: removed Product Hunt (9 of 10 items short, bot checks) and
    TLDR AI (titles only, no teaser). Added The Verge AI and MarkTechPost.
    Tried and removed Unite.AI, SiliconANGLE AI, InfoQ AI/ML, and The New Stack
    AI: 26 AI sources caused a Cloudflare Worker "Worker exceeded resource
    limits" error (503 HTML) on a forced refresh.
  - Client: Undo after a feed switch now finds the last hidden story in any
    feed. First switch to AI restores the phone's cached AI feed at once, then
    refreshes it quietly.
  - CSS long-title rules: clamped title sizes and line limits by screen shape,
    horizontal action row and body offset for short landscape, compact buttons.
  - Service worker cache moved to `dgf-shell-v16`.
- `a5aa7a2` (Never send a stale partial feed; retry at once): Node server and
  Worker skip the stale branch when a feed is partial. The Worker edge accepts
  a partial copy only if it is less than 2 minutes old. (Superseded: partial
  feeds are now served stale for up to 1 hour while a background refresh retries.)
- `40e195f` (Update AI stress test for 26 sources): test count update for the
  26-source trial. `a2d89a9` put the count back to 22.
- `a2d89a9` (Keep the AI feed at 22 sources and warm fewer pictures for Worker
  limits): final AI source list = 22 sources (21 news feeds, 1 deal feed),
  `WARM_MAX` reduced from 8 to 6 in both `server.js` and `site/worker.js`,
  README and QA counts updated.

`feeds.js` and `site/worker.js` hold the same 22 AI sources. The Gaming list
stays at 18 sources.

## Measured results (all run on 2026-12-31)

All numbers below were run in this pass. They are observations, not promises.

- Local `node qa/worker-test.mjs`: PASS, 22 AI sources, Gaming 120 / AI 83
  stories. Earlier live `qa/ai-stress.mjs`: PASS.
- Live feed after the cut to 22 sources (from `/api/health` and
  `/api/news`): `ok=true`, Gaming 120 stories, AI 83 stories, 0 failed AI
  sources. AI tab counts: All 83, Cheap & Strong 43, Pricing & Deals 29,
  Coding Agents 19, Apps & Beginner 13. Light AI feed JSON about 56 KB
  (56,241 bytes on a forced refresh). AI tags: cheap 43, pricing 29,
  agents 19, apps 13. Gaming had 36 deal stories. Hidden non-AI stories: 91.
- Live stress and load: three parallel `refresh=1` requests all returned 200
  (about 56 KB each). An earlier 20-way parallel news check passed.
- Latest live check at 17:58 UTC, just before writing this note: the first
  `/api/health` call returned `ok=false`, AI 41 stories, and 11 AI sources
  failed. The next two calls returned `ok=true`, AI 83 stories, Gaming 120,
  with `generatedAt` 17:44:08 UTC. The partial AI run is still intermittent.
  This was a plain `curl` against `/api/health`.
- Live article audit, run while the feed had 114 AI stories and 26 sources:
  114/114 article links returned HTTP 200, 112/114 had 150 characters or more.
  The 2 short items were Slickdeals deal blurbs. This audit was not repeated
  after the cut to 22 sources (83 stories).
- Long-title matrix, local Node preview, Playwright, 7 viewport sizes times
  root text 16/20/24 px: portrait 412, 372, 360, 320 wide all passed (no
  clipped title, no action overlap, no overflow). Landscape 915x412 and
  568x320 had no overlap and no overflow. At 568x320 with 24 px root text the
  title bottom still clips a little.
- Local preview browser checks (Playwright, 412x916 and other sizes): walked
  all AI cards; save and save twice; hide and undo, including undo after a
  feed switch; source mute and unmute (counts drop and return, Saved copy
  stays, separate mute lists per feed); offline reload shows the cached feed
  and app shell; offline Refresh shows "Refresh failed. Try again in a moment."
  and stops the spinner; failed image is hidden; cached article opens offline
  with 0 article requests; prefetch loads next stories; text size 150% = 24 px
  and 90% = 14.4 px at 412x916 and persists after reload.
- Live site page check: Gaming showed 1 of 120 stories, AI tab counts as
  above, title clamp 4 lines, an article opened with text, `/sw.js` served
  `dgf-shell-v16`, `/style.css` had the clamp rules.

## Next steps (in order of likely impact)

1. Fix the intermittent live partial AI run and source failures. It was still
   visible at 17:58 UTC: 11 AI sources failed and the AI feed had 41 stories.
   Reproduce with `/api/health` after idle, then fix the cause. Likely cause is
   the Worker running out of subrequests (limit 50) on a cold or forced load.
   Options: do less work per source (fewer warmed pictures), retry only the
   failed sources inside the Worker, or warm the feed on the existing daily
   cron. Keep the partial-feed rule: fresh for 2 minutes, then served stale
   for up to 1 hour while a background refresh retries (edge partial kept for
   the same hour). Keep 22 AI sources unless work per source goes down.
2. Test on a real phone. Find and fix the remaining short-landscape title clip
   at 568x320 with 150% text. Check touch targets, safe areas, and the on-hold
   look on a real device.
3. Add more AI articles safely (the user asked for more). First lower the
   picture warm-up work per source or make it lazy. Only add sources after a
   fresh live load shows no Worker resource limit errors.
4. Re-run the full live article audit on the current 22-source feed. Decide
   what to do with the 2 short Slickdeals deal blurbs: drop them, or fill the
   summary from the article text.
5. Make the health check useful when it fails. The Worker has a daily cron and
   an optional `ALERT_WEBHOOK_URL` secret. Check that a partial source run is
   reported, and consider a check from outside the Worker.
6. Cache both feeds for offline use. Today the phone restores the AI feed
   cache when it first switches to AI, but a feed never opened online is not
   there offline.
7. Lower value: search inside the current feed, and a fixed duplicate
   regression script in `qa/`.

## Constraints (do not break)

- Keep the look: layout, spacing, colors, font sizes, styling. No redesign.
- Keep every animation, transition, and gesture: swipe up/down/left/right,
  pull-to-refresh on the first story, tabs, search, `?` source panel, article
  sheet, saved/hidden state, undo toast, the "N new" pill, text size A-/A+.
- Keep the two feeds separate: stories, tabs, saved, read, hidden, muted
  sources, search, cached feed, and phone article cache are per feed. Text
  size is shared. State stays in `localStorage`; no sign-in.
- Keep `server.js`, `feeds.js`, `classify.js`, and `site/worker.js` in sync
  when both sides are affected. AI source list must match in `feeds.js` and
  `site/worker.js`.
- Keep 22 AI sources for now. Do not add a source that fails or mostly gives
  short articles. 26 sources caused Worker 503 resource limit errors.
- Keep the dedupe rules: normalized deal key, canonical store links, tracking
  parameters removed, free-deal same-store window of 75 minutes, Epic mobile
  separate from Epic main; news near-duplicate thresholds and `seriesNumbers`
  (do not merge Part 2 and Part 3, or Version 2.0 and other versions).
- Keep the partial-feed rules: fresh for 2 minutes, then served stale for up
  to 1 hour while a background refresh retries; Node, Worker memory and the
  Worker edge all use the same 1-hour stale window.
- Keep article cleaning: HTML strip loop, bot-check reject, promo/paywall tail
  cut, missing-summary fill from article text. Worker must invalidate the
  light JSON when a summary changes.
- Offline behavior: `/api/` is never cached by the service worker. Opened
  articles are cached on the phone. Failed images are hidden.
- There is no build step; `public/` is served as is. When shell files change,
  bump the service worker cache name (now `dgf-shell-v19`) in `public/sw.js`.
- Do not write secrets into files or commands. Push with the existing GitHub
  token via the credential helper; do not print it.
- Report only what was run. Say clearly what was not checked.

## Known limits and what was not checked

- No real phone test was done. All layout and interaction checks used browser
  emulation (Playwright). Touch feel, safe areas, and real phone speed are not
  checked.
- 568x320 at 150% text still clips the title bottom a little. Not fixed.
- The live Worker can still return a partial AI feed or a failed health run on
  a cold or heavy load. Observed 17:58 UTC with 11 failed AI sources and 41 AI
  stories, then `ok=true` with 83 stories on the next calls. The 22-source cut
  reduced this but did not remove it.
- The full live article audit was done on the 26-source build (114 stories),
  not on the current 22-source build (83 stories).
- Offline, save/undo, source toggles, text size, prefetch, and long-title
  checks were local Node preview only. The live browser check covered cards,
  tab counts, and opening one article.
- `localStorage` for the local preview and the live site are separate. A test
  hidden story id may remain in the local preview browser only.
- Cloudflare Workers Builds auto-deploys after a push to `main`. Wait for it,
  then check `/api/health` and the live page. No deploy command is needed.
- The older `ON_HOLD_PERFORMANCE.md` note (performance/LCP pass) still exists
  and is a separate task.

## Prompt for the next chat

Copy this into a new chat:

```
Continue the two-feed news app work on altacc6126b-dot/Game-newsfeed (branch
main, last commit a2d89a9, live at
https://game-newsfeed.jisoobabi.workers.dev).

Read ON_HOLD.md in the repo first. It lists the goal, the commits already on
main (8feb290, a5aa7a2, 40e195f, a2d89a9), the measured results and how they
were measured, the next steps in order of likely impact, the constraints, and
what was not checked. Also read NEWSFEED_PROMPT.md and AI_FEED_PROMPT.md for
the audit rules.

Start with step 1: fix the intermittent live partial AI feed and source
failures (seen at 17:58 UTC: 11 AI sources failed, AI had 41 stories, next
calls ok=true with 83 stories). Keep 22 AI sources unless work per source goes
down.

Rules:
- Keep the UI, layout, spacing, colors, and font sizes the same. No redesign.
- Keep all animations, transitions, and gestures.
- Keep each feed's own state (stories, tabs, saved, read, hidden, muted
  sources, search, caches). Text size is shared.
- Keep server.js, feeds.js, classify.js, and site/worker.js in sync when both
  sides are affected.
- Keep the dedupe rules and the partial-feed stale-while-revalidate rule.
- Do not add an AI source that fails or mostly gives short articles.
- Bump the service worker cache name (currently dgf-shell-v19) when shell
  files change. No build step.
- Do not invent numbers. Run the check and report only what you saw.
- Say clearly what you could not check (no real phone test).

Audit first, make the smallest fix, verify locally and live, then commit and
push to main with a short message.
```
