/**
 * Stage 3 + Stage 4: Hand-Written ES Module Service Worker
 *
 * - Multi-strategy caching (Cache-First, Stale-While-Revalidate, Network-First)
 * - Background Sync ('sync-inspections'):
 *     1. Pushes queued offline inspections from IndexedDB 'outbox' -> POST /api/inspections/sync
 *     2. Pulls fresh /api/vessels, /api/devices, and /api/inspections into API_CACHE
 *     3. Persists lastSyncTime in IndexedDB 'meta' and notifies UI via BroadcastChannel
 */
importScripts('/db.js');
const {
  getAllOutboxInspections,
  deleteOutboxInspections,
  getOutboxCount,
  setMeta,
} = self.FleetDeckDB;

const SW_VERSION = 'v3';
const SHELL_CACHE = `fleetdeck-shell-${SW_VERSION}`;
const API_CACHE = `fleetdeck-api-${SW_VERSION}`;
const SYNC_TAG = 'sync-inspections';
const SYNC_CHANNEL_NAME = 'fleetdeck-sync';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/db.js',
  '/manifest.json',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

function broadcastSyncEvent(payload) {
  if ('BroadcastChannel' in self) {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage(payload);
    channel.close();
  }
}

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

// Deduplicated bidirectional sync mutex so 'sync' event + 'online' fallback never double-run
let activeSyncPromise = null;

async function performBidirectionalSync(triggerSource = 'sync') {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    console.log(`[SW ${SW_VERSION}] Starting bidirectional sync (source: ${triggerSource})...`);
    broadcastSyncEvent({ type: 'SYNC_STARTED', source: triggerSource });

    let pushedCount = 0;
    let latestServerTime = new Date().toISOString();

    // Step A: PUSH queued offline inspections from IndexedDB outbox -> server
    const queuedItems = await getAllOutboxInspections();
    if (queuedItems.length > 0) {
      console.log(`[SW ${SW_VERSION}] Pushing ${queuedItems.length} queued inspection(s) to /api/inspections/sync...`);
      const syncRes = await fetch('/api/inspections/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inspections: queuedItems }),
      });

      if (!syncRes.ok) {
        throw new Error(`Batch sync failed with HTTP ${syncRes.status}`);
      }

      const syncData = await syncRes.json();
      pushedCount = queuedItems.length;
      latestServerTime = syncData.serverTime || latestServerTime;

      await deleteOutboxInspections(queuedItems.map((i) => i.clientId));
      console.log(`[SW ${SW_VERSION}] Cleared ${pushedCount} synced item(s) from IndexedDB outbox.`);
    }

    // Step B: PULL fresh vessel list, device catalog (picks up newly added devices!), and inspections into API_CACHE
    const apiCache = await caches.open(API_CACHE);
    const endpointsToRefresh = ['/api/vessels', '/api/devices', '/api/inspections'];

    await Promise.all(
      endpointsToRefresh.map(async (endpoint) => {
        const freshRes = await fetch(endpoint, { cache: 'no-store' });
        if (!freshRes.ok) {
          throw new Error(`Failed to refresh ${endpoint}`);
        }
        const cloneForJson = freshRes.clone();
        const data = await cloneForJson.json();
        if (data.serverTime) {
          latestServerTime = data.serverTime;
        }
        const cacheKey = `${self.location.origin}${endpoint}`;
        await apiCache.put(cacheKey, freshRes);
      })
    );

    await setMeta('lastSyncTime', latestServerTime);

    // Stage 5: Update/clear OS Dock/Taskbar App Badge directly from Service Worker!
    if (self.navigator && 'setAppBadge' in self.navigator) {
      const remaining = await getOutboxCount().catch(() => 0);
      if (remaining > 0) {
        await self.navigator.setAppBadge(remaining).catch(() => {});
      } else if ('clearAppBadge' in self.navigator) {
        await self.navigator.clearAppBadge().catch(() => {});
      }
    }

    console.log(
      `[SW ${SW_VERSION}] Bidirectional sync complete (pushed ${pushedCount}, refreshed devices & inspections).`
    );

    broadcastSyncEvent({
      type: 'SYNC_COMPLETED',
      pushedCount,
      lastSyncTime: latestServerTime,
    });
  })()
    .catch((err) => {
      console.warn(`[SW ${SW_VERSION}] Sync deferred (still offline or server unreachable):`, err.message);
      broadcastSyncEvent({ type: 'SYNC_FAILED', error: err.message });
      throw err;
    })
    .finally(() => {
      activeSyncPromise = null;
    });

  return activeSyncPromise;
}

// 4. BACKGROUND SYNC — Triggered automatically by the browser when connectivity returns
self.addEventListener('sync', (event) => {
  if (event.tag === SYNC_TAG) {
    event.waitUntil(performBidirectionalSync('BackgroundSync'));
  }
});

// Message listener: controlled SKIP_WAITING updates + reconnect sync trigger fallback
self.addEventListener('message', (event) => {
  if (!event.data) return;

  if (event.data.type === 'SKIP_WAITING') {
    console.log(`[SW ${SW_VERSION}] Received SKIP_WAITING — activating new worker`);
    self.skipWaiting();
    return;
  }

  if (event.data.type === 'RUN_RECONNECT_SYNC') {
    event.waitUntil(performBidirectionalSync('OnlineEvent').catch(() => {}));
  }
});

function normalizedCacheKey(request) {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}${url.search}`;
}

/**
 * Strategy 1: Cache-First (falling back to Network)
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
 */
async function staleWhileRevalidate(request, cacheName, event) {
  const cache = await caches.open(cacheName);
  const key = normalizedCacheKey(request);
  const forceNetwork = request.headers.get('X-Force-Network') === '1';

  const networkFetchPromise = fetch(request, { cache: 'no-store' }).then(
    async (networkResponse) => {
      if (networkResponse.ok) {
        await cache.put(key, networkResponse.clone());
      }
      return networkResponse;
    }
  );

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
    console.log(
      `[SW ${SW_VERSION}] SWR Cache HIT (revalidating in background): ${new URL(request.url).pathname}`
    );
    event.waitUntil(networkFetchPromise.catch(() => {}));
    return cached;
  }

  console.log(`[SW ${SW_VERSION}] SWR Cache MISS -> Network: ${new URL(request.url).pathname}`);
  return networkFetchPromise;
}

/**
 * Strategy 3: Network-First (falling back to Cache)
 */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const key = normalizedCacheKey(request);

  try {
    const networkResponse = await fetch(request, { cache: 'no-store' });
    if (networkResponse.ok) {
      console.log(`[SW ${SW_VERSION}] Network-First LIVE: ${new URL(request.url).pathname}`);
      await cache.put(key, networkResponse.clone());
    }
    return networkResponse;
  } catch (err) {
    console.log(
      `[SW ${SW_VERSION}] Network-First OFFLINE -> Cache Fallback: ${new URL(request.url).pathname}`
    );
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

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cachedIndex = (await cache.match('/index.html')) || (await cache.match('/'));
        if (cachedIndex) {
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

  event.respondWith(cacheFirst(request, SHELL_CACHE));
});
