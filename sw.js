// Next Focus service worker: offline shell. Real-time data is never cached.
const CACHE = 'next-focus-v63';
const SHELL = [
  '.',
  'index.html',
  'styles.css', 'account.css',
  'logic.js',
  'app.js', 'account.js',
  'scene.js',
  'audio.js',
  'vendor/three.module.min.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png',
  'data/osm-eal-huh-tap.json',
  'data/gov3d-eal-huh-kot.json',
  'data/align-eal-huh-tap.json',
  'data/osm-tcl-tuc-hok.json',
  'data/align-tcl-tuc-hok.json',
  'data/osm-twl-tsw-jor.json',
  'data/align-twl-tsw-jor.json',
  'data/osm-ktl-tik-skm.json',
  'data/align-ktl-tik-skm.json',
  'data/osm-isl-chw-adm.json',
  'data/align-isl-chw-adm.json',
  'data/train-r.json',
  'data/train-r.webp',
  'data/train-m.json',
  'data/train-m.webp',
  'data/train-a.json',
  'data/train-a.webp', 'data/station-atlas.webp',
  'data/align-hsr-wew-szn.json',
  'data/osm-hsr-wew-szn.json',
  'data/train-hsr.json',
  'data/train-hsr.webp'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache => cache.addAll(SHELL))
  );
});

// Update toast flow: new worker waits until the user taps reload.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  // Never cache or intercept the live MTR feed or any cross-origin request.
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  // Code and markup are network-first so a new deploy is picked up
  // on the next launch instead of one launch later; data/assets
  // stay cache-first for offline use.
  const codeFirst = /\.(?:html|js|css)$/.test(url.pathname) ||
    url.pathname.endsWith('/');
  event.respondWith(
    caches.match(event.request).then(cached => {
      const network = fetch(event.request).then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => cached);
      return codeFirst ? network : (cached || network);
    })
  );
});
