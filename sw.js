// Birdhouse Clock: keeps a copy of the clock on the device, so it opens with no signal.
// The page itself is fetched fresh whenever there is a signal, which is how a newer edition arrives.
const CACHE = 'birdhouse-clock-1';
const SHELL = ['./', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
const HOME = () => new Request(new URL('./', self.registration.scope).href);

self.addEventListener('install', e => {
  // one at a time, so a missing icon cannot stop the page itself being kept
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => { })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('birdhouse-clock-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;            // the weather, and anything else, goes straight out
  if (!u.href.startsWith(self.registration.scope) || /version\.json$/.test(u.pathname)) return;
  const page = r.mode === 'navigate' || u.pathname.endsWith('/') || /index\.html$/.test(u.pathname);
  e.respondWith(page ? fresh(u) : kept(r));
});
// The page: the newest copy when there is a signal, waiting three seconds at most; otherwise the copy kept here.
async function fresh(u) {
  const c = await caches.open(CACHE);
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 3000);
    const res = await fetch(new URL('./', self.registration.scope).href + u.search, { signal: ctl.signal, cache: 'no-store' });
    clearTimeout(t);
    if (res.ok && /text\/html/.test(res.headers.get('content-type') || '')) { await c.put(HOME(), res.clone()); return res; }      // only ever keep a real page
  } catch (e) { }
  return (await c.match(HOME())) || Response.error();
}
// Everything else (the icons and the app's description): the kept copy first.
async function kept(r) {
  const c = await caches.open(CACHE), hit = await c.match(r, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(r); if (res.ok) c.put(r, res.clone());
  return res;
}
