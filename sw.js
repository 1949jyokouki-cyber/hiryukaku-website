/* Hiryukaku PWA service worker — V4.0 cache safety update.
 * Data JSON and Netlify admin endpoints are deliberately network-only.
 */
const CACHE_PREFIX = 'hiryukaku-mobile-';
const CACHE_NAME = `${CACHE_PREFIX}v40`;
const APP_SHELL = [
  '/',
  '/index.html',
  '/menu.html',
  '/lunch.html',
  '/course.html',
  '/mobile-app.css',
  '/mobile-app.js',
  '/manifest.webmanifest',
  '/assets/app-icon-192.png',
  '/assets/app-icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // A single optional asset should not prevent the entire app update installing.
    await Promise.allSettled(APP_SHELL.map(async path => {
      const response = await fetch(path, { cache: 'reload' });
      if (response.ok) await cache.put(path, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live menu/course/lunch data or admin/function responses.
  if (url.pathname.endsWith('.json') || url.pathname.startsWith('/.netlify/') || url.pathname.startsWith('/netlify/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response && response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      } catch (_) {
        return (await caches.match(request)) ||
          (await caches.match(url.pathname)) ||
          (await caches.match('/index.html')) ||
          Response.error();
      }
    })());
    return;
  }

  // App-shell assets are network-first so published updates appear promptly;
  // the last successful copy remains available when the device is offline.
  if (APP_SHELL.includes(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response && response.ok) await cache.put(request, response.clone());
        return response;
      } catch (_) {
        return (await cache.match(request)) ||
          (await cache.match(url.pathname)) ||
          Response.error();
      }
    })());
  }
});
