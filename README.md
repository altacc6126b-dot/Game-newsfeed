# Daily Game Feed and Daily AI Feed

A phone-first two-feed news app: a full-screen story deck on a white background.
Tap a story to read the full article. Swipe up or down for the next or previous story.
Swipe left or right to change newsfeed (Gaming and AI). The feed pill and the arrow keys switch feeds too.

- **Gaming** (Daily Game Feed, opens first): All, Anime & JRPG, Pokemon, Trending, Releases & Trailers, Deals, Saved, Coming soon.
- **AI** (Daily AI Feed): All, Cheap & Strong, Pricing & Deals, Coding Agents, Apps & Beginner, Saved, Coming soon.

Each feed keeps its own stories, tabs, saved list, read marks, hidden stories, muted sources,
search, cached feed and phone article cache. Your text size is shared.

## What it does

- Gaming: 18 sources (13 news feeds, 5 deal feeds), refreshed every 10 minutes.
- AI: 22 sources (21 news feeds, 1 deal feed): cheap and strong models, pricing and deals
  (Vercel, Freebuff and others), coding agents for beginners, Android and web app tools, and
  AI promotions. General tech sources keep only stories that talk about AI.
- Duplicates are dropped: same link, near-identical title, and the same game deal from
  another store or source (for example a free game listed by three sites).
- Hides Switch 2 exclusives (except Pokemon Winds and Waves) and sports/racing games.
- Tap a story to open the full article. Tap the article to close it; the story turns grey.
- Swipe up = next story, down = previous story. Swipe left = next feed (Gaming to AI), right = previous feed on the AI feed (Gaming).
- On the first story, pull down to refresh the feed.
- Search button: find stories by title or source.
- Save button: keeps a story in the Saved tab on this phone.
- Share button: opens the phone share sheet, or copies the article link.
- Undo button on the message after Hide puts the story back.
- Text size: A- and A+ in the article view; the choice is saved on the phone.
- Small images: cards load a resized WebP copy through `/api/img?u=...&w=600` (falls back to the full image).
- Phone article cache: the full text of opened stories is saved on the phone, so they open at once and work offline.
- Prefetch: the full text of the next 1-2 stories loads in the background (skipped on Save-Data or 2G).
- Home-screen app: `manifest.webmanifest`, icons, and `sw.js` (offline page and files; `/api/` is never cached).
- Hide button: removes a story from the feed and keeps it in the Hidden tab for 72 hours. Hidden stories stay out of the main feed, can be restored, and are cleared automatically after 72 hours.
- Coming soon tab: release dates found in story titles, soonest first.
- Deal cards show the shop name, discount and price.
- Stories with "trailer" or "teaser" in the title get a Watch trailer button (YouTube search).
- The ? panel lets you turn single sources on or off.
- A "N new" pill shows stories added since your last visit.
- All state (read, hidden, saved, muted sources) is kept in localStorage. No sign-in.

## Files

- `site/worker.js` — Cloudflare Worker version (serves the site, the API, and the daily health check for both feeds).
- `server.js`, `feeds.js` (gaming and AI sources), `classify.js` (gaming and AI rules) — the same site as a small Node.js server.
- `public/` — the page: `index.html`, `style.css`, `app.js`.
- `wrangler.jsonc` — Cloudflare Worker settings (name, assets, daily cron trigger).
- `qa/worker-test.mjs` — checks for a deployed Worker: `DGF_URL=https://... node qa/worker-test.mjs`.

## Run locally (Node)

    node server.js

Then open `http://localhost:3000`.

## Deploy to Cloudflare (automatic, after every push)

1. In the Cloudflare dashboard open **Workers & Pages** and click **Create**.
2. Choose **Import a repository** (Workers Builds) and pick `Game-newsfeed`.
3. Build command: leave empty. Deploy command: `npx wrangler deploy`.
4. Click **Deploy**. The site is then at:
   `https://game-newsfeed.<your-subdomain>.workers.dev`

Every push to `main` deploys the new version by itself.

## Deploy from your computer (manual)

    npx wrangler login
    npx wrangler deploy

## Health check and alerts

The Worker has a 15-minute cron trigger that warms one feed per run (Gaming at :00/:15,
AI at :30/:45) so the edge feed and first image stay ready, plus a daily cron trigger
(06:00 UTC, see `wrangler.jsonc`) that reads every feed fresh in both newsfeeds. If a
source fails or either feed has fewer than 10 stories, the daily run is marked as failed
in the Cloudflare dashboard (Workers & Pages -> game-newsfeed -> Cron Events).

To also get a message, add a Discord or Slack webhook URL as a Worker secret:
Cloudflare dashboard -> Workers & Pages -> game-newsfeed -> Settings -> Variables and Secrets
-> Add -> Secret, name `ALERT_WEBHOOK_URL`.

`GET /api/health` returns the current status as JSON (200 when all sources work, 503 when one fails).

## Visitor count (Cloudflare Web Analytics, free, no cookie banner)

1. Cloudflare dashboard -> **Workers & Pages** -> **Web Analytics** -> **Add a site**.
2. Pick a site name, enter `game-newsfeed.<your-subdomain>.workers.dev`, and copy the JS snippet.
3. Paste the snippet into `public/index.html` where the comment says
   `Cloudflare Web Analytics`, then push. Every deploy keeps the counter on.
