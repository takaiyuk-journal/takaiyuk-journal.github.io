// Service worker: serve the app shell from the cache so the viewer works offline.
// build.py stamps VERSION / ASSETS into dist/sw.js. Unbuilt (VERSION 'dev'), it does not cache anything.
const VERSION = 'b24d27fcaef9';
const ASSETS = ["app.js", "icon-180.png", "icon-192.png", "icon-512.png", "icon.svg", "import.js", "index.html", "lib.js", "manifest.webmanifest", "store.js", "viewer.js"];
const CACHE = `journal-${VERSION}`;

self.addEventListener('install', ev => {
  if (VERSION === 'dev') return self.skipWaiting();
  ev.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', ...ASSETS])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('journal-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (VERSION === 'dev' || req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  ev.respondWith(
    caches.match(req, { ignoreSearch: true })
      .then(hit => hit ?? (req.mode === 'navigate' ? caches.match('./') : undefined))
      .then(hit => hit ?? fetch(req)),
  );
});
