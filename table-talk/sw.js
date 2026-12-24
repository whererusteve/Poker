/* Lets an installed copy open with no signal. It asks the network first, so you
   always get the newest version when there is one, and falls back to the copy
   it saved last time. It never touches recordings. */
const SHELF = "table-talk-app";
const FILES = ["./", "index.html", "style.css", "deck.js", "sound.js", "keep.js", "app.js", "manifest.webmanifest", "icon.svg", "icon-192.png",
  "fonts/zilla-slab-latin-500-normal.woff2", "fonts/zilla-slab-latin-700-normal.woff2", "fonts/hanken-grotesk-latin-wght-normal.woff2"];

addEventListener("install", e => e.waitUntil(caches.open(SHELF).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener("activate", e => e.waitUntil(clients.claim()));
addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const shelf = await caches.open(SHELF);
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) shelf.put(e.request, fresh.clone());
      return fresh;
    } catch { return await shelf.match(e.request, { ignoreSearch: true }) || Response.error(); }
  })());
});
