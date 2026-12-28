// The Vite build supplies CACHE and FILES relative to this worker's scope.
const prefix = "zahraj-mi:" + self.registration.scope + ":";
const name = prefix + CACHE;
const urls = new Set(FILES.map(file => new URL(file, self.registration.scope).href));
const samples = new URL("samples/", self.registration.scope).href;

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
    if (![self.registration.scope, self.registration.scope + "index.html"].includes(url.origin + url.pathname)) return;
    // Keep the installed HTML paired with its hashed chunks until a new install succeeds.
    event.respondWith(fetch(request).catch(async () => (await caches.open(name)).match("index.html")));
    return;
  }
  if (!urls.has(url.href) && !(url.href.startsWith(samples) && url.pathname.endsWith(".mp3"))) return;

  const cache = caches.open(name);
  // A module request can send Origin even when the same-origin precache request did not.
  const cached = cache.then(store => store.match(request, { ignoreVary: true }));
  const network = fetch(request);
  event.waitUntil((async () => {
    const response = await network;
    if (response.status === 200 && response.type === "basic" && !response.redirected) {
      const copy = response.clone();
      await (await cache).put(request, copy);
    }
  })().catch(() => {}));
  event.respondWith(cached.then(hit => hit || network));
});
