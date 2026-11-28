const cacheName = 'maomao-sudoku-random-default-v1';
const appFiles = [
  'index.html', 'style.css?v=levels-lives', 'game.js?v=random-default', 'puzzles.js?v=levels-lives', 'logic.js?v=levels-lives', 'manifest.webmanifest?v=white-kitten',
  'assets/kitten-white.webp', 'assets/icon-white-kitten-180.png', 'assets/icon-white-kitten-192.png', 'assets/icon-white-kitten-512.png'
];
const scope = self.registration.scope;
const urls = appFiles.map(file => new URL(file, scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(urls)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('maomao-sudoku-') && name !== cacheName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(cacheName).then(cache => cache.match(urls[0]))));
  } else if (urls.includes(request.url)) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(request)).then(cached => cached || fetch(request)));
  }
});
