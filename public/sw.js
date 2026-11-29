/* Chez Mamie — service worker
 * Coquille statique en cache (lancement instantané), /api/* toujours en réseau.
 * Incrémenter VERSION à chaque déploiement qui change les assets statiques.
 */
const VERSION = 'chez-mamie-v3';
const SHELL = [
  '/',
  '/index.html',
  '/app.js',
  '/logo.png',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/fonts/lilita-one-400-latin.woff2',
  '/fonts/lilita-one-400-latin-ext.woff2',
  '/fonts/karla-latin.woff2',
  '/fonts/karla-latin-ext.woff2',
  '/fonts/amatic-sc-400-latin.woff2',
  '/fonts/amatic-sc-400-latin-ext.woff2',
  '/fonts/amatic-sc-700-latin.woff2',
  '/fonts/amatic-sc-700-latin-ext.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;

  // Données et auth : jamais de cache.
  if (url.pathname.startsWith('/api/')) return;

  // Navigations : réseau d'abord, repli sur la coquille en cache si hors ligne.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put('/index.html', copy));
          return res;
        })
        .catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Assets statiques même origine : cache d'abord, remplissage à la volée.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }))
    );
  }
});
