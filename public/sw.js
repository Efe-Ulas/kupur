const CACHE_NAME = 'kupur-v33';
const MEDIA_CACHE = 'kupur-media-v1';
const ARTICLE_CACHE = 'kupur-articles-v1';
const FONT_CACHE = 'kupur-fonts-v1';
const MAX_MEDIA_ENTRIES = 120;
const MAX_ARTICLE_ENTRIES = 80;

const APP_SHELL = [
  './',
  './index.html',
  './css/app.css?v=18',
  './js/app.js?v=32',
  './data/feeds.json',
  './data/stock_photos.json',
  './data/topics.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/top-logo.svg',
  './icons/elyazmalari-amblem.png',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

const ACTIVE_CACHES = new Set([CACHE_NAME, MEDIA_CACHE, ARTICLE_CACHE, FONT_CACHE]);

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const dropCount = keys.length - maxEntries;
      await Promise.all(keys.slice(0, dropCount).map((k) => cache.delete(k)));
    }
  } catch {
    // ignore cache trim errors
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('kupur-') && !ACTIVE_CACHES.has(k)).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 1. App navigation (including PWA shortcuts like ./?tab=dunya or ./?view=bookmarks) -> network-first, fallback to cached app shell
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const root = new URL('./', self.location.href).pathname;
          const isShell = url.pathname === root || url.pathname === `${root}index.html`;
          if (res && res.ok && isShell) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', clone));
          }
          return res;
        })
        .catch(async () => {
          return (
            (await caches.match('./index.html', { ignoreSearch: true })) ||
            (await caches.match('./', { ignoreSearch: true }))
          );
        })
    );
    return;
  }

  // 2. Feeds JSON & local API feeds -> network-first with canonical cache key (ignoreSearch)
  if (url.pathname.includes('/api/feeds') || url.pathname.endsWith('/data/feeds.json')) {
    const cleanKey = new Request(`${url.origin}${url.pathname}`, { method: 'GET' });
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(cleanKey, clone));
          }
          return res;
        })
        .catch(() => caches.match(cleanKey, { ignoreSearch: true }))
    );
    return;
  }

  // 3. Full article recovery responses from Cloudflare Worker (/article) -> network-first + offline article cache
  if (url.hostname.endsWith('.workers.dev') && url.pathname === '/article') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(ARTICLE_CACHE).then((c) => {
              c.put(req, clone).then(() => trimCache(ARTICLE_CACHE, MAX_ARTICLE_ENTRIES));
            });
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // 4. Google Fonts -> stale-while-revalidate in dedicated font cache for crisp offline typography
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      caches.open(FONT_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const net = fetch(req)
          .then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // 5. News cover images -> cache-first / background refresh (supports opaque cross-origin photos offline)
  if (req.destination === 'image') {
    event.respondWith(
      caches.open(MEDIA_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone()).then(() => trimCache(MEDIA_CACHE, MAX_MEDIA_ENTRIES));
          }
          return res;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  if (url.pathname.includes('/api/')) return;

  // 6. Same-origin static assets -> network-first with offline cache fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
  }
});

/* ==================== WEB PUSH, SUBSCRIPTION ROTATION & CLICK ==================== */
self.addEventListener('push', (event) => {
  let payload = {
    title: 'KÜPÜR · Yeni Konu Haberi',
    body: 'Seçtiğiniz konularda yeni bir haber yayınlandı.',
    articleId: '',
    topicLabel: '',
    sourceName: 'KÜPÜR',
    url: './',
    timestamp: Math.floor(Date.now() / 1000),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      const txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  const bodyLines = Array.isArray(payload.lines) && payload.lines.length > 1
    ? payload.lines.join('\n')
    : (payload.body || '');

  const showPromise = self.registration.showNotification(payload.title || 'KÜPÜR', {
    body: bodyLines,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: payload.articleId ? `kupur-${payload.articleId}` : 'kupur-topic-alert',
    renotify: true,
    data: payload,
  });

  const broadcastPromise = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clientList) => {
      for (const client of clientList) {
        client.postMessage({ type: 'KUPUR_PUSH_RECEIVED', payload });
      }
    })
    .catch(() => {});

  event.waitUntil(Promise.all([showPromise, broadcastPromise]));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const articleId = data.articleId || '';
  const articleUrl = data.url || '';
  const params = new URLSearchParams();
  if (articleId) params.set('article', articleId);
  if (articleUrl && /^https?:\/\//i.test(articleUrl)) params.set('url', articleUrl);
  const targetUrl = params.toString() ? `./?${params.toString()}` : './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin)) {
          client.focus();
          client.postMessage({ type: 'KUPUR_OPEN_ARTICLE', articleId, url: articleUrl });
          return;
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const opts = event.oldSubscription?.options;
        if (!opts || !opts.applicationServerKey) return;
        const fresh = await self.registration.pushManager.subscribe(opts);
        const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientList) {
          client.postMessage({ type: 'KUPUR_PUSH_SUB_ROTATED', subscription: fresh.toJSON() });
        }
      } catch {
        // will re-sync on next app launch
      }
    })()
  );
});
