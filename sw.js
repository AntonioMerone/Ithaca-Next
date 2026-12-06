/* global ITHACA_BUILD, ITHACA_FILES */
importScripts('./sw-assets.js');

const scope = self.registration.scope;
const prefix = 'ithaca-next:' + scope + ':';
const cacheName = prefix + ITHACA_BUILD;
const shell = new URL('./index.html', scope).href;
const files = new Set(ITHACA_FILES.map(path => new URL(path, scope).href));
const navigationPaths = new Set([new URL('./', scope).pathname, new URL('./index.html', scope).pathname]);

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  const list = [...files];
  try {
    for (let start = 0; start < list.length; start += 24) {
      await cache.addAll(list.slice(start, start + 24).map(url => new Request(url, { cache: 'reload' })));
    }
  } catch (error) {
    console.warn('[Ithaca PWA] Precache non riuscita', ITHACA_BUILD, error?.name, error?.message);
    await caches.delete(cacheName);
    throw error;
  }
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== cacheName).map(key => caches.delete(key)));
  await self.clients.claim();
})()));

self.addEventListener('message', event => {
  if (event.data?.type === 'ITHACA_ACTIVATE' && event.source?.url?.startsWith(scope)) event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.headers.has('authorization')) return;
  const navigation = request.mode === 'navigate' && navigationPaths.has(new URL(request.url).pathname);
  if (!navigation && !files.has(request.url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(navigation ? shell : request.url) ?? fetch(request);
  })());
});
