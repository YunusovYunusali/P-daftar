const CACHE_NAME = 'qd-shell-v1';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/ledger.html',
  '/main.css',
  '/style.css',
  '/app.js',
  '/login.js',
  '/firebase-config.js',
  '/firebase-store.js',
  '/customer-utils.js',
  '/sw-register.js',
  '/favicon.svg',
  '/manifest.webmanifest'
];
const REMOTE_ASSETS = [
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore-compat.js',
  'https://cdn.tailwindcss.com/3.4.17',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600;700&family=Manrope:wght@700;800&display=swap',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_ASSETS);
    await Promise.all(REMOTE_ASSETS.map(async url => {
      try {
        const request = new Request(url, { mode: 'no-cors' });
        const response = await fetch(request);
        await cache.put(request, response);
      } catch (error) {
        console.error('Offline copy could not cache a required library:', url, error);
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter(name => name.startsWith('qd-shell-') && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin === self.location.origin && request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
        return response;
      } catch (error) {
        const cached = await caches.match(request);
        if (cached) return cached;
        const fallback = await caches.match('/index.html');
        if (fallback) return fallback;
        throw error;
      }
    })());
    return;
  }

  const shouldCache = url.origin === self.location.origin ||
    ['script', 'style', 'font'].includes(request.destination);
  if (!shouldCache) return;

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.put(request, response.clone());
    } catch (error) {
      console.error('Offline asset could not be cached:', request.url, error);
    }
    return response;
  })());
});
