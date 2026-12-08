# PWA Offline, Caching, Sync & Platform APIs Specification

## Requirements

### Requirement: Same-App Offline Experience with Connectivity and Last Sync Indicators
The system SHALL render the exact same application interface when offline (including across full browser reloads) and prominently display live connectivity status (`Online` vs. `Offline`) alongside a persisted **Last Sync Time** formatted in `'en-US'`.

#### Scenario: User reloads the app while offline
- **GIVEN** the app has been opened online at least once after Service Worker activation
- **WHEN** the browser goes offline and the user reloads the page
- **THEN** the full app UI loads from the Service Worker cache, displays cached IMO vessels, devices, and inspections, verifies real server reachability via an uncached probe (`X-Connectivity-Probe: 1` / `/api/ping` bypassed by `sw.js`) plus `X-PWA-Source: cache-fallback` headers so the status indicator remains `Offline` even if `navigator.onLine` resets to `true`, and preserves the last successful online sync timestamp

### Requirement: Installable Web App Manifest and Shortcuts
The system SHALL provide a valid `manifest.json` with standalone display mode, maritime icons, an in-app install trigger (`beforeinstallprompt`), and quick-action shortcuts.

#### Scenario: User installs PWA or uses app shortcut
- **WHEN** the browser fires `beforeinstallprompt`
- **THEN** the UI reveals an `Install App` button that triggers the native install prompt, and installed app shortcuts allow jumping directly to alarm/inspection entry

### Requirement: Multi-Strategy Service Worker Caching and Versioned Updates
The Service Worker (`sw.js`) SHALL implement distinct, inspectable caching strategies tailored to asset volatility and manage cache cleanup and controlled client updates on version changes.

#### Scenario: Static App Shell and Fault Reference use Cache-First
- **WHEN** the app requests shell assets (`/`, `/index.html`, `/styles.css`, `/app.js`, `/db.js`, icons) or `/api/reference-codes`
- **THEN** `sw.js` serves cached responses immediately via **Cache-First** and only falls back to the network on a cache miss

#### Scenario: Navigation stays on the current shell version
- **WHEN** the user navigates while a service worker is controlling the page
- **THEN** `index.html` is served from the current `SW_VERSION` shell cache and is not refreshed from the network in the background, so the HTML and `app.js` stay from the same version

#### Scenario: Vessel and Device Catalog uses Stale-While-Revalidate
- **WHEN** the app requests `/api/vessels` or `/api/devices` during normal navigation
- **THEN** `sw.js` returns the cached response immediately while refreshing the cache from the network in the background (**Stale-While-Revalidate**)

#### Scenario: Live Inspections use Network-First with Cache Fallback
- **WHEN** the app requests `/api/inspections`
- **THEN** `sw.js` attempts the network first (updating the cache on success) and falls back to the cached response stamped with `X-PWA-Source: cache-fallback` when offline (**Network-First**)
- **AND** requests to `/api/ping` or carrying `X-Connectivity-Probe: 1` bypass Service Worker caching so client reachability checks always test the live network

#### Scenario: Service Worker version upgrade
- **WHEN** a new `sw.js` version installs while an older version controls the page
- **THEN** `install` precaches the new shell and calls `skipWaiting()`, `activate` deletes every cache that is not the new shell or API cache, and the open page reloads on `controllerchange`
- **AND** the update banner is shown only when a worker is left in the waiting state, where Reload & Update posts `SKIP_WAITING`

### Requirement: Offline Inspection Queue (`IndexedDB`) and Bidirectional Reconnect Sync
The system SHALL store inspections submitted while offline in `IndexedDB` and, when connectivity is restored, automatically push queued inspections via `Background Sync` (with an `online` event fallback) AND pull the latest device list and inspections from the server.

#### Scenario: Submitting inspections while offline
- **WHEN** the user submits one or more device inspections while offline
- **THEN** each inspection is saved in the `IndexedDB` `outbox` store, appears immediately in the UI marked `Queued (Offline)`, and registers a `sync-inspections` Background Sync tag

#### Scenario: Reconnecting after offline inspections and server-side device addition
- **GIVEN** queued inspections exist in `IndexedDB` and a new device was added to `data/db.json` while the client was offline
- **WHEN** network connectivity returns
- **THEN** queued inspections are `POST`ed to `/api/inspections/sync` and cleared from `outbox`, fresh `/api/devices` and `/api/inspections` payloads are fetched from the network (updating Service Worker caches and rendering the newly added device and `Synced` badges in the UI), and **Last Sync Time** updates to the current timestamp

#### Scenario: System notification after a reconnect sync
- **GIVEN** the user has granted notification permission
- **WHEN** a Background Sync or the page `online` fallback finishes a successful sync with the server
- **THEN** the service worker shows one notification: the pushed inspection count when the outbox was not empty, otherwise that vessel and inspection data is up to date
- **AND** a manual Sync / Refresh does not show that notification, and clicking the notification focuses an open FleetDeck window or opens `/`

### Requirement: Web and Hardware Platform APIs
The system SHALL integrate **App Badging**, **Storage Manager** (`persist` + `estimate`), and **Geolocation** with graceful feature detection.

#### Scenario: App badge reflects unsynced offline inspections
- **WHEN** inspections are queued in `IndexedDB` or subsequently synced
- **THEN** `navigator.setAppBadge(count)` sets the badge to the pending outbox count when `count > 0` and calls `navigator.clearAppBadge()` when `count === 0`

#### Scenario: Storage quota and persistence check
- **WHEN** the app initializes or after sync/cache operations
- **THEN** the UI displays storage usage via `navigator.storage.estimate()` and allows requesting durable storage via `navigator.storage.persist()`

#### Scenario: Stamping ship GPS position on an inspection
- **WHEN** the user clicks `Stamp Ship GPS` on the inspection form
- **THEN** `navigator.geolocation.getCurrentPosition()` is called with `maximumAge: 0` so a previous fix is not reused, and the latitude and longitude populate the form so they are stored and displayed with the inspection record
- **AND** a permission denial tells the user to allow Location for this origin and click Stamp Ship GPS again
