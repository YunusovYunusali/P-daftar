const CACHE_NAME = 'qd-shell-v6';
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
  '/letter-q.png',
  '/favicon.svg',
  '/manifest.webmanifest'
];
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_ASSETS);
    const previousCaches = (await caches.keys())
      .filter(name => name.startsWith('qd-shell-') && name !== CACHE_NAME);
    for (const previousName of previousCaches) {
      const previousCache = await caches.open(previousName);
      for (const request of await previousCache.keys()) {
        if (new URL(request.url).origin === self.location.origin) continue;
        const response = await previousCache.match(request);
        if (response) await cache.put(request, response);
      }
    }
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
