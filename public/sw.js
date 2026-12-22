// Keeps the app and the schedule files usable without a connection. Live data and trips always go to the network.
const SHELL = 'shell-v1', DATA = 'data-v1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/theme.js', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== SHELL && n !== DATA).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
const put = async (name, req, res) => { if (res.ok) (await caches.open(name)).put(req, res.clone()); return res; };
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fetch(e.request).then((r) => put(SHELL, '/', r)).catch(() => caches.match('/'))); return; }
  // File names in /assets change with their content, so a cached copy is always right
  if (url.pathname.startsWith('/assets/')) { e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => put(SHELL, e.request, r)))); return; }
  // Schedule: network first, because trip ids must match today's live feed; the last good copy when offline
  if (url.pathname.startsWith('/data/')) e.respondWith(fetch(e.request).then((r) => put(DATA, e.request, r)).catch(() => caches.match(e.request).then((hit) => hit || Response.error())));
});
