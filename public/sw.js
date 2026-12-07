// Basket's service worker: keeps the app itself on the device, so it opens in the shop without
// network. The list is not cached here: the app keeps it (and the changes made offline) in
// localStorage and syncs them itself (src/lib/store.ts). The API is never touched.
//
//  - Pages: network first (a new version shows at once), the saved copy when offline.
//  - /assets/*: their names change with their content, so a saved copy is always right.
//  - Icons and manifest: the saved copy, refreshed in the background.

const CACHE = "basket-v1";
const SHELL = ["/", "/manifest.webmanifest", "/icon.svg", "/icon-192.png", "/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** After a new page is saved, forget the assets of older versions. */
async function pruneAssets(html) {
  const wanted = new Set([...html.matchAll(/\/assets\/[^"'\s)]+/g)].map((m) => m[0]));
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/assets/") && !wanted.has(path)) await cache.delete(req);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          // Sign-in redirects and errors aren't the app: don't keep them.
          if (res.ok && res.type === "basic" && (res.headers.get("content-type") ?? "").includes("text/html")) {
            const copy = res.clone();
            event.waitUntil(
              (async () => {
                const html = await copy.clone().text();
                await (await caches.open(CACHE)).put("/", copy);
                await pruneAssets(html);
              })(),
            );
          }
          return res;
        } catch {
          return (await caches.match("/")) ?? Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
        }
        return res;
      })(),
    );
    return;
  }

  if (SHELL.includes(url.pathname) || url.pathname === "/favicon.svg") {
    event.respondWith(
      (async () => {
        const hit = await caches.match(req);
        const fresh = fetch(req)
          .then(async (res) => {
            if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
            return res;
          })
          .catch(() => null);
        if (hit) {
          event.waitUntil(fresh);
          return hit;
        }
        return (await fresh) ?? Response.error();
      })(),
    );
  }
});
