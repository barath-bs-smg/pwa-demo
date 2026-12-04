## 1. Stage 1 — Baseline Maritime App & Zero-Config Server (Port 3000)

- [x] 1.1 Create `package.json` and `data/db.json` seeded with 3 IMO vessels, hybrid devices per IMO (Reefer units + Shipboard machinery), sample inspections, and static fault reference codes
- [x] 1.2 Implement zero-dependency `server.js` on port `3000` (HTTP default + auto HTTPS if local certs exist) serving `public/` and REST endpoints (`GET /api/vessels`, `GET /api/devices`, `POST /api/devices`, `GET /api/inspections`, `POST /api/inspections`, `POST /api/inspections/sync`, `GET /api/reference-codes`)
- [x] 1.3 Build minimal maritime UI (`public/index.html`, `public/styles.css`, `public/app.js`) with Online/Offline status pill, Last Sync Time label, IMO selector, device cards, repeatable inspection form, chronological inspection log, and fault reference drawer
- [x] 1.4 Verify Stage 1 baseline on `http://localhost:3000` and demonstrate what happens when going offline without a PWA

## 2. Stage 2 — Web App Manifest & Installability UX

- [x] 2.1 Generate maritime app icons (`public/icons/icon.svg`, `icon-192.png`, `icon-512.png`) and create `public/manifest.json` with standalone display, theme colors, and app shortcuts
- [x] 2.2 Wire manifest metadata in `public/index.html` and implement `beforeinstallprompt` / `appinstalled` + shortcut query parameter handling in `public/app.js`
- [x] 2.3 Verify Stage 2 in Chrome DevTools (`Application -> Manifest`) and test standalone installation

## 3. Stage 3 — Service Worker Lifecycle & Multi-Strategy Caching

- [ ] 3.1 Implement `public/sw.js` with `install` (App Shell pre-caching), `activate` (old version cache cleanup + `clients.claim()`), and message handler for controlled `skipWaiting()` updates
- [ ] 3.2 Implement 3 explicit fetch caching strategies in `public/sw.js`: **Cache-First** (App Shell + `/api/reference-codes`), **Stale-While-Revalidate** (`/api/vessels`, `/api/devices`), and **Network-First** (`/api/inspections`)
- [ ] 3.3 Register `sw.js` in `public/app.js` and add the non-intrusive *"New app version available — Reload"* banner on Service Worker updates
- [ ] 3.4 Verify Stage 3 offline reload, IMO switching while offline, and cache inspection in DevTools (`Application -> Service Workers & Cache Storage`)

## 4. Stage 4 — IndexedDB Outbox, Background Sync & Device List Pull

- [ ] 4.1 Create `public/db.js` (raw `IndexedDB` helper with `outbox` store for offline inspections and `meta` store for persisted `lastSyncTime`)
- [ ] 4.2 Update `public/app.js` so offline (or failed-network) inspection submissions queue into `IndexedDB`, render immediately with `Queued (Offline)` badges, and register `sync-inspections` with `SyncManager`
- [ ] 4.3 Implement `sync` event handler in `public/sw.js` (plus `online` event fallback in `app.js`) that pushes queued inspections to `POST /api/inspections/sync`, pulls fresh `/api/devices`, `/api/vessels`, and `/api/inspections` into `API_CACHE`, updates `lastSyncTime`, and notifies clients via `BroadcastChannel`
- [ ] 4.4 Verify Stage 4 end-to-end: submit multiple inspections offline + add a new device in `data/db.json` → reconnect → verify push of queued inspections + automatic appearance of the new device + updated `Last Sync Time`

## 5. Stage 5 — Browser Platform & Hardware APIs

- [ ] 5.1 Integrate **App Badging API** (`navigator.setAppBadge` / `clearAppBadge`) tied to `IndexedDB` outbox count in both `app.js` and `sw.js`
- [ ] 5.2 Integrate **Storage Manager API** (`navigator.storage.estimate()` + `navigator.storage.persist()`) in the status bar to display cache/DB usage and durable storage status
- [ ] 5.3 Integrate **Geolocation API** (`Stamp Ship GPS` button on inspection form) to attach latitude/longitude coordinates to inspections (testable via laptop location or Chrome DevTools `Sensors`)
- [ ] 5.4 Verify all Stage 5 APIs and complete end-to-end maritime PWA walkthrough
