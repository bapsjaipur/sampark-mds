// src/lib/shivirTemplateStore.js
// IndexedDB-backed store for high-DPI Blank ID Card templates (supports 20MB+ images,
// bypassing localStorage's ~5MB quota limit), with legacy localStorage fallback.

const DB_NAME = 'mds_shivir_assets';
const STORE_NAME = 'templates';
const DB_VERSION = 1;

export function getShivirTemplateKey(shivirId) {
  return `mds_shivir_default_card_tpl_${shivirId}`;
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open template DB'));
  });
}

export async function saveShivirTemplate(shivirId, dataUrl) {
  if (!shivirId) return;
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(String(dataUrl || ''), String(shivirId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save template'));
    });
    db.close();
    try {
      localStorage.removeItem(getShivirTemplateKey(shivirId));
    } catch {
      // ignore
    }
  } catch {
    // Fallback to localStorage for smaller templates if IndexedDB is unavailable
    localStorage.setItem(getShivirTemplateKey(shivirId), String(dataUrl || ''));
  }
}

export async function loadShivirTemplate(shivirId) {
  if (!shivirId) return '';
  try {
    const db = await openDb();
    const val = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(String(shivirId));
      req.onsuccess = () => resolve(req.result || '');
      req.onerror = () => reject(req.error || new Error('Failed to load template'));
    });
    db.close();
    if (val) return String(val);
  } catch {
    // fallback below
  }
  try {
    return localStorage.getItem(getShivirTemplateKey(shivirId)) || '';
  } catch {
    return '';
  }
}

export async function clearShivirTemplate(shivirId) {
  if (!shivirId) return;
  try {
    const db = await openDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(String(shivirId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to delete template'));
    });
    db.close();
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(getShivirTemplateKey(shivirId));
  } catch {
    // ignore
  }
}
