const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DB_PATH = path.join(__dirname, 'data', 'db.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Re-reads data/db.json from disk on every request so you can edit data/db.json
 * live during an offline demo (e.g. adding a new device) without restarting Node.
 */
function readDb() {
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  return JSON.parse(raw);
}

function writeDb(data) {
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, DB_PATH);
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function normalizeInspection(input, db, nowIso) {
  const device = db.devices.find((d) => d.id === input.deviceId);
  return {
    id: `INSP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    clientId: input.clientId || crypto.randomUUID(),
    imo: input.imo || (device ? device.imo : 'UNKNOWN'),
    deviceId: input.deviceId,
    deviceCode: input.deviceCode || (device ? device.code : input.deviceId),
    deviceName: input.deviceName || (device ? device.name : 'Unknown Device'),
    category: input.category || (device ? device.category : 'Machinery'),
    reading: Number(input.reading),
    unit: input.unit || (device ? device.unit : ''),
    condition: input.condition || 'OK',
    remarks: String(input.remarks || '').trim(),
    gps: input.gps || null,
    inspectedAt: input.inspectedAt || nowIso,
    syncedAt: nowIso,
  };
}

async function handleApi(req, res, url) {
  const nowIso = new Date().toISOString();

  if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/api/ping') {
    return sendJson(res, 200, { ok: true, serverTime: nowIso });
  }

  if (req.method === 'GET' && url.pathname === '/api/vessels') {
    const db = readDb();
    return sendJson(res, 200, { vessels: db.vessels, serverTime: nowIso });
  }

  if (req.method === 'GET' && url.pathname === '/api/devices') {
    const db = readDb();
    const imo = url.searchParams.get('imo');
    const devices = imo ? db.devices.filter((d) => d.imo === imo) : db.devices;
    return sendJson(res, 200, { devices, serverTime: nowIso });
  }

  if (req.method === 'POST' && url.pathname === '/api/devices') {
    const body = await parseJsonBody(req);
    if (!body.imo || !body.code || !body.name) {
      return sendJson(res, 400, { error: 'imo, code, and name are required' });
    }
    const db = readDb();
    const newDevice = {
      id: body.id || `DEV-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
      imo: body.imo,
      code: body.code,
      name: body.name,
      category: body.category || 'Machinery',
      location: body.location || 'Main Deck',
      target: Number(body.target ?? 0),
      tolerance: Number(body.tolerance ?? 1),
      unit: body.unit || '°C',
    };
    db.devices.push(newDevice);
    writeDb(db);
    return sendJson(res, 201, { device: newDevice, serverTime: nowIso });
  }

  if (req.method === 'GET' && url.pathname === '/api/inspections') {
    const db = readDb();
    const imo = url.searchParams.get('imo');
    const deviceId = url.searchParams.get('deviceId');
    let inspections = db.inspections;
    if (imo) inspections = inspections.filter((i) => i.imo === imo);
    if (deviceId) inspections = inspections.filter((i) => i.deviceId === deviceId);
    inspections = [...inspections].sort(
      (a, b) => new Date(b.inspectedAt).getTime() - new Date(a.inspectedAt).getTime()
    );
    return sendJson(res, 200, { inspections, serverTime: nowIso });
  }

  if (req.method === 'POST' && url.pathname === '/api/inspections') {
    const body = await parseJsonBody(req);
    if (!body.deviceId || body.reading === undefined || body.reading === '') {
      return sendJson(res, 400, { error: 'deviceId and reading are required' });
    }
    const db = readDb();
    const existing = body.clientId
      ? db.inspections.find((i) => i.clientId === body.clientId)
      : null;
    if (existing) {
      return sendJson(res, 200, { inspection: existing, serverTime: nowIso, deduplicated: true });
    }
    const record = normalizeInspection(body, db, nowIso);
    db.inspections.push(record);
    writeDb(db);
    return sendJson(res, 201, { inspection: record, serverTime: nowIso });
  }

  if (req.method === 'POST' && url.pathname === '/api/inspections/sync') {
    const body = await parseJsonBody(req);
    const incoming = Array.isArray(body.inspections) ? body.inspections : [];
    const db = readDb();
    let syncedCount = 0;

    for (const item of incoming) {
      if (!item || !item.deviceId || item.reading === undefined) continue;
      const duplicate = item.clientId
        ? db.inspections.find((existing) => existing.clientId === item.clientId)
        : null;
      if (!duplicate) {
        db.inspections.push(normalizeInspection(item, db, nowIso));
        syncedCount += 1;
      }
    }

    writeDb(db);
    return sendJson(res, 200, {
      syncedCount,
      serverTime: nowIso,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/reference-codes') {
    const db = readDb();
    return sendJson(res, 200, { codes: db.referenceCodes, serverTime: nowIso });
  }

  return sendJson(res, 404, { error: `Unknown API route: ${req.method} ${url.pathname}` });
}

function serveStatic(req, res, url) {
  const safePath = url.pathname === '/' ? '/index.html' : url.pathname;
  const resolved = path.normalize(path.join(PUBLIC_DIR, safePath));

  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': contentType,
    // Keep HTTP cache disabled so Chrome DevTools clearly shows Service Worker CacheStorage hits vs network hits
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(resolved).pipe(res);
}

async function requestListener(req, res) {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(req, res, url);
  } catch (err) {
    console.error('[Server Error]', err);
    sendJson(res, 500, { error: err.message || 'Internal Server Error' });
  }
}

function resolveTlsOptions() {
  const candidates = [
    {
      cert: process.env.SSL_CERT_FILE,
      key: process.env.SSL_KEY_FILE,
    },
    {
      cert: path.join(__dirname, 'certs', 'cert.pem'),
      key: path.join(__dirname, 'certs', 'key.pem'),
    },
    {
      cert: path.join(__dirname, 'localhost.pem'),
      key: path.join(__dirname, 'localhost-key.pem'),
    },
  ];

  for (const pair of candidates) {
    if (pair.cert && pair.key && fs.existsSync(pair.cert) && fs.existsSync(pair.key)) {
      return {
        cert: fs.readFileSync(pair.cert),
        key: fs.readFileSync(pair.key),
        certPath: pair.cert,
      };
    }
  }
  return null;
}

const tlsOptions = resolveTlsOptions();
const server = tlsOptions
  ? https.createServer({ cert: tlsOptions.cert, key: tlsOptions.key }, requestListener)
  : http.createServer(requestListener);

const protocol = tlsOptions ? 'https' : 'http';

server.listen(PORT, () => {
  console.log(`Maritime Inspection Server running at ${protocol}://localhost:${PORT}`);
  if (tlsOptions) {
    console.log(`Using local TLS certificate: ${tlsOptions.certPath}`);
  }
});
