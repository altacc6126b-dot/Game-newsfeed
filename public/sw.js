// Daily Game Feed and Daily AI Feed - small offline helper.
// The page and its files open without a network. /api/ requests always go to
// the network and are never cached here, so news and articles stay fresh.
const CACHE = "dgf-shell-v17";
const SHELL = ["/", "/style.css", "/app.js", "/app-late.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch((err) => console.warn("shell cache install failed", err))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Follow the HTTP cache lifetime of a cached file. Inside its max-age the
// saved copy is already fresh, so no background download is needed.
function cacheFresh(res) {
  const cc = res.headers.get("cache-control") || "";
  if (/no-cache|no-store/i.test(cc)) return false;
  const m = cc.match(/max-age=(\d+)/i);
  if (!m || Number(m[1]) <= 0) return false;
  const date = Date.parse(res.headers.get("date") || "");
  return Number.isFinite(date) && Date.now() - date < Number(m[1]) * 1000;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // news and articles: network only

  // Pages: try the network first (fresh HTML after a deploy), use the saved
  // page when offline.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && url.pathname === "/") {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put("/", copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match("/"))
    );
    return;
  }

  // Files (app.js, style.css, icons, manifest): answer from the cache at
  // once. Only get a new copy in the background when the saved one is older
  // than its HTTP max-age, so a fresh cache costs zero network requests.
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit && cacheFresh(hit)) return hit;
      const net = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      if (hit) {
        event.waitUntil(net.catch(() => {}));
        return hit;
      }
      return net;
    })
  );
});
