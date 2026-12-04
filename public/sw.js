/**
 * Stage 3: Hand-Written Service Worker
 *
 * Bump SW_VERSION (e.g. 'v1' -> 'v2') while the app is open in Chrome to test
 * the Service Worker update lifecycle ("New version available -> Reload & Update")
 * and automatic cleanup of old versioned caches on activate!
 */
const SW_VERSION = 'v1';
const SHELL_CACHE = `fleetdeck-shell-${SW_VERSION}`;
const API_CACHE = `fleetdeck-api-${SW_VERSION}`;

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

// 1. INSTALL — Pre-cache the static App Shell
self.addEventListener('install', (event) => {
  console.log(`[SW ${SW_VERSION}] Installing & pre-caching App Shell...`);
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL_ASSETS))
  );
});

// 2. ACTIVATE — Purge obsolete caches from older SW_VERSIONs & claim clients
self.addEventListener('activate', (event) => {
  console.log(`[SW ${SW_VERSION}] Activating & cleaning old caches...`);
  const allowedCaches = new Set([SHELL_CACHE, API_CACHE]);

  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (!allowedCaches.has(key)) {
            console.log(`[SW ${SW_VERSION}] Deleting outdated cache: ${key}`);
            return caches.delete(key);
          }
          return undefined;
        })
      );
      await self.clients.claim();
    })()
  );
});

// Allow the UI banner ("Reload & Update") to promote a waiting Service Worker
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    console.log(`[SW ${SW_VERSION}] Received SKIP_WAITING — activating new worker`);
    self.skipWaiting();
  }
});

function normalizedCacheKey(request) {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}${url.search}`;
}

/**
 * Strategy 1: Cache-First (falling back to Network)
 * Ideal for immutable/rarely-changing assets: App Shell & Fault Reference Codes.
 */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = normalizedCacheKey(request);
  const cached = await cache.match(key);
  if (cached) {
    console.log(`[SW ${SW_VERSION}] Cache-First HIT: ${new URL(request.url).pathname}`);
    return cached;
  }

  console.log(`[SW ${SW_VERSION}] Cache-First MISS -> Network: ${new URL(request.url).pathname}`);
  const networkResponse = await fetch(request);
  if (networkResponse.ok) {
    await cache.put(key, networkResponse.clone());
  }
  return networkResponse;
}

/**
 * Strategy 2: Stale-While-Revalidate
 * Ideal for IMO Vessel & Device catalogs: responds immediately from cache for instant
 * offline/online rendering, while refreshing the cache in the background.
 * Supports X-Force-Network: 1 when user explicitly clicks "Sync / Refresh".
 */
async function staleWhileRevalidate(request, cacheName, event) {
  const cache = await caches.open(cacheName);
  const key = normalizedCacheKey(request);
  const forceNetwork = request.headers.get('X-Force-Network') === '1';

  const networkFetchPromise = fetch(request)
    .then(async (networkResponse) => {
      if (networkResponse.ok) {
        await cache.put(key, networkResponse.clone());
      }
      return networkResponse;
    });

  if (forceNetwork) {
    try {
      console.log(`[SW ${SW_VERSION}] SWR (Forced Refresh -> Network): ${new URL(request.url).pathname}`);
      return await networkFetchPromise;
    } catch (err) {
      const fallback = await cache.match(key);
      if (fallback) return fallback;
      throw err;
    }
  }

  const cached = await cache.match(key);
  if (cached) {
    console.log(`[SW ${SW_VERSION}] SWR Cache HIT (revalidating in background): ${new URL(request.url).pathname}`);
    event.waitUntil(networkFetchPromise.catch(() => {}));
    return cached;
  }

  console.log(`[SW ${SW_VERSION}] SWR Cache MISS -> Network: ${new URL(request.url).pathname}`);
  return networkFetchPromise;
}

/**
 * Strategy 3: Network-First (falling back to Cache)
 * Ideal for live Inspection History: always shows fresh server records when online,
 * and seamlessly falls back to the last cached snapshot when offline.
 */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = normalizedCacheKey(request);

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      console.log(`[SW ${SW_VERSION}] Network-First LIVE: ${new URL(request.url).pathname}`);
      await cache.put(key, networkResponse.clone());
    }
    return networkResponse;
  } catch (err) {
    console.log(`[SW ${SW_VERSION}] Network-First OFFLINE -> Cache Fallback: ${new URL(request.url).pathname}`);
    const cached = await cache.match(key);
    if (cached) return cached;
    throw err;
  }
}

// 3. FETCH — Route requests to the appropriate caching strategy
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // HTML Document navigations (including shortcut query params like /?shortcut=alarm)
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cachedIndex = (await cache.match('/index.html')) || (await cache.match('/'));
        if (cachedIndex) {
          // Refresh index.html in background if online, return cached shell immediately
          event.waitUntil(
            fetch('/index.html')
              .then((res) => (res.ok ? cache.put('/index.html', res) : undefined))
              .catch(() => {})
          );
          return cachedIndex;
        }
        return fetch(request);
      })()
    );
    return;
  }

  // API Routes — 3 distinct strategies
  if (url.pathname === '/api/reference-codes') {
    event.respondWith(cacheFirst(request, API_CACHE));
    return;
  }

  if (url.pathname === '/api/vessels' || url.pathname === '/api/devices') {
    event.respondWith(staleWhileRevalidate(request, API_CACHE, event));
    return;
  }

  if (url.pathname === '/api/inspections') {
    event.respondWith(networkFirst(request, API_CACHE));
    return;
  }

  // Static App Shell assets (CSS, JS, Manifest, Icons) -> Cache-First
  event.respondWith(cacheFirst(request, SHELL_CACHE));
});
