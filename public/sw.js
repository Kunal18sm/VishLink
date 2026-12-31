// VishLink PWA Service Worker (v3 - Strict Network-First for HTML & Safe Asset Caching)
const CACHE_NAME = 'vishlink-cache-v3';
const CORE_SHELL = [
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

// Install Event
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(CORE_SHELL).catch((err) => {
        console.log('[VishLink SW] Shell cache notice:', err);
      });
    })
  );
});

// Activate Event - Immediately purge ALL legacy caches (prevents stale HTML/JS white screens!)
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            console.log('[VishLink SW] Deleting stale cache:', cache);
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

function isValidAssetContentType(pathname, contentType) {
  const ct = String(contentType || '').toLowerCase();
  if (pathname.endsWith('.js') || pathname.endsWith('.mjs')) {
    return ct.includes('javascript') || ct.includes('ecmascript');
  }
  if (pathname.endsWith('.css')) {
    return ct.includes('text/css');
  }
  return true;
}

// Fetch Event
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Only handle GET requests
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Never intercept cross-origin requests (Google OAuth, Razorpay, Fonts, Cloudinary, Unsplash)
  if (url.origin !== self.location.origin) {
    return;
  }

  // Never cache API calls or Service Worker itself
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') {
    return;
  }

  // HTML / Navigation requests: ALWAYS Network-First so users never load stale index.html after a deploy
  const acceptHeader = req.headers.get('accept') || '';
  const isNavigation = req.mode === 'navigate' || url.pathname === '/' || url.pathname === '/index.html' || acceptHeader.includes('text/html');

  if (isNavigation) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', clone)).catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          return cached || new Response('Offline. Please check your internet connection and reload.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        })
    );
    return;
  }

  // Static JS/CSS hashed bundles: Network-First & NEVER cache an HTML fallback as JS/CSS
  if (url.pathname.startsWith('/assets/') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          const ct = networkRes.headers.get('content-type') || '';
          if (networkRes && networkRes.status === 200 && isValidAssetContentType(url.pathname, ct)) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return networkRes;
        })
        .catch(async () => {
          const cached = await caches.match(req);
          if (cached && isValidAssetContentType(url.pathname, cached.headers.get('content-type') || '')) {
            return cached;
          }
          return new Response('', { status: 503, statusText: 'Asset unavailable' });
        })
    );
    return;
  }

  // Other same-origin static files (icons, logo, manifest): Stale-while-revalidate safely
  event.respondWith(
    caches.match(req).then((cachedRes) => {
      const networkPromise = fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
          }
          return networkRes;
        })
        .catch(() => cachedRes || new Response('', { status: 503 }));

      return cachedRes || networkPromise;
    })
  );
});

// Push Event - Handle Server Web Push Notifications (Admin Notifications)
self.addEventListener('push', (event) => {
  let data = { title: 'VishLink Admin Alert', body: 'You have a new notification!' };
  try {
    if (event.data) {
      data = event.data.json();
    }
  } catch {
    if (event.data) {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body || 'New activity recorded on VishLink.',
    icon: data.icon || '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    vibrate: [200, 100, 200, 100, 200],
    data: {
      url: data.url || '/?page=admin',
    },
    actions: [
      { action: 'open', title: 'View Admin Panel' },
      { action: 'close', title: 'Dismiss' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'VishLink Alert', options)
  );
});

// Notification Click Event
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data && event.notification.data.url ? event.notification.data.url : '/?page=admin';

  if (event.action === 'close') return;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url.includes('/?page=admin') || client.url.includes(targetUrl)) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
