// Offline cache for the whole app. VERSION is stamped by dev/build-app.ps1 (hash of the files): a new build = new cache.
const VERSION = "940922a6eda5";
const ZEN = ["airplane", "american-football", "baseball", "basket", "bed", "bell", "book", "bookmark", "briefcase", "brush", "bug", "build", "cafe", "call", "card", "chat", "checkbox", "circle", "cloud", "code", "coins", "construct", "cutlery", "egg", "extension-puzzle", "eye", "fast-food", "fish", "flag", "flame", "flask", "folder", "game-controller", "globe", "globe-1", "grid-2x2", "grid-3x3", "heart", "ice-cream", "image", "inbox", "key", "layers", "leaf", "lightning", "location", "lock-closed", "logo-github", "logo-rss", "logo-usd", "mail", "map", "megaphone", "moon", "music", "navigate", "nuclear", "page", "palette", "paw", "people", "pizza", "planet", "present", "rocket", "school", "shapes", "shirt", "skull", "square", "squares", "star", "star-1", "stats-chart", "sun", "tada", "terminal", "ticket", "time", "trash", "triangle", "video", "volume-high", "wallet", "warning", "water", "weight"]; // icons/zen/*.svg, listed by dev/build-app.ps1
const FILES = [...ZEN.map(n => `icons/zen/${n}.svg`), "./", "index.html", "style.css", "themes.js", "app.js", "db.js", "auth.js", "sync.js", "l10n.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/search.svg", "core/notes-core.mjs", "core/drive-api.mjs", "core/drive-sync.mjs"];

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
