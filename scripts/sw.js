// The Vite build supplies CACHE, FILES and SAMPLES relative to this worker's scope.
const prefix = "zahraj-mi:" + self.registration.scope + ":";
const name = prefix + CACHE;
const urls = new Set([...FILES, ...SAMPLES].map(file => new URL(file, self.registration.scope).href));


self.addEventListener("install", event => {
  event.waitUntil(caches.open(name).then(cache => cache.addAll(
    FILES.map(file => new Request(file, { cache: "reload" }))
  )));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== name) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    const route = url.origin + url.pathname;
    if (!route.startsWith(self.registration.scope)) return;
    const page = route.slice(self.registration.scope.length) + (route.endsWith("/") ? "index.html" : "");
    if (!FILES.includes(page) || !page.endsWith(".html")) return;
    // Keep the installed HTML paired with its hashed chunks until a new install succeeds.
    event.respondWith(fetch(request).catch(async () => (await caches.open(name)).match(page)));
    return;
  }
  url.search = "";
  url.hash = "";
  if (!urls.has(url.href)) return;

  event.respondWith((async () => {
    const cache = await caches.open(name);
    // Module requests can send Origin even when precache requests did not.
    const hit = await cache.match(url.href, { ignoreVary: true });
    if (hit) return hit;
    const response = await fetch(url.href);
    if (response.status === 200 && response.type === "basic" && !response.redirected) {
      await cache.put(url.href, response.clone()).catch(() => {});
    }
    return response;
  })());
});
