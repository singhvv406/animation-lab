const CACHE_NAME = 'the-lab-shell-v4';

const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/pwa-192x192.png',
  './icons/pwa-512x512.png',
  './icons/apple-touch-icon.png',
  './js/app.js',
  './js/config.js',
  './js/utils.js',
  './js/scoring.js',
  './js/deadlines.js',
  './js/scriptParser.js',
  './js/api.js',
  './js/state.js',
  './js/sync.js',
  './js/pwa.js',
  './js/views/dashboard.js',
  './js/views/projects.js',
  './js/views/projectDetail.js',
  './js/views/scriptModals.js',
  './js/views/calendar.js',
  './js/views/leaderboard.js',
  './js/views/notifications.js',
  './js/views/activity.js',
  './js/views/settings.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(CORE_ASSETS).catch(() => {})
    )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache API calls in the service worker; localStorage handles offline API cache
  if (url.pathname.includes('/api/')) {
    return;
  }

  // Same-origin static assets: network-first so GitHub Pages updates apply immediately,
  // falling back to cache cleanly when offline.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('./index.html')))
    );
  }
});
