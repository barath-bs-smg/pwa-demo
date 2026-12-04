## Why

Build a focused, learning-oriented Progressive Web Application (PWA) in the maritime domain (**Vessel & Reefer/Machinery Inspection Log**) where ~85% of the complexity and attention goes into **core PWA mechanics** rather than UI frameworks or heavy styling.

Ships operate with steel bulkheads and intermittent satellite/port connectivity. Crew members need to select a vessel by IMO number, view its assigned devices (both reefer cooling units and general shipboard machinery), log repeated inspections offline or online, and see the exact same application when offline—complete with an online/offline indicator and persisted **Last Sync Time**. When connectivity returns, queued offline inspections must sync up automatically via Background Sync while fresh device definitions are pulled down into the PWA cache and UI.

To maximize hands-on learning, the implementation is structured into **5 incremental stages** so each PWA capability can be tested and inspected in Chrome DevTools before adding the next layer.

## What Changes

- Create a zero-dependency Node.js backend (`server.js`) on port `3000` (defaulting to `http://localhost:3000` with automatic `https://localhost:3000` support if local cert/key files exist) backed by an editable `data/db.json` file.
- Build a minimal, clean Vanilla HTML/CSS/JS frontend (`public/`) with:
  - Header showing live **Online / Offline status**, persisted **Last Sync Time**, storage quota status, and custom **Install App** trigger.
  - Predefined **IMO Vessel selector** populated from the API and cached for offline use.
  - **Device list per IMO** covering **both** Reefer Containers/Cooling Units (e.g., Target `-20 °C`) and Shipboard Machinery (e.g., Main Bilge Pump, Aux Generator with pressure/frequency/RPM targets).
  - **Repeatable Inspection Form & History** allowing any device to be inspected an unlimited number of times, displaying all past and pending inspections in chronological order with `Queued (Offline)` vs. `Synced` badges.
  - Collapsible **Fault / Alarm Code Reference** to demonstrate static `Cache-First` API caching alongside dynamic endpoints.
- Implement core PWA layers incrementally across 5 stages:
  1. **Stage 1:** Baseline web app + zero-config Node API on port `3000`.
  2. **Stage 2:** Web App Manifest (`manifest.json`), SVG/PNG icons, standalone install UX (`beforeinstallprompt`), and Dock/Taskbar shortcuts.
  3. **Stage 3:** Hand-written Service Worker (`sw.js`) lifecycle, versioned cache cleanup, update banner, and multi-strategy caching (`Cache-First`, `Stale-While-Revalidate`, `Network-First`).
  4. **Stage 4:** `IndexedDB` outbox + `Background Sync` push for offline inspections + automatic reconnect pull of updated device lists + `Last Sync Time` tracking.
  5. **Stage 5:** Web & Hardware APIs (`App Badging` for unsynced count, `Storage Manager` persistence & quota estimate, and `Geolocation` ship coordinate stamping).

## Capabilities

### New Capabilities
- `vessel-device-inspection`: IMO vessel selection, hybrid reefer + shipboard machinery device catalog, repeatable device inspection form, and chronological inspection history backed by a JSON file API.
- `pwa-offline-sync`: Installable manifest, multi-strategy Service Worker caching, offline rendering of the full app with connectivity and last-sync indicators, `IndexedDB` inspection outbox, bidirectional reconnect sync (push inspections + pull newly added devices), and browser hardware/platform APIs.

### Modified Capabilities
- None (greenfield project).

## Impact

- **Backend:** `server.js` (Node `v26` built-in `node:http`, `node:https`, `node:fs`, `node:path` — zero `npm install` required) + `data/db.json` + `package.json` scripts.
- **Frontend & PWA:** `public/index.html`, `public/styles.css`, `public/app.js`, `public/db.js` (Stage 4), `public/sw.js` (Stage 3+), `public/manifest.json` (Stage 2+), and `public/icons/*` (Stage 2+).
