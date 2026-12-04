## Approach

Keep the web UI intentionally minimal (~15% of effort) using semantic HTML, clean CSS variables, and readable Vanilla ES modules—zero bundlers, zero frameworks, zero npm runtime dependencies—so **every PWA mechanism is 100% transparent** in source code and Chrome DevTools.

Implement the project in **5 incremental stages**, pausing or verifying at each stage so the developer can experiment in DevTools (`Application` → `Manifest`, `Service Workers`, `Cache Storage`, `IndexedDB`, `Background Sync`, and `Network` → `Offline` + `Sensors`).

## Architecture

```text
pwa/
├── package.json            # npm start -> node server.js (zero dependencies)
├── server.js               # Node built-in HTTP/HTTPS server on port 3000
├── data/
│   └── db.json             # Re-read on every request so live edits work during offline demos!
└── public/
    ├── index.html          # Single-page maritime UI (header strip, IMO/device panel, form, history)
    ├── styles.css          # Compact maritime industrial styling
    ├── app.js              # UI state, API client, online/offline + Last Sync orchestration
    ├── db.js               # (Stage 4) Raw IndexedDB wrapper for 'outbox' + metadata
    ├── manifest.json       # (Stage 2) Installable PWA metadata, icons, shortcuts
    ├── sw.js               # (Stage 3-4) Lifecycle, 3 caching strategies, Background Sync + BroadcastChannel
    └── icons/              # (Stage 2) App icons (192x192, 512x512 PNG + SVG)
```

### Live-Editable `data/db.json` Trick for Demos
`server.js` reads `data/db.json` directly from disk on each `GET` request and writes atomically on `POST`. This means **during a live demo**, while Chrome DevTools is set to `Offline`, you can open `data/db.json` in Cursor, paste or duplicate a device under an IMO, save the file, and toggle Chrome back `Online`—watch your offline inspections push up *and* the brand-new device automatically appear in the UI!

## Data & API Design

### Data Entities (`data/db.json`)
- **`vessels`**: `[{ imo: "IMO 9839179", name: "MV Pacific Reefer", flag: "SG" }, ...]` (3 vessels)
- **`devices`**:
  - Hybrid catalog per IMO:
    - `category: "Reefer"` — e.g., `MAEU-482910 (Frozen Tuna Bay 04)` · target `-20.0`, unit `°C`, tolerance `±2.0`
    - `category: "Machinery"` — e.g., `AUX-GEN-01 (Starboard Aux Generator)` · target `60.0`, unit `Hz`, tolerance `±1.5`, or `BILGE-PMP-02 (Engine Room Bilge Pump)` · target `4.5`, unit `bar`
- **`inspections`**:
  - `{ id, clientId, imo, deviceId, deviceName, category, reading, unit, condition, remarks, gps: { lat, lon } | null, inspectedAt, syncedAt }`
  - `clientId` ensures **idempotent Background Sync** (if a sync retries, the server deduplicates by `clientId`).
- **`referenceCodes`**:
  - Static reefer/machinery fault lookup (`E01 Compressor High Press`, `E07 Return Air Sensor Fault`, `M12 Bilge High Level`, etc.).

### REST Endpoints (`server.js` on Port `3000`)
- `GET /api/vessels` → predefined IMO list (*Stale-While-Revalidate* in SW)
- `GET /api/devices` → all devices across IMOs, with `?imo=` optional filter; frontend caches full `/api/devices` so switching IMOs offline works seamlessly (*Stale-While-Revalidate* in SW, plus explicit network refresh `cache: 'reload'` or cache-update on reconnect!)
- `GET /api/inspections` → all server-recorded inspections (*Network-First* in SW)
- `POST /api/inspections` → create single inspection (when online)
- `POST /api/inspections/sync` → batch upsert queued offline inspections (`{ inspections: [...] }`) returning `{ synced, serverTime, devices, inspections }` or triggering client pull
- `POST /api/devices` → optional helper endpoint to add a new device via `curl` in addition to editing `data/db.json`
- `GET /api/reference-codes` → static fault codes (*Cache-First* in SW)

### Bidirectional Reconnect Flow (Stage 4)
1. **While Offline:**
   - User submits inspection → `POST` fails or `navigator.onLine === false` → saved to `IndexedDB` store `outbox` with `syncStatus: 'queued'`.
   - UI merges cached/server inspections + `IndexedDB` `outbox` records so user immediately sees all repeated inspections with `Queued (Offline)` pill.
   - App updates `navigator.setAppBadge(outboxCount)` (Stage 5) and registers `registration.sync.register('sync-inspections')`.
2. **When Connection Returns (`sync` event in `sw.js` + `window.addEventListener('online')` fallback):**
   - `sw.js` reads all items from `IndexedDB` `outbox`, sends `POST /api/inspections/sync`, and deletes synced items from `outbox`.
   - `sw.js` then proactively fetches fresh `/api/vessels`, `/api/devices`, and `/api/inspections` from the network (`fetch(..., { cache: 'no-store' })`), writes the fresh responses into the SW runtime caches, stores `lastSyncTime` in `IndexedDB` meta store (or broadcasts it), and posts a `{ type: 'SYNC_COMPLETED', lastSyncTime }` message via `BroadcastChannel('pwa-sync')`.
   - Open tab receives `SYNC_COMPLETED`, reloads state from the newly refreshed endpoints, flips all `Queued` badges to `Synced`, renders any **newly added devices**, clears the Dock badge, and updates the **Last Sync Time** header!

## Incremental Learning Progression

1. **Stage 1 (Baseline):** Build `server.js`, `data/db.json`, and `public/` (`index.html`, `styles.css`, `app.js`). Verify online behavior—and verify that going offline + refreshing breaks the app (proving why PWA is needed).
2. **Stage 2 (Installability):** Add `manifest.json`, generated icons, `beforeinstallprompt` button, and Dock shortcuts (`?shortcut=alarm`).
3. **Stage 3 (Service Worker & Caching):** Add `sw.js` with versioned `STATIC_CACHE` + `API_CACHE`, 3 distinct caching strategies, and SW update banner. Verify full app + IMO switching works offline across page reloads.
4. **Stage 4 (IndexedDB + Background Sync + Pull):** Add `db.js` (`IndexedDB` `outbox` + `meta`), wire offline form queueing, `SyncManager` in `sw.js` + `online` fallback, fresh `/api/devices` pull on reconnect, and persisted `Last Sync Time`.
5. **Stage 5 (Device & Platform APIs):** Add `App Badging` (`setAppBadge`/`clearAppBadge`), `Storage Manager` (`persist`/`estimate`), and `Geolocation` (`Stamp GPS` button).

## Risks & Tradeoffs

- **Browser support for Background Sync (`SyncManager`):** Supported natively in Chromium browsers (Chrome, Edge, Brave). Safari/Firefox do not implement `SyncManager`, so adding a clean `window.addEventListener('online', ...)` fallback ensures reconnect sync works everywhere while still showcasing real Service Worker `onsync` in Chrome DevTools.
- **Caching `/api/devices` as a single collection vs. per-IMO query URLs:** Fetching and caching `/api/devices` once (and filtering by selected IMO in memory on the client) means even if the user only viewed IMO #1 while online, switching to IMO #2 and IMO #3 while completely offline works out of the box!
