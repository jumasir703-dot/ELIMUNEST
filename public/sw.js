// Hardened kill-switch service worker:
// 1. Explicitly bypasses cache (NetworkOnly) for all /api/* and /ws requests so private data is never cached.
// 2. Clears any legacy caches and unregisters older service worker registrations cleanly.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  try {
    const url = new URL(event.request.url);
    if (
      url.pathname.startsWith('/api/') ||
      url.pathname === '/api' ||
      url.pathname.startsWith('/ws') ||
      event.request.method !== 'GET'
    ) {
      // Strictly network-only: never read from or write to Cache Storage for authenticated or API traffic.
      return;
    }
  } catch {
    return;
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .then(() => self.registration.unregister())
  );
});
