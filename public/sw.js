// Keeps the app and the schedule files usable without a connection. Live data and trips always go to the network.
const SHELL = 'shell-v3', DATA = 'data-v2', PATIENCE = 4000;
self.addEventListener('install', (e) => { e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/', '/theme.js', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== SHELL && n !== DATA).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
const isPage = (res) => /text\/html/.test(res.headers.get('content-type') || '');
// A file that is gone is answered with the start page. That must not be kept under the file's name
const put = async (name, req, res) => { if (res.ok && (req === '/' || !isPage(res))) (await caches.open(name)).put(req, res.clone()); return res; };
// The network first. The last good copy when it fails, or when it takes too long on a bad connection
const fresh = (request, name, key) => {
  const net = fetch(request).then((r) => put(name, key, r));
  const late = new Promise((ok) => setTimeout(ok, PATIENCE)).then(() => caches.match(key)).then((hit) => hit || net);
  return Promise.race([net, late]).catch(() => caches.match(key).then((hit) => hit || Response.error()));
};
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') { e.respondWith(fresh(e.request, SHELL, '/')); return; }
  // File names in /assets change with their content, so a cached copy is always right
  if (url.pathname.startsWith('/assets/')) { e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => put(SHELL, e.request, r)))); return; }
  // The app checks that schedule files belong together, so an older copy cannot give wrong times
  if (url.pathname.startsWith('/data/')) e.respondWith(fresh(e.request, DATA, e.request));
});
// The page names what it loaded before this worker was in charge
self.addEventListener('message', (e) => {
  const urls = (Array.isArray(e.data) ? e.data : []).filter((u) => typeof u === 'string' && u.startsWith(location.origin + '/')).map((u) => new URL(u)).filter((u) => /^\/(assets|data)\//.test(u.pathname));
  e.waitUntil(Promise.all(urls.map(async (u) => { if (!(await caches.match(u.href))) await fetch(u.href).then((r) => put(u.pathname.startsWith('/assets/') ? SHELL : DATA, u.href, r)).catch(() => {}); })));
});
