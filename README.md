# Daily Game Feed

A phone-first gaming news feed: a full-screen story deck on a white background.
Tap a story to read the full article. Swipe for the next or previous story.
Tabs: All, Anime & JRPG, Pokemon, Trending, Releases & Trailers, Deals.

## Files

- `site/worker.js` — Cloudflare Worker version (serves the site and the API).
- `server.js`, `feeds.js`, `classify.js` — the same site as a small Node.js server.
- `public/` — the page: `index.html`, `style.css`, `app.js`.
- `wrangler.jsonc` — Cloudflare Worker settings.
- `qa/worker-test.mjs` — checks for a deployed Worker: `node qa/worker-test.mjs`.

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

To check the deployed Worker:

    DGF_URL=https://game-newsfeed.<your-subdomain>.workers.dev node qa/worker-test.mjs
