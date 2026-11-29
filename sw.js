// Offline cache for the whole app. VERSION is stamped by dev/build-app.ps1 (hash of the files): a new build = new cache.
const VERSION = "4c9fc343cb09";
const FILES = ["./", "index.html", "style.css", "app.js", "db.js", "auth.js", "sync.js", "l10n.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "core/notes-core.mjs", "core/drive-api.mjs", "core/drive-sync.mjs"];

self.addEventListener("install", e => {
  // allSettled: a core file that is not there yet must not break the install
  e.waitUntil(caches.open(VERSION).then(c => Promise.allSettled(FILES.map(f => c.add(new Request(f, { cache: "reload" }))))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k != VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method != "GET" || u.origin != location.origin) return; // Google and the Drive API go straight to the network
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)).catch(() => caches.match("index.html")));
});
