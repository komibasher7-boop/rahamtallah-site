// Always-fresh PWA Service Worker:
// - HTML pages, search index & RSS feeds: network-first with cache:'no-cache' (never shows stale articles after publishing); offline fallback only when offline.
// - Hashed/versioned static assets (?v=...) & immutable fonts/photos: cache-first for instant loads.
// - Third-party requests (AdSense, Translate, stats) are never intercepted.
const V = 'r-__V__';
const BASE = '__BASE__';
const OFFLINE = BASE + 'offline.html';
const PRECACHE = [OFFLINE, BASE + 'assets/logo.svg', BASE + 'assets/icon-192.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(V).then((c) => c.addAll(PRECACHE).catch(() => {})));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== V) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  if (url.origin !== location.origin) return;

  // Never serve stale content for HTML navigations, feeds, or JSON indexes
  const isDoc = r.mode === 'navigate' || (r.headers.get('accept') || '').includes('text/html');
  const isFreshData = /\.(json|xml|txt|webmanifest)$/i.test(url.pathname);
  if (isDoc || isFreshData) {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(new Request(r, { cache: 'no-cache' }));
        if (fresh.ok && (isDoc || url.pathname.endsWith('search.json'))) {
          const c = await caches.open(V);
          c.put(r, fresh.clone()).catch(() => {});
        }
        return fresh;
      } catch {
        const hit = await caches.match(r);
        if (hit) return hit;
        if (isDoc) return (await caches.match(OFFLINE)) || Response.error();
        return Response.error();
      }
    })());
    return;
  }

  // Immutable/versioned assets (CSS/JS with ?v=, fonts, WebP photos): cache-first
  const isImmutable = url.pathname.includes('/assets/fonts/')
    || url.pathname.includes('/assets/photos/')
    || url.pathname.includes('/assets/s/')
    || (url.pathname.includes('/assets/') && url.searchParams.has('v'));
  if (isImmutable) {
    e.respondWith(caches.open(V).then(async (c) => {
      const hit = await c.match(r);
      if (hit) return hit;
      const res = await fetch(r);
      if (res.ok) c.put(r, res.clone()).catch(() => {});
      return res;
    }));
    return;
  }

  // Other same-origin icons/assets: stale-while-revalidate
  if (url.pathname.includes('/assets/') || url.pathname === BASE + 'favicon.ico') {
    e.respondWith(caches.open(V).then(async (c) => {
      const hit = await c.match(r);
      const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()).catch(() => {}); return res; }).catch(() => hit);
      return hit || net;
    }));
  }
});
