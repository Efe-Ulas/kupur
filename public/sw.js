const CACHE_NAME = 'kupur-v27';
const APP_SHELL = [
  './',
  './index.html',
  './css/app.css?v=17',
  './js/app.js?v=26',
  './data/stock_photos.json',
  './data/topics.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/top-logo.svg',
  './icons/elyazmalari-amblem.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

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

  if (url.pathname.includes('/api/')) return;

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
