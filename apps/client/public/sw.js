// Offline support: keeps a copy of the game so it opens without a connection.
//
// - Built scripts, styles and fonts live in assets/ with a fingerprint in their
//   names, so a saved copy is always right: serve it first.
// - Everything else (the page, icons, manifest): ask the network first so
//   updates arrive, and fall back to the saved copy when offline.
const CACHE = 'holdem-v1';

// Everything needed to play, saved up front so the game opens offline from the
// first visit. The build fills this list in (see vite.config.ts).
const PRECACHE = [];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('holdem-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function save(request, response) {
  if (response.ok && response.type === 'basic') {
    const copy = response.clone();
    caches.open(CACHE).then((cache) => cache.put(request, copy));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/assets/')) {
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((res) => save(request, res))));
    return;
  }
  event.respondWith(
    fetch(request)
      .then((res) => save(request, res))
      .catch(() => caches.match(request).then((hit) => hit || (request.mode === 'navigate' ? caches.match('./') : undefined)))
      .then((res) => res || new Response('Offline', { status: 503, statusText: 'Offline' })),
  );
});
