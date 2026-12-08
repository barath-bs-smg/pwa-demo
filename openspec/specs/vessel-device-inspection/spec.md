# Vessel & Device Inspection Specification

## Requirements

### Requirement: Predefined IMO Vessel and Hybrid Device Catalog
The system SHALL serve a predefined list of maritime vessels identified by IMO number and vessel name, along with a per-vessel list of inspectable devices covering both **Reefer Cooling Units** and **Shipboard Machinery**.

#### Scenario: Crew selects an IMO vessel
- **WHEN** the user selects an IMO vessel from the vessel selector
- **THEN** the UI displays all inspectable devices assigned to that IMO, showing each device's code, name, category (`Reefer` or `Machinery`), expected target/range, and measurement unit

#### Scenario: New device added on backend
- **WHEN** a new device is added to `data/db.json` (by editing the file on disk or calling `POST /api/devices`)
- **THEN** `GET /api/devices` immediately reflects the newly added device without restarting the Node server

### Requirement: Repeatable Device Inspections and History View
The system SHALL allow users to submit multiple inspections for the same device over time and view all recorded inspection details in the UI.

#### Scenario: User inspects the same device multiple times
- **WHEN** the user submits two or more inspections for a single device (recording measured reading, condition status `OK` / `Warning` / `Alarm`, and optional remarks)
- **THEN** every inspection is preserved as an individual timestamped entry and displayed in reverse-chronological order in the UI with reading, condition, remarks, timestamp, optional GPS coordinates, and sync status (`Synced` or `Queued (Offline)`)

### Requirement: Reference Fault and Alarm Codes Endpoint
The system SHALL expose a static maritime fault/alarm code reference endpoint (`GET /api/reference-codes`) covering common reefer and machinery fault codes.

#### Scenario: User views fault code quick reference
- **WHEN** the app loads or the user opens the fault reference section
- **THEN** the app displays standard reefer and machinery alarm codes fetched from `/api/reference-codes`

### Requirement: Zero-Config Port 3000 Server with Optional HTTPS
The Node server SHALL listen on port `3000` with zero external npm dependencies, defaulting to `http://localhost:3000` and automatically switching to `https://localhost:3000` when local certificate files are configured or present.

#### Scenario: Default zero-config startup
- **WHEN** the user starts the server with `node server.js` (or `npm start`) without certificate files
- **THEN** the server starts on `http://localhost:3000` serving both static frontend assets and `/api/*` JSON routes (including `GET`/`HEAD` `/api/ping` for connectivity checks)

#### Scenario: Local SSL certificate present
- **WHEN** `certs/cert.pem` and `certs/key.pem` (or `SSL_CERT_FILE` / `SSL_KEY_FILE` env vars) exist
- **THEN** the server starts with TLS on `https://localhost:3000`
