/**
 * Stage 4: Raw IndexedDB Wrapper (shared by both app.js and sw.js!)
 *
 * Why IndexedDB instead of localStorage?
 * localStorage is synchronous and blocked inside Service Workers.
 * IndexedDB is asynchronous and accessible from BOTH the window thread and sw.js.
 *
 * Exposed on `self.FleetDeckDB` so classic Service Workers can load it via
 * `importScripts('/db.js')` and window scripts can read `window.FleetDeckDB`.
 */
(function initFleetDeckDB(globalScope) {
  const DB_NAME = 'fleetdeck-db';
  const DB_VERSION = 1;
  const OUTBOX_STORE = 'outbox';
  const META_STORE = 'meta';

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
          db.createObjectStore(OUTBOX_STORE, { keyPath: 'clientId' });
        }
        if (!db.objectStoreNames.contains(META_STORE)) {
          db.createObjectStore(META_STORE, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function putOutboxInspection(inspection) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).put(inspection);
      tx.oncomplete = () => {
        db.close();
        resolve(inspection);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function getAllOutboxInspections() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const req = tx.objectStore(OUTBOX_STORE).getAll();
      req.onsuccess = () => {
        db.close();
        const rows = Array.isArray(req.result) ? req.result : [];
        rows.sort(
          (a, b) => new Date(b.inspectedAt).getTime() - new Date(a.inspectedAt).getTime()
        );
        resolve(rows);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  }

  async function deleteOutboxInspections(clientIds) {
    if (!clientIds || clientIds.length === 0) return;
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE);
      for (const id of clientIds) {
        store.delete(id);
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function getOutboxCount() {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const req = tx.objectStore(OUTBOX_STORE).count();
      req.onsuccess = () => {
        db.close();
        resolve(req.result || 0);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  }

  async function setMeta(key, value) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readwrite');
      tx.objectStore(META_STORE).put({ key, value });
      tx.oncomplete = () => {
        db.close();
        resolve(value);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function getMeta(key) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(META_STORE, 'readonly');
      const req = tx.objectStore(META_STORE).get(key);
      req.onsuccess = () => {
        db.close();
        resolve(req.result ? req.result.value : null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  }

  globalScope.FleetDeckDB = {
    openDatabase,
    putOutboxInspection,
    getAllOutboxInspections,
    deleteOutboxInspections,
    getOutboxCount,
    setMeta,
    getMeta,
  };
})(typeof self !== 'undefined' ? self : window);
