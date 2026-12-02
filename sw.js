const CACHE_NAME = 'lecteur-cache-v4';
const PRECACHE_ASSETS = ['./', './index.html', './app.js', './manifest.json', './chaines.json', './icon192.png', './icon512.png'];
const APP_PATHS = PRECACHE_ASSETS.map((p) => new URL(p, self.registration.scope).pathname);

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(PRECACHE_ASSETS)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([
    clients.claim(),
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
  ]));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Flux, API et streams externes : jamais interceptés
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate' || APP_PATHS.includes(url.pathname)) {
    // network-first
    event.respondWith(
      fetch(request).then((r) => { const c = r.clone(); caches.open(CACHE_NAME).then((ca) => ca.put(request, c)); return r; })
        .catch(() => caches.match(request))
    );
    return;
  }
  event.respondWith(caches.match(request).then((c) => c || fetch(request)));
});
