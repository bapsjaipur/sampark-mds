// src/services/shivirService.js
// Firestore service for the dedicated Shivir (Seminar) module.
// Supports single-Mandal and mixed multi-Mandal Shivirs across years,
// multi-day sessions with custom timings, Excel-imported Unique_ID rosters,
// and offline-first gate attendance with automatic sync.

import {
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  loadOfflineQueue,
  enqueueOfflineScan,
  removeOfflineScans,
} from '../lib/shivirOffline';

const SHIVIRS_COL = 'shivirs';

/** Subscribe to all Shivirs ordered by year desc, createdAt desc */
export function subscribeShivirs(onData, onError) {
  const q = query(collection(db, SHIVIRS_COL), orderBy('year', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      rows.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
      onData(rows);
    },
    onError
  );
}

/** Create a new Shivir (Single or Mixed Multi-Mandal) */
export async function createShivir(data, actor) {
  const payload = {
    title: String(data.title || '').trim(),
    year: Number(data.year) || new Date().getFullYear(),
    mandals: Array.isArray(data.mandals) ? data.mandals : [],
    shivirType: (data.mandals?.length || 0) > 1 ? 'Mixed Mandal' : 'Single Mandal',
    startDate: data.startDate || '',
    endDate: data.endDate || '',
    venue: String(data.venue || '').trim(),
    description: String(data.description || '').trim(),
    status: data.status || 'active', // upcoming | active | completed
    requireQrToken: Boolean(data.requireQrToken),
    enableKitDistribution: Boolean(data.enableKitDistribution),
    kitLabel: String(data.kitLabel || 'Shivir Kit / Coupon').trim(),
    createdBy: actor?.uid || actor?.id || 'system',
    createdByName: actor?.name || 'Admin',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const ref = await addDoc(collection(db, SHIVIRS_COL), payload);
  return ref.id;
}

export async function updateShivir(shivirId, updates) {
  const mandals = Array.isArray(updates.mandals) ? updates.mandals : undefined;
  await updateDoc(doc(db, SHIVIRS_COL, shivirId), {
    ...updates,
    ...(mandals ? { shivirType: mandals.length > 1 ? 'Mixed Mandal' : 'Single Mandal' } : {}),
    updatedAt: serverTimestamp(),
  });
}

/** Delete a Shivir and its subcollections (sessions, roster, attendance, agenda) */
export async function deleteShivir(shivirId) {
  const subCols = ['sessions', 'roster', 'attendance', 'agenda'];
  for (const sub of subCols) {
    const snap = await getDocs(collection(db, SHIVIRS_COL, shivirId, sub));
    if (!snap.empty) {
      const CHUNK = 400;
      for (let i = 0; i < snap.docs.length; i += CHUNK) {
        const batch = writeBatch(db);
        for (const d of snap.docs.slice(i, i + CHUNK)) {
          batch.delete(d.ref);
        }
        await batch.commit();
      }
    }
  }
  await deleteDoc(doc(db, SHIVIRS_COL, shivirId));
}

/** Subscribe to sessions of a Shivir */
export function subscribeShivirSessions(shivirId, onData, onError) {
  if (!shivirId) return () => {};
  const q = query(collection(db, SHIVIRS_COL, shivirId, 'sessions'), orderBy('order', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onData(rows);
    },
    onError
  );
}

/** Save or update a session */
export async function saveShivirSession(shivirId, session) {
  const sessionId = String(session.sessionId || session.id || `S${Date.now()}`).trim();
  const ref = doc(db, SHIVIRS_COL, shivirId, 'sessions', sessionId);
  await setDoc(
    ref,
    {
      sessionId,
      sessionName: String(session.sessionName || '').trim(),
      eventDay: String(session.eventDay || 'Day 1').trim(),
      date: session.date || '',
      startTime: session.startTime || '',
      endTime: session.endTime || '',
      delayMins: Number(session.delayMins) || 0,
      targetMandals: Array.isArray(session.targetMandals) ? session.targetMandals : [],
      isActive: Boolean(session.isActive),
      order: Number(session.order) || 1,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  return sessionId;
}

/** Set one session active and deactivate others */
export async function setActiveShivirSession(shivirId, targetSessionId, allSessions) {
  const batch = writeBatch(db);
  for (const s of allSessions) {
    const ref = doc(db, SHIVIRS_COL, shivirId, 'sessions', s.id);
    batch.update(ref, { isActive: s.id === targetSessionId, updatedAt: serverTimestamp() });
  }
  await batch.commit();
}

export async function deleteShivirSession(shivirId, sessionId) {
  await deleteDoc(doc(db, SHIVIRS_COL, shivirId, 'sessions', sessionId));
}

/** Scaffold a standard 5-session (2-3 day) Shivir schedule */
export async function scaffoldDefaultSessions(shivirId, startDate = '') {
  const defaults = [
    { sessionId: 'S1', sessionName: 'Inaugural & Orientation', eventDay: 'Day 1', date: startDate, startTime: '09:00', endTime: '11:30', isActive: true, order: 1 },
    { sessionId: 'S2', sessionName: 'Afternoon Workshop', eventDay: 'Day 1', date: startDate, startTime: '14:30', endTime: '17:00', isActive: false, order: 2 },
    { sessionId: 'S3', sessionName: 'Morning Keynote & Group Study', eventDay: 'Day 2', date: '', startTime: '09:00', endTime: '12:00', isActive: false, order: 3 },
    { sessionId: 'S4', sessionName: 'Seva & Leadership Session', eventDay: 'Day 2', date: '', startTime: '15:00', endTime: '17:30', isActive: false, order: 4 },
    { sessionId: 'S5', sessionName: 'Valedictory & Sankalp', eventDay: 'Day 3', date: '', startTime: '09:30', endTime: '12:30', isActive: false, order: 5 },
  ];
  const batch = writeBatch(db);
  for (const s of defaults) {
    batch.set(doc(db, SHIVIRS_COL, shivirId, 'sessions', s.sessionId), {
      ...s,
      targetMandals: [],
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

/** Subscribe to Master Roster of a Shivir */
export function subscribeShivirRoster(shivirId, onData, onError) {
  if (!shivirId) return () => {};
  const q = collection(db, SHIVIRS_COL, shivirId, 'roster');
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      rows.sort((a, b) => String(a.uniqueId || a.id).localeCompare(String(b.uniqueId || b.id)));
      onData(rows);
    },
    onError
  );
}

const TOKEN_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateQrToken(len = 4) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += TOKEN_CHARS[Math.floor(Math.random() * TOKEN_CHARS.length)];
  }
  return out;
}

/** Returns the QR payload to encode for a person based on Shivir settings */
export function getQrPayload(person, shivir) {
  const uid = String(person?.uniqueId || '').trim().toUpperCase();
  if (!uid) return '';
  if (shivir?.requireQrToken && person?.qrToken) {
    return `${uid}#${String(person.qrToken).trim().toUpperCase()}`;
  }
  return uid;
}

/** Batch import roster rows from Excel/CSV using Unique_ID as deterministic doc ID */
export async function importShivirRosterBatch(
  shivirId,
  rows,
  actor,
  { generateTokens = false, customColumns = [] } = {}
) {
  const CHUNK = 400;
  let imported = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const row of slice) {
      const uid = String(row.uniqueId || '').trim().toUpperCase();
      if (!uid) continue;
      // Sanitize doc ID (Firestore forbids '/')
      const safeDocId = uid.replace(/\//g, '_');
      const token = row.qrToken
        ? String(row.qrToken).trim().toUpperCase()
        : generateTokens
        ? generateQrToken(4)
        : undefined;
      batch.set(
        doc(db, SHIVIRS_COL, shivirId, 'roster', safeDocId),
        {
          uniqueId: uid,
          fullName: String(row.fullName || '').trim(),
          mandal: String(row.mandal || '').trim(),
          zoneKshetra: String(row.zoneKshetra || '').trim(),
          sevaRole: String(row.sevaRole || '').trim(),
          mobileNo: String(row.mobileNo || '').trim(),
          status: String(row.status || 'Confirmed').trim(),
          ...(row.customFields && Object.keys(row.customFields).length > 0
            ? { customFields: row.customFields }
            : {}),
          ...(token ? { qrToken: token } : {}),
          importedBy: actor?.name || 'Admin',
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      imported++;
    }
    await batch.commit();
  }
  if (customColumns.length > 0) {
    await updateDoc(doc(db, SHIVIRS_COL, shivirId), {
      customColumns,
      updatedAt: serverTimestamp(),
    });
  }
  return imported;
}

/** Generate missing secret QR tokens for existing roster members */
export async function ensureRosterQrTokens(shivirId, roster) {
  const missing = roster.filter((r) => !r.qrToken);
  if (!missing.length) return 0;
  const CHUNK = 400;
  for (let i = 0; i < missing.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const r of missing.slice(i, i + CHUNK)) {
      const safeDocId = String(r.uniqueId || r.id).trim().toUpperCase().replace(/\//g, '_');
      batch.update(doc(db, SHIVIRS_COL, shivirId, 'roster', safeDocId), {
        qrToken: generateQrToken(4),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
  return missing.length;
}

/** Link/Activate a pre-printed QR card code (e.g. QR-0001) to a person's Original Unique_ID */
export async function assignCardCodeToMember(shivirId, uniqueId, cardCode, roster = []) {
  const uid = String(uniqueId || '').trim().toUpperCase();
  const code = String(cardCode || '').trim().toUpperCase();
  const batch = writeBatch(db);

  // If this cardCode was previously assigned to someone else, unlink it from them first
  if (code) {
    for (const r of roster) {
      if (String(r.activeCardCode || '').toUpperCase() === code && String(r.uniqueId).toUpperCase() !== uid) {
        const oldDocId = String(r.uniqueId).trim().toUpperCase().replace(/\//g, '_');
        batch.update(doc(db, SHIVIRS_COL, shivirId, 'roster', oldDocId), {
          activeCardCode: '',
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  const targetDocId = uid.replace(/\//g, '_');
  batch.update(doc(db, SHIVIRS_COL, shivirId, 'roster', targetDocId), {
    activeCardCode: code,
    updatedAt: serverTimestamp(),
  });
  await batch.commit();
}

export async function addSingleRosterMember(shivirId, member, actor, { generateToken = false } = {}) {
  const uid = String(member.uniqueId || '').trim().toUpperCase();
  const safeDocId = uid.replace(/\//g, '_');
  await setDoc(
    doc(db, SHIVIRS_COL, shivirId, 'roster', safeDocId),
    {
      uniqueId: uid,
      fullName: String(member.fullName || '').trim(),
      mandal: String(member.mandal || '').trim(),
      zoneKshetra: String(member.zoneKshetra || '').trim(),
      sevaRole: String(member.sevaRole || '').trim(),
      mobileNo: String(member.mobileNo || '').trim(),
      status: String(member.status || 'Walk-in').trim(),
      ...(member.customFields && Object.keys(member.customFields).length > 0
        ? { customFields: member.customFields }
        : {}),
      ...(generateToken ? { qrToken: generateQrToken(4) } : {}),
      importedBy: actor?.name || 'Help Desk',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function deleteRosterMember(shivirId, uniqueId) {
  const safeDocId = String(uniqueId).trim().toUpperCase().replace(/\//g, '_');
  await deleteDoc(doc(db, SHIVIRS_COL, shivirId, 'roster', safeDocId));
}

export async function markRosterKitCollected(shivirId, uniqueId, { collected = true, collectedBy = '', kitNote = '' } = {}) {
  const safeDocId = String(uniqueId).trim().toUpperCase().replace(/\//g, '_');
  await updateDoc(doc(db, SHIVIRS_COL, shivirId, 'roster', safeDocId), {
    kitCollected: Boolean(collected),
    kitCollectedAt: collected ? new Date().toISOString() : '',
    kitCollectedBy: collected ? String(collectedBy || '').trim() : '',
    ...(kitNote !== undefined ? { kitNote: String(kitNote || '').trim() } : {}),
    updatedAt: serverTimestamp(),
  });
}

/** Erase ALL imported roster members for a Shivir (chunked WriteBatch) */
export async function clearShivirRoster(shivirId) {
  const snap = await getDocs(collection(db, SHIVIRS_COL, shivirId, 'roster'));
  if (snap.empty) return 0;
  const CHUNK = 400;
  const docs = snap.docs;
  for (let i = 0; i < docs.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const d of docs.slice(i, i + CHUNK)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
  return docs.length;
}

/** Subscribe to Shivir Agenda / Cue Sheet items */
export function subscribeShivirAgenda(shivirId, onData, onError) {
  if (!shivirId) return () => {};
  const q = query(collection(db, SHIVIRS_COL, shivirId, 'agenda'), orderBy('order', 'asc'));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onData(rows);
    },
    onError
  );
}

/** Create or update an Agenda / Technical Cue item */
export async function saveShivirAgendaItem(shivirId, item) {
  const payload = {
    sessionId: String(item.sessionId || '').trim(),
    eventDay: String(item.eventDay || 'Day 1').trim(),
    startTime: String(item.startTime || '').trim(),
    endTime: String(item.endTime || '').trim(),
    title: String(item.title || '').trim(),
    speaker: String(item.speaker || '').trim(),
    lightCue: String(item.lightCue || '').trim(),
    avCue: String(item.avCue || '').trim(),
    soundCue: String(item.soundCue || '').trim(),
    stageCue: String(item.stageCue || '').trim(),
    notes: String(item.notes || '').trim(),
    order: Number(item.order) || 1,
    updatedAt: serverTimestamp(),
  };
  if (item.id) {
    await setDoc(doc(db, SHIVIRS_COL, shivirId, 'agenda', item.id), payload, { merge: true });
    return item.id;
  }
  const ref = await addDoc(collection(db, SHIVIRS_COL, shivirId, 'agenda'), {
    ...payload,
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function deleteShivirAgendaItem(shivirId, itemId) {
  await deleteDoc(doc(db, SHIVIRS_COL, shivirId, 'agenda', itemId));
}

export async function clearShivirAgenda(shivirId) {
  const snap = await getDocs(collection(db, SHIVIRS_COL, shivirId, 'agenda'));
  if (snap.empty) return 0;
  const CHUNK = 400;
  for (let i = 0; i < snap.docs.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const d of snap.docs.slice(i, i + CHUNK)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
  return snap.docs.length;
}

/** Batch-save multiple agenda items (used by Templates & Drag-to-Reorder with time adjustment) */
export async function saveShivirAgendaBatch(shivirId, items) {
  const batch = writeBatch(db);
  for (const item of items) {
    const ref = item.id
      ? doc(db, SHIVIRS_COL, shivirId, 'agenda', item.id)
      : doc(collection(db, SHIVIRS_COL, shivirId, 'agenda'));
    batch.set(
      ref,
      {
        sessionId: String(item.sessionId || '').trim(),
        eventDay: String(item.eventDay || 'Day 1').trim(),
        startTime: String(item.startTime || '').trim(),
        endTime: String(item.endTime || '').trim(),
        title: String(item.title || '').trim(),
        speaker: String(item.speaker || '').trim(),
        lightCue: String(item.lightCue || '').trim(),
        avCue: String(item.avCue || '').trim(),
        soundCue: String(item.soundCue || '').trim(),
        stageCue: String(item.stageCue || '').trim(),
        notes: String(item.notes || '').trim(),
        order: Number(item.order) || 1,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();
}

/** Subscribe to real-time Stage Timer document (1 doc for all connected screens) */
export function subscribeShivirStageTimer(shivirId, onData, onError) {
  if (!shivirId) return () => {};
  return onSnapshot(
    doc(db, SHIVIRS_COL, shivirId, 'stageTimer', 'live'),
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    onError
  );
}

/** Update live Stage Timer state */
export async function updateShivirStageTimer(shivirId, patch) {
  await setDoc(
    doc(db, SHIVIRS_COL, shivirId, 'stageTimer', 'live'),
    {
      ...patch,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

/** Subscribe to live Attendance_Log of a Shivir */
export function subscribeShivirAttendance(shivirId, onData, onError) {
  if (!shivirId) return () => {};
  const q = collection(db, SHIVIRS_COL, shivirId, 'attendance');
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onData(rows);
    },
    onError
  );
}

/**
 * Mark attendance for a Unique_ID in a Session.
 * Supports online Firestore write + automatic offline queue fallback if internet drops.
 */
export async function markShivirAttendance({
  shivirId,
  sessionId,
  uniqueId,
  gateName = 'Main Gate',
  entryMethod = 'QR',
  scannedBy = 'Volunteer',
}) {
  const uid = String(uniqueId).trim().toUpperCase();
  const sid = String(sessionId).trim();
  const docId = `${sid}__${uid.replace(/\//g, '_')}`;
  const clientTimestamp = new Date().toISOString();

  const record = {
    shivirId,
    sessionId: sid,
    uniqueId: uid,
    gateName,
    entryMethod,
    scannedBy,
    clientTimestamp,
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    enqueueOfflineScan(record);
    return { status: 'queued_offline', record };
  }

  try {
    await setDoc(doc(db, SHIVIRS_COL, shivirId, 'attendance', docId), {
      logId: docId,
      sessionId: sid,
      uniqueId: uid,
      gateName,
      entryMethod,
      scannedBy,
      clientTimestamp,
      timestamp: serverTimestamp(),
    });
    return { status: 'synced', record };
  } catch (err) {
    // Network drop or transient failure: queue locally so gate never stops!
    console.warn('[shivirService] Online write failed, queueing offline:', err?.message || err);
    enqueueOfflineScan(record);
    return { status: 'queued_offline', record, error: err?.message };
  }
}

export async function unmarkShivirAttendance(shivirId, sessionId, uniqueId) {
  const uid = String(uniqueId).trim().toUpperCase();
  const docId = `${String(sessionId).trim()}__${uid.replace(/\//g, '_')}`;
  await deleteDoc(doc(db, SHIVIRS_COL, shivirId, 'attendance', docId));
}

/** Clear attendance for a specific session or ALL sessions of a Shivir (chunked WriteBatch + offline queue) */
export async function clearShivirAttendance(shivirId, sessionId = null) {
  const targetSid = sessionId && sessionId !== 'all' ? String(sessionId).trim() : null;

  // 1. Clear matching offline queued scans
  const offlineItems = loadOfflineQueue(shivirId).filter(
    (item) => !targetSid || item.sessionId === targetSid
  );
  if (offlineItems.length) {
    removeOfflineScans(
      offlineItems.map((i) => `${i.shivirId}__${i.sessionId}__${i.uniqueId}`)
    );
  }

  // 2. Clear Firestore attendance docs
  const snap = await getDocs(collection(db, SHIVIRS_COL, shivirId, 'attendance'));
  const docsToDelete = targetSid
    ? snap.docs.filter((d) => d.data()?.sessionId === targetSid)
    : snap.docs;

  const CHUNK = 400;
  for (let i = 0; i < docsToDelete.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const d of docsToDelete.slice(i, i + CHUNK)) {
      batch.delete(d.ref);
    }
    await batch.commit();
  }
  return docsToDelete.length + offlineItems.length;
}

/** Flush all pending offline scans for a Shivir (or all Shivirs) to Firestore */
export async function syncOfflineShivirQueue(shivirId = null) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: loadOfflineQueue(shivirId).length };
  }
  const pending = loadOfflineQueue(shivirId);
  if (!pending.length) return { synced: 0, remaining: 0 };

  const syncedKeys = [];
  const CHUNK = 350;
  for (let i = 0; i < pending.length; i += CHUNK) {
    const slice = pending.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const item of slice) {
      const uid = String(item.uniqueId).trim().toUpperCase();
      const docId = `${item.sessionId}__${uid.replace(/\//g, '_')}`;
      batch.set(doc(db, SHIVIRS_COL, item.shivirId, 'attendance', docId), {
        logId: docId,
        sessionId: item.sessionId,
        uniqueId: uid,
        gateName: item.gateName || 'Main Gate',
        entryMethod: item.entryMethod || 'QR',
        scannedBy: item.scannedBy || 'Volunteer',
        clientTimestamp: item.clientTimestamp || item.queuedAt,
        syncedFromOffline: true,
        timestamp: serverTimestamp(),
      });
      syncedKeys.push(`${item.shivirId}__${item.sessionId}__${uid}`);
    }
    await batch.commit();
  }

  const remaining = removeOfflineScans(syncedKeys);
  return { synced: syncedKeys.length, remaining: remaining.length };
}

/** Fetch a Shivir's attendance once (helper if needed) */
export async function fetchShivirAttendanceOnce(shivirId) {
  const snap = await getDocs(collection(db, SHIVIRS_COL, shivirId, 'attendance'));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** Fetch roster + attendance once for multi-year comparison (on-demand to save Spark reads) */
export async function fetchShivirComparisonData(shivirId) {
  const [rosterSnap, attSnap] = await Promise.all([
    getDocs(collection(db, SHIVIRS_COL, shivirId, 'roster')),
    getDocs(collection(db, SHIVIRS_COL, shivirId, 'attendance')),
  ]);
  return {
    roster: rosterSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    attendance: attSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}
