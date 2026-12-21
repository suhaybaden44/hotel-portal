const CACHE_NAME = 'hotel-portal-v1';
const PRECACHE = ['/menu', '/wifi', '/assets/menu.js', '/assets/wifi.js'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')) return;

  // Stale-while-revalidate for menu HTML, assets, and food images so menu always loads instantaneously even offline
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const networkPromise = fetch(req)
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);

      if (cached) {
        networkPromise.catch(() => {});
        return cached;
      }
      const fresh = await networkPromise;
      if (fresh) return fresh;
      if (req.mode === 'navigate') {
        const fallback = await cache.match('/menu');
        if (fallback) return fallback;
      }
      return new Response('Offline — Menu cached locally once visited.', { status: 503 });
    })
  );
});
