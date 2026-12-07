const CACHE_NAME = 'activos-pwa-v6';
const ASSETS = [
  './index.html',
  './prospeccion.html',
  './enf-admin.html',
  './enf-terminal.html',
  './manifest-admin-activos.webmanifest',
  './manifest-terminal-activos.webmanifest',
  './icon-activos-192.png',
  './icon-activos-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  if (url.includes('firestore.googleapis.com') || url.includes('firebasestorage.googleapis.com')) return;
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const fetchPromise = fetch(e.request).then((res) => {
        if (res && res.status === 200 && (url.startsWith(self.location.origin) || url.includes('fonts.googleapis') || url.includes('fonts.gstatic') || url.includes('gstatic.com/firebasejs'))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      }).catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
