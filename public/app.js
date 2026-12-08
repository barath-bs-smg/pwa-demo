const {
  putOutboxInspection,
  getAllOutboxInspections,
  getMeta,
  setMeta,
} = window.FleetDeckDB;

const LAST_SYNC_STORAGE_KEY = 'fleetdeck:lastSyncTime';
const SYNC_TAG = 'sync-inspections';
const SYNC_CHANNEL_NAME = 'fleetdeck-sync';

const state = {
  vessels: [],
  devices: [],
  inspections: [],
  outbox: [],
  referenceCodes: [],
  selectedImo: '',
  selectedDeviceId: '',
  filterSelectedDeviceOnly: false,
  isOnline: navigator.onLine,
  syncing: false,
  stampedGps: null,
};

const els = {
  installedBadge: document.getElementById('installed-badge'),
  networkBadge: document.getElementById('network-badge'),
  outboxBadge: document.getElementById('outbox-badge'),
  lastSyncTime: document.getElementById('last-sync-time'),
  storageBtn: document.getElementById('storage-btn'),
  installBtn: document.getElementById('install-btn'),
  refreshBtn: document.getElementById('refresh-btn'),
  swUpdateBanner: document.getElementById('sw-update-banner'),
  swReloadBtn: document.getElementById('sw-reload-btn'),
  imoSelect: document.getElementById('imo-select'),
  vesselMeta: document.getElementById('vessel-meta'),
  deviceCountBadge: document.getElementById('device-count-badge'),
  deviceList: document.getElementById('device-list'),
  referenceList: document.getElementById('reference-list'),
  selectedDevicePill: document.getElementById('selected-device-pill'),
  inspectionForm: document.getElementById('inspection-form'),
  deviceSelect: document.getElementById('device-select'),
  targetHint: document.getElementById('target-hint'),
  readingUnit: document.getElementById('reading-unit'),
  readingInput: document.getElementById('reading-input'),
  conditionSelect: document.getElementById('condition-select'),
  remarksInput: document.getElementById('remarks-input'),
  gpsBtn: document.getElementById('gps-btn'),
  gpsReadout: document.getElementById('gps-readout'),
  gpsClearBtn: document.getElementById('gps-clear-btn'),
  formFeedback: document.getElementById('form-feedback'),
  filterSelectedDevice: document.getElementById('filter-selected-device'),
  inspectionList: document.getElementById('inspection-list'),
};

function formatDateTime(isoString) {
  if (!isoString) return 'Never';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function updateNetworkIndicator() {
  if (state.syncing) {
    els.networkBadge.textContent = 'Syncing...';
    els.networkBadge.className = 'pill pill-online';
    return;
  }
  const online = state.isOnline;
  els.networkBadge.textContent = online ? 'Online' : 'Offline';
  els.networkBadge.className = `pill ${online ? 'pill-online' : 'pill-offline'}`;
}

/**
 * Real network reachability probe (bypasses Service Worker cache).
 *
 * Why needed? In Chromium, reloading a Service-Worker-controlled page while
 * DevTools Network is set to "Offline" resets `navigator.onLine` to `true`
 * (from the host OS Wi-Fi state) even though network fetches are still blocked!
 * Probing the server also catches real maritime "Lie-Fi" (Wi-Fi up, satellite link down).
 */
async function verifyConnectivity() {
  if (!navigator.onLine) {
    state.isOnline = false;
    updateNetworkIndicator();
    return false;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch('/api/vessels', {
      method: 'GET',
      cache: 'no-store',
      headers: { 'X-Connectivity-Probe': '1' },
      signal: controller.signal,
    });
    state.isOnline = res.ok;
  } catch {
    state.isOnline = false;
  } finally {
    clearTimeout(timeoutId);
  }

  updateNetworkIndicator();
  return state.isOnline;
}

function formatCoordinates(gps) {
  if (!gps || typeof gps.lat !== 'number' || typeof gps.lon !== 'number') return '';
  const latHem = gps.lat >= 0 ? 'N' : 'S';
  const lonHem = gps.lon >= 0 ? 'E' : 'W';
  return `${Math.abs(gps.lat).toFixed(4)}° ${latHem}, ${Math.abs(gps.lon).toFixed(4)}° ${lonHem}`;
}

function syncAppBadge(outboxCount) {
  if (!('setAppBadge' in navigator)) return;
  if (outboxCount > 0) {
    navigator.setAppBadge(outboxCount).catch(() => {});
  } else if ('clearAppBadge' in navigator) {
    navigator.clearAppBadge().catch(() => {});
  }
}

function updateOutboxBadge() {
  const count = state.outbox.length;
  els.outboxBadge.hidden = count === 0;
  els.outboxBadge.textContent = `${count} Queued Offline`;
  syncAppBadge(count);
}

async function persistLastSyncTime(isoString) {
  if (!isoString) return;
  localStorage.setItem(LAST_SYNC_STORAGE_KEY, isoString);
  await setMeta('lastSyncTime', isoString).catch(() => {});
  els.lastSyncTime.textContent = formatDateTime(isoString);
}

async function loadPersistedLastSyncTime() {
  const idbValue = await getMeta('lastSyncTime').catch(() => null);
  const saved = idbValue || localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  els.lastSyncTime.textContent = formatDateTime(saved);
}

function getMergedInspections() {
  const syncedIds = new Set(state.inspections.map((i) => i.clientId));
  const pendingOutbox = state.outbox
    .filter((item) => !syncedIds.has(item.clientId))
    .map((item) => ({ ...item, _queued: true }));
  const synced = state.inspections.map((item) => ({ ...item, _queued: false }));
  return [...pendingOutbox, ...synced];
}

function getDevicesForActiveImo() {
  return state.devices.filter((d) => d.imo === state.selectedImo);
}

function getSelectedDevice() {
  return state.devices.find((d) => d.id === state.selectedDeviceId) || null;
}

function renderVesselSelector() {
  els.imoSelect.innerHTML = state.vessels
    .map((v) => `<option value="${v.imo}">${v.imo} — ${v.name}</option>`)
    .join('');

  if (!state.selectedImo && state.vessels.length > 0) {
    state.selectedImo = state.vessels[0].imo;
  }
  els.imoSelect.value = state.selectedImo;

  const vessel = state.vessels.find((v) => v.imo === state.selectedImo);
  const imoDevices = getDevicesForActiveImo();
  const mergedInspections = getMergedInspections().filter((i) => i.imo === state.selectedImo);

  els.vesselMeta.innerHTML = vessel
    ? `
      <span>Flag: <strong>${vessel.flag}</strong></span>
      <span>Voyage: <strong>${vessel.voyage}</strong></span>
      <span>Devices: <strong>${imoDevices.length}</strong></span>
      <span>Logged Checks: <strong>${mergedInspections.length}</strong></span>
    `
    : '';
}

function renderDevices() {
  const imoDevices = getDevicesForActiveImo();
  const allMerged = getMergedInspections();
  els.deviceCountBadge.textContent = `${imoDevices.length} devices`;

  if (!imoDevices.some((d) => d.id === state.selectedDeviceId)) {
    state.selectedDeviceId = imoDevices[0]?.id || '';
  }

  if (imoDevices.length === 0) {
    els.deviceList.innerHTML = `<div class="empty-state">No devices registered for this IMO.</div>`;
    els.deviceSelect.innerHTML = '';
    return;
  }

  els.deviceList.innerHTML = imoDevices
    .map((device) => {
      const deviceChecks = allMerged.filter((i) => i.deviceId === device.id);
      const queuedForDevice = deviceChecks.filter((i) => i._queued).length;
      const isActive = device.id === state.selectedDeviceId;
      const catClass = device.category === 'Reefer' ? 'badge-reefer' : 'badge-machinery';
      return `
        <button type="button" class="device-card ${isActive ? 'active' : ''}" data-device-id="${device.id}">
          <div class="device-card-top">
            <span class="device-code">${device.code}</span>
            <div>
              ${queuedForDevice > 0 ? `<span class="badge badge-queued">${queuedForDevice} queued</span>` : ''}
              <span class="badge ${catClass}">${device.category}</span>
            </div>
          </div>
          <div class="device-name">${device.name}</div>
          <div class="device-meta">
            <span>${device.location} · Target: <strong>${device.target} ± ${device.tolerance} ${device.unit}</strong></span>
            <span>Inspected: <strong>${deviceChecks.length}x</strong></span>
          </div>
        </button>
      `;
    })
    .join('');

  els.deviceSelect.innerHTML = imoDevices
    .map((d) => `<option value="${d.id}">${d.code} — ${d.name} (${d.category})</option>`)
    .join('');
  els.deviceSelect.value = state.selectedDeviceId;

  updateFormForSelectedDevice();
}

function updateFormForSelectedDevice() {
  const device = getSelectedDevice();
  if (!device) {
    els.selectedDevicePill.textContent = 'No device';
    els.targetHint.textContent = 'Target spec: —';
    els.readingUnit.textContent = '';
    return;
  }

  els.selectedDevicePill.textContent = `${device.code} (${device.category})`;
  els.readingUnit.textContent = device.unit;
  els.targetHint.innerHTML = `Target spec: <strong>${device.target} ${device.unit}</strong> (normal range ${(
    device.target - device.tolerance
  ).toFixed(1)} to ${(device.target + device.tolerance).toFixed(1)} ${device.unit})`;
}

function evaluateConditionFromReading(device, readingValue) {
  if (!device || Number.isNaN(readingValue)) return;
  const diff = Math.abs(readingValue - device.target);
  if (diff > device.tolerance * 1.75) {
    els.conditionSelect.value = 'Alarm';
  } else if (diff > device.tolerance) {
    els.conditionSelect.value = 'Warning';
  } else {
    els.conditionSelect.value = 'OK';
  }
}

function renderInspections() {
  let items = getMergedInspections().filter((i) => i.imo === state.selectedImo);
  if (state.filterSelectedDeviceOnly && state.selectedDeviceId) {
    items = items.filter((i) => i.deviceId === state.selectedDeviceId);
  }

  items.sort((a, b) => new Date(b.inspectedAt).getTime() - new Date(a.inspectedAt).getTime());

  if (items.length === 0) {
    els.inspectionList.innerHTML = `<div class="empty-state">No inspections recorded yet for this selection.</div>`;
    return;
  }

  els.inspectionList.innerHTML = items
    .map((item) => {
      const condClass =
        item.condition === 'Alarm'
          ? 'badge-alarm'
          : item.condition === 'Warning'
          ? 'badge-warning'
          : 'badge-ok';

      const syncBadge = item._queued
        ? `<span class="badge badge-queued">Queued (Offline)</span>`
        : `<span class="badge badge-ok">Synced</span>`;

      const gpsHtml = item.gps
        ? `<span class="gps-tag" title="Ship coordinates at inspection">GPS: ${formatCoordinates(
            item.gps
          )}</span>`
        : '';

      return `
        <article class="inspection-item">
          <div class="inspection-top">
            <div>
              <strong>${item.deviceCode}</strong> · <span>${item.deviceName}</span>
            </div>
            <div>
              <span class="inspection-reading">${item.reading} ${item.unit}</span>
              <span class="badge ${condClass}">${item.condition}</span>
              ${syncBadge}
            </div>
          </div>
          ${item.remarks ? `<p class="inspection-remarks">${item.remarks}</p>` : ''}
          <div class="inspection-time">
            Checked: ${formatDateTime(item.inspectedAt)} ${gpsHtml}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderReferenceCodes() {
  els.referenceList.innerHTML = state.referenceCodes
    .map(
      (c) => `
      <div class="reference-item">
        <strong>${c.code}</strong> <span class="badge">${c.category}</span> — <strong>${c.title}</strong>
        <div>${c.action}</div>
      </div>
    `
    )
    .join('');
}

function renderAll() {
  updateOutboxBadge();
  renderVesselSelector();
  renderDevices();
  renderInspections();
  renderReferenceCodes();
}

async function refreshOutboxState() {
  state.outbox = await getAllOutboxInspections().catch(() => []);
  updateOutboxBadge();
}

async function fetchAllData({ forceNetwork = false } = {}) {
  const reqInit = forceNetwork ? { headers: { 'X-Force-Network': '1' } } : {};

  const [vesselsRes, devicesRes, inspectionsRes, codesRes] = await Promise.all([
    fetch('/api/vessels', reqInit),
    fetch('/api/devices', reqInit),
    fetch('/api/inspections', reqInit),
    fetch('/api/reference-codes'),
  ]);

  if (!vesselsRes.ok || !devicesRes.ok || !inspectionsRes.ok || !codesRes.ok) {
    throw new Error('Failed to load vessel data');
  }

  const [vesselsData, devicesData, inspectionsData, codesData] = await Promise.all([
    vesselsRes.json(),
    devicesRes.json(),
    inspectionsRes.json(),
    codesRes.json(),
  ]);

  const previousDeviceCount = state.devices.length;

  state.vessels = vesselsData.vessels;
  state.devices = devicesData.devices;
  state.inspections = inspectionsData.inspections;
  state.referenceCodes = codesData.codes;
  await refreshOutboxState();

  const servedFromCacheFallback =
    inspectionsRes.headers.get('X-PWA-Source') === 'cache-fallback';
  if (servedFromCacheFallback) {
    state.isOnline = false;
    updateNetworkIndicator();
  }

  if (state.isOnline && !servedFromCacheFallback) {
    await persistLastSyncTime(
      inspectionsData.serverTime || devicesData.serverTime || new Date().toISOString()
    );
  }

  renderAll();
  updateStorageIndicator();
  return { previousDeviceCount, newDeviceCount: state.devices.length };
}

function requestSyncNotificationPermission() {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  Notification.requestPermission().catch(() => {});
}

function showFeedback(message, isError = false) {
  els.formFeedback.textContent = message;
  els.formFeedback.className = isError ? 'form-feedback error' : 'form-feedback';
}

/**
 * Register a Background Sync tag with the Service Worker so queued inspections
 * push automatically as soon as connectivity returns.
 */
async function registerBackgroundSync() {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const registration = await navigator.serviceWorker.ready;
    if ('sync' in registration) {
      await registration.sync.register(SYNC_TAG);
      return true;
    }
  } catch (err) {
    console.warn('Background Sync registration unavailable:', err);
  }
  return false;
}

/**
 * Ask active Service Worker to run bidirectional sync (push IndexedDB outbox + pull new devices).
 * Falls back to direct client sync if no controller is active yet.
 */
async function triggerReconnectSync() {
  const online = await verifyConnectivity();
  if (!online) return;

  await registerBackgroundSync();

  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'RUN_RECONNECT_SYNC', notify: true });
    return;
  }

  // Fallback if SW isn't controlling the page yet
  await fetchAllData({ forceNetwork: true }).catch(() => {});
}

async function queueInspectionOffline(payload, device) {
  await putOutboxInspection(payload);
  await refreshOutboxState();
  const bgSyncRegistered = await registerBackgroundSync();
  renderAll();

  showFeedback(
    bgSyncRegistered
      ? `Saved ${device.code} to IndexedDB outbox — Background Sync ('${SYNC_TAG}') will push when online, then notify you.`
      : `Saved ${device.code} to IndexedDB outbox — it will sync and notify you when back online.`
  );
}

// Listen to Service Worker BroadcastChannel for Background Sync completion
if ('BroadcastChannel' in window) {
  const syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  syncChannel.addEventListener('message', async (event) => {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === 'SYNC_STARTED') {
      state.syncing = true;
      updateNetworkIndicator();
      return;
    }

    if (msg.type === 'SYNC_COMPLETED') {
      state.syncing = false;
      state.isOnline = true;
      updateNetworkIndicator();

      const prevDeviceIds = new Set(state.devices.map((d) => d.id));
      // Read freshly updated caches populated by sw.js
      await fetchAllData();
      if (msg.lastSyncTime) {
        await persistLastSyncTime(msg.lastSyncTime);
      }

      const addedDevices = state.devices.filter((d) => !prevDeviceIds.has(d.id));
      const parts = [];
      if (msg.pushedCount > 0) {
        parts.push(`pushed ${msg.pushedCount} offline inspection(s)`);
      }
      if (addedDevices.length > 0) {
        parts.push(
          `pulled ${addedDevices.length} new device(s): ${addedDevices.map((d) => d.code).join(', ')}`
        );
      } else {
        parts.push('verified latest device catalog');
      }
      showFeedback(`Background Sync complete — ${parts.join(' & ')}.`);
      return;
    }

    if (msg.type === 'SYNC_FAILED') {
      state.syncing = false;
      updateNetworkIndicator();
    }
  });
}

// Network & UI Event Listeners
window.addEventListener('online', async () => {
  const online = await verifyConnectivity();
  if (online) {
    triggerReconnectSync();
  }
});

window.addEventListener('offline', () => {
  state.isOnline = false;
  state.syncing = false;
  updateNetworkIndicator();
});

els.imoSelect.addEventListener('change', (e) => {
  state.selectedImo = e.target.value;
  state.selectedDeviceId = '';
  renderAll();
});

els.deviceList.addEventListener('click', (e) => {
  const card = e.target.closest('[data-device-id]');
  if (!card) return;
  state.selectedDeviceId = card.dataset.deviceId;
  renderDevices();
  renderInspections();
});

els.deviceSelect.addEventListener('change', (e) => {
  state.selectedDeviceId = e.target.value;
  renderDevices();
  renderInspections();
});

els.readingInput.addEventListener('input', () => {
  const device = getSelectedDevice();
  evaluateConditionFromReading(device, Number(els.readingInput.value));
});

els.filterSelectedDevice.addEventListener('change', (e) => {
  state.filterSelectedDeviceOnly = e.target.checked;
  renderInspections();
});

els.refreshBtn.addEventListener('click', async () => {
  const online = await verifyConnectivity();
  if (!online) {
    await fetchAllData();
    showFeedback('Offline mode — showing cached devices & IndexedDB queued inspections.');
    return;
  }
  try {
    showFeedback('Syncing outbox & pulling latest vessel devices...');
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'RUN_RECONNECT_SYNC' });
    } else {
      await fetchAllData({ forceNetwork: true });
      showFeedback('Synced latest devices and inspections.');
    }
  } catch (err) {
    showFeedback(`Sync failed: ${err.message}`, true);
  }
});

els.inspectionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const device = getSelectedDevice();
  if (!device) return;

  requestSyncNotificationPermission();

  const payload = {
    clientId: crypto.randomUUID(),
    imo: state.selectedImo,
    deviceId: device.id,
    deviceCode: device.code,
    deviceName: device.name,
    category: device.category,
    reading: Number(els.readingInput.value),
    unit: device.unit,
    condition: els.conditionSelect.value,
    remarks: els.remarksInput.value.trim(),
    gps: state.stampedGps ? { ...state.stampedGps } : null,
    inspectedAt: new Date().toISOString(),
  };

  els.readingInput.value = '';
  els.remarksInput.value = '';
  clearStampedGps();

  // Offline-first: immediately store in IndexedDB outbox when offline
  if (!state.isOnline) {
    await queueInspectionOffline(payload, device);
    return;
  }

  try {
    const res = await fetch('/api/inspections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    state.inspections.unshift(data.inspection);
    await persistLastSyncTime(data.serverTime);
    showFeedback(`Saved & synced inspection for ${device.code}.`);
    renderAll();
  } catch (err) {
    // Graceful fallback if network drops mid-request!
    state.isOnline = false;
    updateNetworkIndicator();
    await queueInspectionOffline(payload, device);
  }
});

// Stage 2: PWA Installability & Manifest Shortcuts
let deferredInstallPrompt = null;

function updateStandaloneBadge() {
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  els.installedBadge.hidden = !isStandalone;
  if (isStandalone) {
    els.installBtn.hidden = true;
  }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  els.installBtn.hidden = false;
});

els.installBtn.addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const { outcome } = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  els.installBtn.hidden = true;
  if (outcome === 'accepted') {
    showFeedback('Installing FleetDeck Check as a standalone app...');
  }
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  els.installBtn.hidden = true;
  updateStandaloneBadge();
  showFeedback('App installed! Try right-clicking its Dock/Taskbar icon for quick shortcuts.');
});

window.matchMedia('(display-mode: standalone)').addEventListener('change', updateStandaloneBadge);

function applyManifestShortcutParams() {
  const params = new URLSearchParams(window.location.search);
  const requestedImo = params.get('imo');
  const shortcut = params.get('shortcut');

  if (requestedImo && state.vessels.some((v) => v.imo === requestedImo)) {
    state.selectedImo = requestedImo;
    state.selectedDeviceId = '';
    renderAll();
    showFeedback(`Switched to ${requestedImo} via app shortcut.`);
  }

  if (shortcut === 'alarm') {
    els.conditionSelect.value = 'Alarm';
    els.readingInput.focus();
    showFeedback('Shortcut active: Condition pre-set to Alarm — enter measured reading.');
  }
}

// Stage 3 + 4: Module Service Worker Registration & Controlled Version Updates
let waitingWorker = null;

function promptServiceWorkerUpdate(worker) {
  waitingWorker = worker;
  els.swUpdateBanner.hidden = false;
}

els.swReloadBtn.addEventListener('click', () => {
  if (!waitingWorker) return;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
});

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const hadController = Boolean(navigator.serviceWorker.controller);
  let refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      fetchAllData().catch(() => {});
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      updateViaCache: 'none',
    });
    registration.update().catch(() => {});

    if (registration.waiting) {
      promptServiceWorkerUpdate(registration.waiting);
    }

    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing;
      if (!newWorker) return;

      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
          promptServiceWorkerUpdate(newWorker);
        }
      });
    });
  } catch (err) {
    console.error('Service Worker registration failed:', err);
  }
}

// Stage 5: Platform & Hardware APIs (Storage Manager + Geolocation + App Badging)
function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function updateStorageIndicator() {
  if (!navigator.storage || !navigator.storage.estimate) {
    els.storageBtn.hidden = true;
    return;
  }
  try {
    const [{ usage = 0 }, persisted] = await Promise.all([
      navigator.storage.estimate(),
      navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false),
    ]);
    const modeLabel = persisted ? 'Persistent' : 'Best-Effort';
    els.storageBtn.textContent = `Storage: ${formatBytes(usage)} (${modeLabel})`;
  } catch (err) {
    // Ignore storage estimate failure
  }
}

els.storageBtn.addEventListener('click', async () => {
  if (!navigator.storage || !navigator.storage.persist) return;
  const granted = await navigator.storage.persist();
  await updateStorageIndicator();
  showFeedback(
    granted
      ? 'Persistent Storage granted — browser will protect CacheStorage & IndexedDB from auto-eviction.'
      : 'Storage remains Best-Effort (Chrome grants persistence automatically once the PWA is installed or frequently used).'
  );
});

function renderStampedGps() {
  if (!state.stampedGps) {
    els.gpsReadout.textContent = 'No GPS stamped';
    els.gpsReadout.className = 'gps-readout';
    els.gpsClearBtn.hidden = true;
    return;
  }
  els.gpsReadout.textContent = formatCoordinates(state.stampedGps);
  els.gpsReadout.className = 'gps-readout active';
  els.gpsClearBtn.hidden = false;
}

function clearStampedGps() {
  state.stampedGps = null;
  renderStampedGps();
}

els.gpsClearBtn.addEventListener('click', clearStampedGps);

els.gpsBtn.addEventListener('click', () => {
  if (!('geolocation' in navigator)) {
    showFeedback('Geolocation API is not supported in this browser.', true);
    return;
  }
  els.gpsBtn.disabled = true;
  els.gpsReadout.textContent = 'Acquiring ship GPS...';

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      els.gpsBtn.disabled = false;
      state.stampedGps = {
        lat: Number(pos.coords.latitude.toFixed(5)),
        lon: Number(pos.coords.longitude.toFixed(5)),
      };
      renderStampedGps();
      showFeedback(`Stamped ship coordinates: ${formatCoordinates(state.stampedGps)}`);
    },
    (err) => {
      els.gpsBtn.disabled = false;
      renderStampedGps();
      const hint =
        err.code === 1
          ? 'Allow Location permission for localhost:3000 in the address bar icon, then click Stamp Ship GPS again.'
          : 'Tip: set a location in DevTools -> More tools -> Sensors.';
      showFeedback(`GPS unavailable (${err.message}). ${hint}`, true);
    },
    // maximumAge: 0 ensures switching cities in DevTools -> Sensors updates immediately on click
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 0 }
  );
});

// Initialize Stage 1–5
updateNetworkIndicator();
verifyConnectivity();
updateStandaloneBadge();
loadPersistedLastSyncTime();
updateStorageIndicator();
registerServiceWorker();
refreshOutboxState().then(() => {
  fetchAllData()
    .then(async () => {
      applyManifestShortcutParams();
      // If user reopened the app online while items were still queued in IndexedDB, sync them!
      if (state.outbox.length > 0 && (await verifyConnectivity())) {
        triggerReconnectSync();
      }
    })
    .catch((err) => {
      showFeedback(`Unable to load data: ${err.message}`, true);
    });
});
