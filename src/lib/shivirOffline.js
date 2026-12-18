// src/lib/shivirOffline.js
// Offline-first cache, scan queue, and Web Audio 3-state feedback for Shivir Gate Scanner.
// Ensures gate devices keep scanning seamlessly if hall Wi-Fi drops, blocking
// duplicates locally and auto-syncing the moment connectivity returns.

const CACHE_PREFIX = 'mds_shivir_cache_v1_';
const QUEUE_KEY = 'mds_shivir_offline_queue_v1';

export function loadShivirCache(shivirId) {
  if (!shivirId) return { roster: [], sessions: [], attendance: [] };
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${shivirId}`);
    if (!raw) return { roster: [], sessions: [], attendance: [] };
    const parsed = JSON.parse(raw);
    return {
      roster: Array.isArray(parsed.roster) ? parsed.roster : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      cachedAt: parsed.cachedAt || null,
    };
  } catch {
    return { roster: [], sessions: [], attendance: [] };
  }
}

export function saveShivirCache(shivirId, { roster, sessions, attendance }) {
  if (!shivirId) return;
  try {
    const existing = loadShivirCache(shivirId);
    const payload = {
      roster: roster ?? existing.roster,
      sessions: sessions ?? existing.sessions,
      attendance: attendance ?? existing.attendance,
      cachedAt: new Date().toISOString(),
    };
    localStorage.setItem(`${CACHE_PREFIX}${shivirId}`, JSON.stringify(payload));
  } catch (err) {
    console.warn('[shivirOffline] Failed to write local cache:', err);
  }
}

export function loadOfflineQueue(shivirId = null) {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const all = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(all)) return [];
    return shivirId ? all.filter((item) => item.shivirId === shivirId) : all;
  } catch {
    return [];
  }
}

export function enqueueOfflineScan(scanRecord) {
  try {
    const all = loadOfflineQueue();
    const exists = all.some(
      (item) =>
        item.shivirId === scanRecord.shivirId &&
        item.sessionId === scanRecord.sessionId &&
        item.uniqueId === scanRecord.uniqueId
    );
    if (exists) return { added: false, queue: all };
    const next = [...all, { ...scanRecord, queuedAt: new Date().toISOString() }];
    localStorage.setItem(QUEUE_KEY, JSON.stringify(next));
    return { added: true, queue: next };
  } catch (err) {
    console.warn('[shivirOffline] Failed to enqueue offline scan:', err);
    return { added: false, queue: [] };
  }
}

export function removeOfflineScans(docKeys) {
  try {
    const keySet = new Set(docKeys);
    const all = loadOfflineQueue();
    const remaining = all.filter((item) => !keySet.has(`${item.shivirId}__${item.sessionId}__${item.uniqueId}`));
    localStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
    return remaining;
  } catch {
    return [];
  }
}

export function removeSingleOfflineScan(shivirId, sessionId, uniqueId) {
  const uid = String(uniqueId || '').trim().toUpperCase();
  return removeOfflineScans([`${shivirId}__${sessionId}__${uid}`]);
}

// ── 3-State Audio Feedback (Web Audio API — zero external assets, works offline) ──
let audioCtx = null;
function getAudioCtx() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, durationMs, type = 'sine', delayMs = 0, gainVal = 0.25) {
  const ctx = getAudioCtx();
  if (!ctx) return;
  const start = ctx.currentTime + delayMs / 1000;
  const stop = start + durationMs / 1000;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(gainVal, start);
  gain.gain.exponentialRampToValueAtTime(0.001, stop);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    try {
      osc.disconnect();
      gain.disconnect();
    } catch {
      // ignore
    }
  };
  osc.start(start);
  osc.stop(stop);
}

/** Green Screen + High Beep (Valid Entry) */
export function playSuccessBeep() {
  playTone(1046.5, 140, 'sine', 0, 0.28); // C6 crisp high beep
}

/** Amber Screen + Double Beep (Already Scanned) */
export function playDuplicateBeep() {
  playTone(587.3, 100, 'triangle', 0, 0.25); // D5
  playTone(587.3, 120, 'triangle', 140, 0.25); // D5 double
}

/** Red Screen + Low Buzz (Invalid ID) */
export function playErrorBuzz() {
  playTone(185, 280, 'sawtooth', 0, 0.22); // Low buzz
}
