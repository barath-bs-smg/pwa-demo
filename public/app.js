const LAST_SYNC_STORAGE_KEY = 'fleetdeck:lastSyncTime';

const state = {
  vessels: [],
  devices: [],
  inspections: [],
  referenceCodes: [],
  selectedImo: '',
  selectedDeviceId: '',
  filterSelectedDeviceOnly: false,
};

const els = {
  installedBadge: document.getElementById('installed-badge'),
  networkBadge: document.getElementById('network-badge'),
  lastSyncTime: document.getElementById('last-sync-time'),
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
  formFeedback: document.getElementById('form-feedback'),
  filterSelectedDevice: document.getElementById('filter-selected-device'),
  inspectionList: document.getElementById('inspection-list'),
};

function formatDateTime(isoString) {
  if (!isoString) return 'Never';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function updateNetworkIndicator() {
  const online = navigator.onLine;
  els.networkBadge.textContent = online ? 'Online' : 'Offline';
  els.networkBadge.className = `pill ${online ? 'pill-online' : 'pill-offline'}`;
}

function setLastSyncTime(isoString) {
  localStorage.setItem(LAST_SYNC_STORAGE_KEY, isoString);
  els.lastSyncTime.textContent = formatDateTime(isoString);
}

function loadPersistedLastSyncTime() {
  const saved = localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  els.lastSyncTime.textContent = formatDateTime(saved);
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
  const imoInspections = state.inspections.filter((i) => i.imo === state.selectedImo);

  els.vesselMeta.innerHTML = vessel
    ? `
      <span>Flag: <strong>${vessel.flag}</strong></span>
      <span>Voyage: <strong>${vessel.voyage}</strong></span>
      <span>Devices: <strong>${imoDevices.length}</strong></span>
      <span>Logged Checks: <strong>${imoInspections.length}</strong></span>
    `
    : '';
}

function renderDevices() {
  const imoDevices = getDevicesForActiveImo();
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
      const count = state.inspections.filter((i) => i.deviceId === device.id).length;
      const isActive = device.id === state.selectedDeviceId;
      const catClass = device.category === 'Reefer' ? 'badge-reefer' : 'badge-machinery';
      return `
        <button type="button" class="device-card ${isActive ? 'active' : ''}" data-device-id="${device.id}">
          <div class="device-card-top">
            <span class="device-code">${device.code}</span>
            <span class="badge ${catClass}">${device.category}</span>
          </div>
          <div class="device-name">${device.name}</div>
          <div class="device-meta">
            <span>${device.location} · Target: <strong>${device.target} ± ${device.tolerance} ${device.unit}</strong></span>
            <span>Inspected: <strong>${count}x</strong></span>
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
  let items = state.inspections.filter((i) => i.imo === state.selectedImo);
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

      return `
        <article class="inspection-item">
          <div class="inspection-top">
            <div>
              <strong>${item.deviceCode}</strong> · <span>${item.deviceName}</span>
            </div>
            <div>
              <span class="inspection-reading">${item.reading} ${item.unit}</span>
              <span class="badge ${condClass}">${item.condition}</span>
              <span class="badge badge-ok">Synced</span>
            </div>
          </div>
          ${item.remarks ? `<p class="inspection-remarks">${item.remarks}</p>` : ''}
          <div class="inspection-time">
            Checked: ${formatDateTime(item.inspectedAt)}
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
  renderVesselSelector();
  renderDevices();
  renderInspections();
  renderReferenceCodes();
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

  state.vessels = vesselsData.vessels;
  state.devices = devicesData.devices;
  state.inspections = inspectionsData.inspections;
  state.referenceCodes = codesData.codes;

  // Only update Last Sync Time when actually online (when offline, preserve the last online sync timestamp)
  if (navigator.onLine) {
    setLastSyncTime(inspectionsData.serverTime || devicesData.serverTime || new Date().toISOString());
  }

  renderAll();
}

function showFeedback(message, isError = false) {
  els.formFeedback.textContent = message;
  els.formFeedback.className = isError ? 'form-feedback error' : 'form-feedback';
}

// Event Listeners
window.addEventListener('online', updateNetworkIndicator);
window.addEventListener('offline', updateNetworkIndicator);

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
  if (!navigator.onLine) {
    await fetchAllData();
    showFeedback('Offline mode — displaying cached vessel & device catalog from Last Sync.');
    return;
  }
  try {
    showFeedback('Syncing vessel & device catalog with server...');
    await fetchAllData({ forceNetwork: true });
    showFeedback('Synced latest devices and inspections.');
  } catch (err) {
    showFeedback(`Sync failed: ${err.message}`, true);
  }
});

els.inspectionForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const device = getSelectedDevice();
  if (!device) return;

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
    inspectedAt: new Date().toISOString(),
  };

  try {
    const res = await fetch('/api/inspections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    state.inspections.unshift(data.inspection);
    setLastSyncTime(data.serverTime);
    els.readingInput.value = '';
    els.remarksInput.value = '';
    showFeedback(`Saved inspection for ${device.code}.`);
    renderAll();
  } catch (err) {
    showFeedback(
      `Failed to save while offline — Stage 4 will queue this into IndexedDB & Background Sync!`,
      true
    );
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
  // Prevent mini-infobar on mobile and stash the event for our custom Install App button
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

// Stage 3: Service Worker Registration & Controlled Version Updates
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
      // First-time SW activation via clients.claim(): warm API_CACHE through the newly active SW!
      fetchAllData().catch(() => {});
      return;
    }
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  try {
    const registration = await navigator.serviceWorker.register('/sw.js');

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

// Initialize Stage 1 + Stage 2 + Stage 3
updateNetworkIndicator();
updateStandaloneBadge();
loadPersistedLastSyncTime();
registerServiceWorker();
fetchAllData()
  .then(() => {
    applyManifestShortcutParams();
  })
  .catch((err) => {
    showFeedback(`Unable to load data: ${err.message}`, true);
  });
