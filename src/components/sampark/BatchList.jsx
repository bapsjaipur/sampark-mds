// src/components/sampark/BatchList.jsx
// PHASE 20 — the batch roster: assign, unassign, rename, delete, and per-batch
// call progress. Ported from Sevak Call's admin batch table, rebuilt as cards so
// it works on a phone (the legacy version was a 9-column sheet-style table).
//
// Progress numbers need each contact's status, which lives on the individuals
// documents. Rather than subscribing to all ~1240 individuals for the lifetime
// of this screen, statuses are fetched once on demand in documentId() `in`
// chunks and refreshed by an explicit button. An admin looking at batch progress
// does not need it live to the second, and a permanent full-collection listener
// on an admin screen is the kind of cost that only shows up on the bill.
//
// PHASE 25 — the `batches` listener moved UP to BatchesPage. This component used
// to open its own, which meant every hop between the Batches and Generate tabs
// re-read every batch document. `batches` now arrives as a prop.
//
// PHASE 28 — two additions, both aimed at a roster that is now 50–100 cards long:
//   • a SEARCH box that matches the batch (name, number, area, mandal, volunteer)
//     AND the people inside it, so "which batch is Rahul in?" is answerable. The
//     second half is free: the documents were already fetched for the progress
//     bars, so this stops throwing their names away.
//   • EDIT CONTACTS — add or remove people in a batch that already exists. See
//     BatchContactsEditor.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, documentId, query, where } from 'firebase/firestore';
import {
  RefreshCw, UserPlus, UserMinus, Trash2, Pencil, Check, X, AlertTriangle, Search, Users,
  Zap, BarChart3, Eraser, CalendarClock, Share2, Copy, MessageCircle,
} from 'lucide-react';
import { db } from '../../lib/firebase';
// Metered (src/lib/fsMetered.js): the status join below is a real read of up to
// every contact in the roster, and the quota tile in Admin Tools has to see it.
import { getDocs } from '../../lib/fsMetered';
import { chunk } from '../../lib/firestoreHelpers';
import {
  assignBatch, unassignBatch, deleteBatch, renameBatch, computeBatchStats,
  filterBatchesByScope, canEditBatch, planAutoAssign, editBatchContacts, repointBatches,
} from '../../services/batchService';
import { getRecentEventsForReports, pickUpcomingEvent } from '../../services/eventService';
import { eventInScope } from '../../lib/scope';
import Modal from '../ui/Modal';
import { Button } from '../ui/Button';
import BatchAutoAssign from './BatchAutoAssign';
import { useAuth } from '../../hooks/usePermissions';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
// PHASE 42 — the per-batch outcome breakdown below reads the LIVE vocabulary,
// not the seed constant, so an outcome an admin renamed on Admin Tools reads the
// same here as it does on the calling screen.
import { useCallOutcomes } from '../../hooks/useCallOutcomes';
import { describeScope } from '../../lib/scope';
import BatchContactsEditor from './BatchContactsEditor';
import { Select } from '../ui/Input';
import SearchableSelect from '../ui/SearchableSelect';
import { Card } from '../ui/Card';
import { cn } from '../../lib/cn';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unassigned', label: 'Unassigned' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'stalled', label: 'Stalled' },
  { key: 'completed', label: 'Completed' },
];

// PHASE 49 — "stalled" = assigned at least a week ago and still under a quarter
// worked. Both numbers are deliberately forgiving: a batch handed out on Sunday
// is not stalled on Tuesday, and a caller who has reached a third of their list
// is making progress. The point is to surface the handful that were taken and
// then sat on, not to nag an ordinary week.
const STALLED_DAYS = 7;
const STALLED_PCT = 25;

function Tile({ label, value, tone, active = false, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'rounded-lg border px-3 py-2.5 text-left transition-colors',
        active
          ? 'border-orange-300 bg-orange-50/70 ring-1 ring-orange-200'
          : 'border-slate-100 bg-white hover:border-slate-200 hover:bg-slate-50',
      )}
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</p>
      <p className={cn('mt-0.5 text-lg font-semibold tracking-tight', tone || 'text-slate-900')}>{value}</p>
    </button>
  );
}

/**
 * Does this volunteer's own assignment cover the batch? Used only to order the
 * assign dropdown — never to prevent an assignment, because covering for someone
 * outside your own mandal is a normal Sunday-morning event.
 */
function volunteerFitsBatch(v, batch) {
  const areas = Array.isArray(v.assignedAreas) ? v.assignedAreas : [];
  const mandals = Array.isArray(v.assignedMandals) ? v.assignedMandals : [];
  const areaOk = !batch.area || areas.includes(batch.area);
  const mandalOk = !batch.mandal || mandals.includes(batch.mandal);
  return areaOk && mandalOk && (areas.length > 0 || mandals.length > 0);
}

/**
 * Why a card is read-only, in the words a karyakarta would use. Two distinct
 * causes, and they call for different action:
 *   • a null area or mandal spans EVERYTHING, so it is wider than any scope —
 *     every pre-Phase-21 batch is in this bucket, and it needs an admin;
 *   • both set, neither in scope — this only reaches the screen at all because a
 *     batch assigned to you personally is always shown (see filterBatchesByScope).
 */
function readOnlyReason(batch) {
  const wide = [!batch.area && 'every area', !batch.mandal && 'every mandal'].filter(Boolean);
  if (wide.length) return `it covers ${wide.join(' and ')}, which is wider than your own scope`;
  return `${batch.area} · ${batch.mandal} sits outside your scope`;
}

/**
 * assignedAt arrives as a Firestore Timestamp from the live doc, a Date after an
 * optimistic local write, or occasionally an ISO string — reduce all three to
 * epoch millis, and 0 for anything unreadable so "stalled since forever" never
 * fires on a batch whose stamp we simply can't parse.
 */
function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts.seconds === 'number') return ts.seconds * 1000;
  const n = Date.parse(ts);
  return Number.isNaN(n) ? 0 : n;
}

/** "3m ago" / "2h ago" / "4d ago" — how fresh the progress numbers are. */
function sinceLabel(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export default function BatchList({ volunteers, batches = [], loading = false }) {
  const { volunteer, scope } = useAuth();
  const { showToast } = useToast();

  // id → the slice of each contact this screen needs. Was `{ status }` only; the
  // other fields come from the SAME documents and were being thrown away, so
  // keeping them costs nothing and is what lets the search box match people and
  // the editor show names without a second fetch.
  const [members, setMembers] = useState({});
  const [statsLoading, setStatsLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [volunteerFilter, setVolunteerFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [mandalFilter, setMandalFilter] = useState('');
  const [sabhaFilter, setSabhaFilter] = useState('');
  const seededMandal = useRef(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [repointOpen, setRepointOpen] = useState(false);
  const [repointEvents, setRepointEvents] = useState([]);
  const [repointEventId, setRepointEventId] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [renameValue, setRenameValue] = useState('');
  const [resetOnAssign, setResetOnAssign] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [showAll, setShowAll] = useState(false);
  // PHASE 49 — when the progress numbers were last fetched, and whether they have
  // been fetched at all. loadedOnce guards the orphan cleanup: before the first
  // load `members` is empty, so every contact would look "missing" and the whole
  // roster would offer to clean itself.
  const [refreshedAt, setRefreshedAt] = useState(0);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [showWorkload, setShowWorkload] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);
  const [cleaning, setCleaning] = useState(false);

  // PHASE 21 — a moderator sees the batches for their own territory plus any
  // batch handed to them personally. Applied before the stats so the tiles at
  // the top count what this person is responsible for, not the whole city.
  const scopedBatches = useMemo(
    () => filterBatchesByScope(batches, scope, volunteer?.id),
    [batches, scope, volunteer?.id],
  );

  const allIds = useMemo(() => {
    const set = new Set();
    scopedBatches.forEach((b) => (b.individualIds || []).forEach((id) => set.add(id)));
    return [...set];
  }, [scopedBatches]);

  const loadMembers = useCallback(async (ids) => {
    if (ids.length === 0) { setMembers({}); return; }
    setStatsLoading(true);
    try {
      const map = {};
      // documentId() `in` is capped at 30 like any other `in` query.
      for (const c of chunk(ids, 30)) {
        const snap = await getDocs(query(collection(db, 'individuals'), where(documentId(), 'in', c)));
        snap.forEach((d) => {
          const v = d.data();
          map[d.id] = {
            id: d.id,
            name: v.name || '',
            mobile: v.mobile || '',
            mandal: v.mandal || '',
            profilePhotoURL: v.profilePhotoURL || '',
            status: v.status || '',
            callingPool: v.callingPool,
          };
        });
      }
      setMembers(map);
      setRefreshedAt(Date.now());
      setLoadedOnce(true);
      showToast({ type: 'error', message: `Couldn't load call progress — ${err.message}` });
    } finally {
      setStatsLoading(false);
    }
  }, [showToast]);

  // Fetch once when the id set first becomes available (and whenever batches are
  // created/deleted or hand-edited, which changes the joined key).
  useEffect(() => { loadMembers(allIds); }, [allIds.join(','), loadMembers]); // eslint-disable-line react-hooks/exhaustive-deps

  const volunteerName = useCallback(
    (id) => volunteers.find((v) => v.id === id)?.name || (id ? 'Unknown volunteer' : null),
    [volunteers],
  );

  const mandalOptions = useMemo(
    () => [...new Set(scopedBatches.map((b) => b.mandal).filter(Boolean))].sort(),
    [scopedBatches],
  );
  const mandalCounts = useMemo(() => {
    const map = {};
    let untagged = 0;
    scopedBatches.forEach((b) => {
      if (b.mandal) map[b.mandal] = (map[b.mandal] || 0) + 1;
      else untagged += 1;
    });
    return { map, untagged };
  }, [scopedBatches]);

  // Dynamic default: if the signed-in volunteer's scope/programs points to a
  // single mandal (e.g. Sanyukt Mandal or Yuvak Mandal), default to that mandal.
  useEffect(() => {
    if (seededMandal.current || !mandalOptions.length) return;
    seededMandal.current = true;
    const myMandals = scope?.mandals?.length
      ? scope.mandals
      : (Array.isArray(volunteer?.programs) ? volunteer.programs : []);
    const matching = myMandals.filter((m) => mandalOptions.includes(m));
    if (matching.length === 1) {
      setMandalFilter(matching[0]);
    }
  }, [mandalOptions, scope?.mandals, volunteer?.programs]);

  // Narrow stats to the selected mandal so tapping a mandal pill updates the
  // Batches / Unassigned / Contacts / Called numbers for that mandal only.
  const mandalScopedBatches = useMemo(() => {
    if (!mandalFilter) return scopedBatches;
    if (mandalFilter === '__none__') return scopedBatches.filter((b) => !b.mandal);
    return scopedBatches.filter((b) => b.mandal === mandalFilter);
  }, [scopedBatches, mandalFilter]);

  const { perBatch, totals } = useMemo(() => computeBatchStats(mandalScopedBatches, members), [mandalScopedBatches, members]);
  const outcomeVocab = useCallOutcomes();

  const areaOptions = useMemo(
    () => [...new Set(mandalScopedBatches.map((b) => b.area).filter(Boolean))].sort(),
    [mandalScopedBatches],
  );
  const sabhaOptions = useMemo(() => {
    const dates = [...new Set(mandalScopedBatches.map((b) => b.eventDate).filter(Boolean))].sort().reverse();
    const hasNoSabha = mandalScopedBatches.some((b) => !b.eventDate);
    return { dates, hasNoSabha };
  }, [mandalScopedBatches]);

  /**
   * PHASE 28 — one search box over two different things.
   *
   * A karyakarta looking for a batch knows one of two facts: something about the
   * batch (its number, its area, who is calling it) or the name of somebody in it.
   * The second is the one no filter could answer before, and it is the more common
   * question once there are ninety cards — "who is ringing Rahul this week?".
   *
   * The member half is a plain Map lookup per id, so ~90 batches × 40 ids is a few
   * thousand lookups per keystroke and needs no debounce. It only works for
   * contacts already fetched for the progress bars; a batch whose members haven't
   * loaded yet simply won't match by name, which is why the result labels WHY it
   * matched rather than leaving the reader to guess.
   */
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const dq = q.replace(/\D/g, '');
    const found = new Map();
    perBatch.forEach((b) => {
      const meta = [b.name, b.area, b.mandal, `batch ${b.batchNumber || ''}`, volunteerName(b.assignedVolunteerId)]
        .filter(Boolean).join(' ').toLowerCase();
      if (meta.includes(q)) { found.set(b.id, null); return; }
      for (const id of b.individualIds || []) {
        const m = members[id];
        if (!m) continue;
        if ((m.name || '').toLowerCase().includes(q)
          || (dq && (m.mobile || '').replace(/\D/g, '').includes(dq))) {
          found.set(b.id, m.name || m.mobile || 'a contact');
          return;
        }
      }
    });
    return found;
  }, [search, perBatch, members, volunteerName]);

  // PHASE 49 — a batch is stalled if it was assigned a while ago and is barely
  // worked. A batch with no known contacts (all still loading, or all unknown)
  // can't be judged, so it is never called stalled — better silent than a false
  // red flag on a caller who hasn't been given a chance to load.
  const isStalled = useCallback((b) => {
    if (!b.assignedVolunteerId) return false;
    if (b.called + b.pending === 0) return false;
    const assignedMs = toMillis(b.assignedAt);
    if (!assignedMs) return false;
    const ageDays = (Date.now() - assignedMs) / 86400000;
    return ageDays >= STALLED_DAYS && b.progressPct < STALLED_PCT;
  }, []);

  const isCompleted = useCallback((b) => b.total > 0 && b.pending === 0, []);
  const stalledCount = useMemo(() => perBatch.filter(isStalled).length, [perBatch, isStalled]);

  const visible = useMemo(() => perBatch.filter((b) => {
    if (filter === 'unassigned' && b.assignedVolunteerId) return false;
    if (filter === 'assigned' && !b.assignedVolunteerId) return false;
    if (filter === 'stalled' && !isStalled(b)) return false;
    if (filter === 'completed' && !isCompleted(b)) return false;
    if (volunteerFilter && b.assignedVolunteerId !== volunteerFilter) return false;
    if (areaFilter && b.area !== areaFilter) return false;
    if (sabhaFilter === '__none__' && b.eventDate) return false;
    if (sabhaFilter && sabhaFilter !== '__none__' && b.eventDate !== sabhaFilter) return false;
    if (matches && !matches.has(b.id)) return false;
    return true;
  }), [perBatch, filter, isStalled, isCompleted, volunteerFilter, areaFilter, sabhaFilter, matches]);

  // 100 cards, each with a progress bar and an assign dropdown, is a slow first
  // paint for a list nobody scrolls to the bottom of. The cap is generous enough
  // that a normal week never hits it, and says what it is hiding.
  const CARD_CAP = 40;
  const shown = showAll ? visible : visible.slice(0, CARD_CAP);
  // Looked up in perBatch, not in `visible`: typing in the search box while the
  // editor is open must not empty the modal it is filling.
  const editing = useMemo(() => perBatch.find((b) => b.id === editingId) || null, [perBatch, editingId]);

  // PHASE 49 — the batches eligible for auto-assign: unassigned AND writable by
  // this person. Filtering on canEditBatch here (not just in the modal) means a
  // scoped moderator is never offered a city-wide batch the rules would refuse.
  const autoPool = useMemo(
    () => perBatch.filter((b) => !b.assignedVolunteerId && canEditBatch(b, scope)),
    [perBatch, scope],
  );

  // How many batches each volunteer already holds, so the auto-assign dialog can
  // say "holds 2 now" next to a name and spread the next round off that base.
  const heldCountById = useMemo(() => {
    const m = {};
    perBatch.forEach((b) => {
      if (b.assignedVolunteerId) m[b.assignedVolunteerId] = (m[b.assignedVolunteerId] || 0) + 1;
    });
    return m;
  }, [perBatch]);

  // PHASE 49 — orphan cleanup. A batch's `missing` count is the ids it lists that
  // no longer resolve to a contact (deleted from the directory, re-imported under
  // a new id) — the "N unknown" on a card. Gated on loadedOnce: before the first
  // progress fetch `members` is empty, so EVERY id would look missing and the
  // tool would offer to empty every batch. Only writable batches are included.
  const orphanPlan = useMemo(() => {
    if (!loadedOnce) return [];
    return perBatch
      .filter((b) => b.missing > 0 && canEditBatch(b, scope))
      .map((b) => ({
        batchId: b.id,
        name: b.name,
        remove: (b.individualIds || []).filter((id) => !members[id]),
      }))
      .filter((p) => p.remove.length > 0);
  }, [perBatch, members, loadedOnce, scope]);
  const orphanTotal = useMemo(() => orphanPlan.reduce((n, p) => n + p.remove.length, 0), [orphanPlan]);

  // PHASE 49 — workload: one row per volunteer who holds a batch, so "who has the
  // most on their plate, and who's been sitting on an old one" is answerable
  // without opening every card. All from perBatch — no extra reads.
  const workload = useMemo(() => {
    const m = new Map();
    perBatch.forEach((b) => {
      const vid = b.assignedVolunteerId;
      if (!vid) return;
      const cur = m.get(vid) || { volunteerId: vid, batches: 0, contacts: 0, called: 0, pending: 0, oldest: 0 };
      cur.batches += 1;
      cur.contacts += b.total;
      cur.called += b.called;
      cur.pending += b.pending;
      const ms = toMillis(b.assignedAt);
      if (ms && (cur.oldest === 0 || ms < cur.oldest)) cur.oldest = ms;
      m.set(vid, cur);
    });
    return [...m.values()]
      .map((w) => ({
        ...w,
        name: volunteerName(w.volunteerId) || 'Unknown volunteer',
        pct: w.called + w.pending ? Math.round((w.called / (w.called + w.pending)) * 100) : 0,
      }))
      .sort((a, b) => b.contacts - a.contacts);
  }, [perBatch, volunteerName]);

  const toggleSelected = (id) => setSelectedIds((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const editableVisible = useMemo(
    () => visible.filter((b) => canEditBatch(b, scope)),
    [visible, scope],
  );

  const selectedBatches = useMemo(
    () => perBatch.filter((b) => selectedIds.has(b.id) && canEditBatch(b, scope)),
    [perBatch, selectedIds, scope],
  );

  async function openBulkRepoint() {
    setRepointOpen(true);
    try {
      const rows = await getRecentEventsForReports(30);
      const inScope = rows.filter((e) => eventInScope(scope, e));
      setRepointEvents(inScope);
      const upcoming = pickUpcomingEvent(inScope);
      setRepointEventId(upcoming?.id || inScope[0]?.id || '');
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    }
  }

  async function commitBulkRepoint() {
    const ev = repointEvents.find((e) => e.id === repointEventId);
    if (!ev || !selectedBatches.length) return;
    setBulkBusy(true);
    try {
      const res = await repointBatches({
        batchIds: selectedBatches.map((b) => b.id),
        eventId: ev.id,
        eventDate: ev.date || null,
      });
      showToast({ type: 'success', message: `Re-pointed ${res.updated} batch${res.updated === 1 ? '' : 'es'} to ${ev.date || 'selected sabha'}.` });
      setRepointOpen(false);
      setSelectedIds(new Set());
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkUnassign() {
    const assigned = selectedBatches.filter((b) => b.assignedVolunteerId);
    if (!assigned.length) return;
    const ok = await confirmDialog({
      title: `Unassign ${assigned.length} selected batch${assigned.length === 1 ? '' : 'es'}?`,
      message: 'Contacts keep their call statuses and notes. The batches return to the unassigned pool.',
      confirmText: 'Unassign',
    });
    if (!ok) return;
    setBulkBusy(true);
    try {
      await Promise.all(assigned.map((b) => unassignBatch({ batchId: b.id })));
      showToast({ type: 'success', message: `Unassigned ${assigned.length} batch${assigned.length === 1 ? '' : 'es'}.` });
      setSelectedIds(new Set());
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDelete() {
    if (!selectedBatches.length) return;
    const ok = await confirmDialog({
      title: `Delete ${selectedBatches.length} selected batch${selectedBatches.length === 1 ? '' : 'es'}?`,
      message: 'Contacts keep their statuses and history — only these batch assignments are deleted.',
      confirmText: 'Delete selected',
      tone: 'danger',
    });
    if (!ok) return;
    setBulkBusy(true);
    try {
      await Promise.all(selectedBatches.map((b) => deleteBatch(b.id)));
      showToast({ type: 'success', message: `Deleted ${selectedBatches.length} batch${selectedBatches.length === 1 ? '' : 'es'}.` });
      setSelectedIds(new Set());
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBulkBusy(false);
    }
  }

  const shareSummaryText = useMemo(() => {
    const titleMandal = mandalFilter && mandalFilter !== '__none__' ? mandalFilter : 'All Mandals';
    const sabhaPart = sabhaFilter && sabhaFilter !== '__none__' ? ` · Sabha ${sabhaFilter}` : '';
    const vTotals = computeBatchStats(visible, members).totals;
    const byVol = new Map();
    let unassigned = 0;
    visible.forEach((b) => {
      if (!b.assignedVolunteerId) { unassigned += 1; return; }
      const name = volunteerName(b.assignedVolunteerId);
      const cur = byVol.get(name) || { batches: 0, called: 0, total: 0 };
      cur.batches += 1;
      cur.called += b.called;
      cur.total += b.called + b.pending;
      byVol.set(name, cur);
    });
    const lines = [
      `*${titleMandal}${sabhaPart} — Calling Progress*`,
      `Batches: ${vTotals.batches} | Contacts: ${vTotals.contacts} | Called: ${vTotals.progressPct}%`,
      '',
    ];
    [...byVol.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([name, s]) => {
        const pct = s.total ? Math.round((s.called / s.total) * 100) : 0;
        lines.push(`• ${name}: ${s.called}/${s.total} (${pct}%) [${s.batches}b]`);
      });
    if (unassigned > 0) lines.push(`• Unassigned: ${unassigned} batch${unassigned === 1 ? '' : 'es'}`);
    return lines.join('\n');
  }, [visible, members, mandalFilter, sabhaFilter, volunteerName]);

  async function handleCleanOrphans() {
    if (!orphanPlan.length) return;
    const ok = await confirmDialog({
      title: `Remove ${orphanTotal} dead reference${orphanTotal === 1 ? '' : 's'}?`,
      message: `${orphanTotal} contact${orphanTotal === 1 ? '' : 's'} across ${orphanPlan.length} batch${orphanPlan.length === 1 ? '' : 'es'} no longer exist in the directory but are still listed (the “N unknown” on a card). This drops only those dead references — no live contact is touched.`,
      confirmText: 'Clean up',
    });
    if (!ok) return;
    setCleaning(true);
    let removed = 0;
    const failures = [];
    for (const p of orphanPlan) {
      try {
        await editBatchContacts({ batchId: p.batchId, remove: p.remove, editedBy: volunteer?.id });
        removed += p.remove.length;
      } catch (err) {
        failures.push(err?.message || 'a batch could not be cleaned');
      }
    }
    setCleaning(false);
    if (removed) showToast({ type: 'success', message: `Removed ${removed} dead reference${removed === 1 ? '' : 's'}.` });
    if (failures.length) {
      showToast({ type: 'error', message: `${failures.length} batch${failures.length === 1 ? '' : 'es'} could not be cleaned — ${failures[0]}` });
    }
    loadMembers(allIds);
  }

  async function handleAssign(batch, volunteerId) {
    if (!volunteerId) return;
    if (resetOnAssign) {
      const ok = await confirmDialog({
        title: `Assign “${batch.name}” with call history cleared?`,
        message: `“Clear call history” is on. Assigning to ${volunteerName(volunteerId)} will ERASE the status and reference of all ${batch.total} contacts in it. This cannot be undone.`,
        confirmText: 'Assign & clear',
        tone: 'danger',
      });
      if (!ok) return;
    }

    setBusyId(batch.id);
    try {
      const res = await assignBatch({
        batchId: batch.id, volunteerId, assignedBy: volunteer?.id, resetStatuses: resetOnAssign,
      });
      showToast({
        type: 'success',
        message: res.reset
          ? `Assigned to ${volunteerName(volunteerId)} · cleared ${res.reset} statuses.`
          : `Assigned to ${volunteerName(volunteerId)}.`,
      });
      if (res.reset) loadMembers(allIds);
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnassign(batch) {
    setBusyId(batch.id);
    try {
      await unassignBatch({ batchId: batch.id });
      showToast({ type: 'success', message: `"${batch.name}" is now unassigned.` });
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(batch) {
    const ok = await confirmDialog({
      title: `Delete “${batch.name}”?`,
      message: `The ${batch.total} contacts in it keep their status and history — only the assignment is removed.`,
      confirmText: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setBusyId(batch.id);
    try {
      await deleteBatch(batch.id);
      showToast({ type: 'success', message: 'Batch deleted.' });
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    } finally {
      setBusyId(null);
    }
  }

  async function commitRename(batch) {
    const name = renameValue.trim();
    setRenaming(null);
    if (!name || name === batch.name) return;
    try {
      await renameBatch({ batchId: batch.id, name });
    } catch (err) {
      showToast({ type: 'error', message: err.message });
    }
  }

  if (loading) return <p className="text-sm text-slate-400">Loading batches…</p>;

  if (batches.length === 0) {
    return (
      <Card className="px-4 py-10 text-center">
        <p className="text-sm font-medium text-slate-600">No batches yet</p>
        <p className="mt-1 text-xs text-slate-400">Use the Generate tab to split an area into batches.</p>
      </Card>
    );
  }

  // Batches exist but none are in this person's territory. Saying so explicitly
  // matters — an empty list otherwise reads as "generation failed".
  if (scopedBatches.length === 0) {
    return (
      <Card className="px-4 py-10 text-center">
        <p className="text-sm font-medium text-slate-600">No batches in your area or mandal</p>
        <p className="mt-1 text-xs text-slate-400">
          There are {batches.length} batches in total, none of them for {describeScope(scope)}.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {!scope?.unrestricted && (
        <p className="rounded-lg border border-sky-100 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-800">
          Showing the batches for <strong>{describeScope(scope)}</strong> plus any batch assigned to you.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile
          label={mandalFilter && mandalFilter !== '__none__' ? `${mandalFilter} Batches` : 'Batches'}
          value={totals.batches}
          active={filter === 'all'}
          onClick={() => setFilter('all')}
        />
        <Tile
          label="Unassigned"
          value={totals.unassigned}
          tone={totals.unassigned ? 'text-amber-600' : 'text-slate-900'}
          active={filter === 'unassigned'}
          onClick={() => setFilter((f) => (f === 'unassigned' ? 'all' : 'unassigned'))}
        />
        <Tile
          label="Contacts"
          value={totals.contacts}
          active={false}
          onClick={() => setFilter('all')}
        />
        <Tile
          label="Called"
          value={`${totals.progressPct}%`}
          tone="text-emerald-600"
          active={filter === 'assigned'}
          onClick={() => setFilter((f) => (f === 'assigned' ? 'all' : 'assigned'))}
        />
      </div>

      {/* PHASE 49 — roster-level actions. Each shows only when it has something to
          do: auto-assign when there are unassigned batches you can write, clean-up
          when there are dead references. Workload is always offered. */}
      <div className="flex flex-wrap items-center gap-2">
        {autoPool.length > 0 && (
          <button
            onClick={() => setAutoOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-semibold text-orange-700 hover:bg-orange-100"
          >
            <Zap className="h-3.5 w-3.5" /> Auto-assign {autoPool.length} batch{autoPool.length === 1 ? '' : 'es'}
          </button>
        )}
        <button
          onClick={() => setShowWorkload((s) => !s)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium',
            showWorkload ? 'border-slate-300 bg-slate-900 text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50',
          )}
        >
          <BarChart3 className="h-3.5 w-3.5" /> Workload
        </button>
        {visible.length > 0 && (
          <button
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <Share2 className="h-3.5 w-3.5" /> Share Summary
          </button>
        )}
        {stalledCount > 0 && (
          <button
            onClick={() => setFilter((f) => (f === 'stalled' ? 'all' : 'stalled'))}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium',
              filter === 'stalled'
                ? 'border-rose-300 bg-rose-600 text-white'
                : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5" /> {stalledCount} Stalled
          </button>
        )}
        {orphanTotal > 0 && (
          <button
            onClick={handleCleanOrphans}
            disabled={cleaning}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
          >
            <Eraser className="h-3.5 w-3.5" /> {cleaning ? 'Cleaning…' : `Clean ${orphanTotal} unknown`}
          </button>
        )}
      </div>

      {showWorkload && (
        <Card className="p-3.5">
          <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <BarChart3 className="h-3.5 w-3.5 text-slate-400" /> Workload by volunteer
          </p>
          {workload.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">No batches are assigned yet.</p>
          ) : (
            <div className="space-y-2.5">
              {workload.map((w) => (
                <div key={w.volunteerId} className="flex items-center gap-3">
                  <span className="w-24 shrink-0 truncate text-xs font-medium text-slate-700 sm:w-28" title={w.name}>{w.name}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${w.pct}%` }} />
                  </div>
                  <span className="w-9 shrink-0 text-right text-[11px] font-semibold text-slate-600">{w.pct}%</span>
                  <span className="w-32 shrink-0 text-right text-[11px] leading-tight text-slate-400 sm:w-40">
                    {w.batches} batch{w.batches === 1 ? '' : 'es'} · {w.contacts} contact{w.contacts === 1 ? '' : 's'}
                    {w.oldest > 0 && <span className="block">oldest {sinceLabel(w.oldest)}</span>}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Mandal quick-switch pills — keeps Yuvak, Sanyukt, Bal, etc. separated cleanly */}
      {(mandalOptions.length > 0 || mandalCounts.untagged > 0) && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible sm:pb-0">
          <button
            type="button"
            onClick={() => { setMandalFilter(''); setShowAll(false); }}
            className={cn(
              'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              !mandalFilter
                ? 'border-orange-500 bg-orange-50 text-orange-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
            )}
          >
            All Mandals ({scopedBatches.length})
          </button>
          {mandalOptions.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMandalFilter(mandalFilter === m ? '' : m); setShowAll(false); }}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                mandalFilter === m
                  ? 'border-orange-500 bg-orange-50 text-orange-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              )}
            >
              {m} ({mandalCounts.map[m] || 0})
            </button>
          ))}
          {mandalCounts.untagged > 0 && (
            <button
              type="button"
              onClick={() => { setMandalFilter(mandalFilter === '__none__' ? '' : '__none__'); setShowAll(false); }}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                mandalFilter === '__none__'
                  ? 'border-orange-500 bg-orange-50 text-orange-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
              )}
            >
              No Mandal ({mandalCounts.untagged})
            </button>
          )}
        </div>
      )}

      {/* ── Search ───────────────────────────────────────────────────────────
          Its own row rather than sharing the filter line: it is the primary tool
          once the roster is long, and on a phone a fourth control on that line
          left every dropdown reading just "Any". */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setShowAll(false); }}
          placeholder="Search batches — name, number, area, mandal, volunteer, or a contact inside"
          className="h-10 w-full rounded-lg border border-slate-200 bg-white pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-300 focus:outline-none focus:ring-1 focus:ring-slate-300"
        />
        {search && (
          <button
            onClick={() => setSearch('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Full width on a phone, then the selects get a two-up grid of their
            own below. Sharing one flex line, the segmented control took 200px
            of 343 and left the dropdowns ~45px each — both read just "Any". */}
        <div className="flex w-full overflow-x-auto rounded-lg border border-slate-200 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:w-auto">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              onClick={() => setFilter(f.key)}
              className={cn(
                'shrink-0 flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-none',
                filter === f.key ? 'bg-slate-900 text-white' : 'text-slate-500 hover:text-slate-700',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center">
          {(sabhaOptions.dates.length > 0 || sabhaOptions.hasNoSabha) && (
            <Select value={sabhaFilter} onChange={(e) => setSabhaFilter(e.target.value)} className="min-w-0 sm:w-40">
              <option value="">Any sabha</option>
              {sabhaOptions.dates.map((d) => <option key={d} value={d}>Sabha: {d}</option>)}
              {sabhaOptions.hasNoSabha && <option value="__none__">No sabha set</option>}
            </Select>
          )}

          {areaOptions.length > 1 && (
            <Select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)} className="min-w-0 sm:w-40">
              <option value="">Any area</option>
              {areaOptions.map((a) => <option key={a} value={a}>{a}</option>)}
            </Select>
          )}

          {mandalOptions.length > 1 && (
            <Select value={mandalFilter} onChange={(e) => setMandalFilter(e.target.value)} className="min-w-0 sm:w-40">
              <option value="">Any mandal</option>
              {mandalOptions.map((m) => <option key={m} value={m}>{m}</option>)}
            </Select>
          )}

          <SearchableSelect
            value={volunteerFilter}
            onChange={setVolunteerFilter}
            emptyOption={{ label: 'Any volunteer' }}
            searchPlaceholder="Search volunteers…"
            options={volunteers.map((v) => ({ value: v.id, label: v.name }))}
            className="min-w-0 sm:w-44"
          />
        </div>

        <div className="ml-auto flex items-center gap-2">
          {/* PHASE 49 — how stale the numbers are, so a 0% batch reads as "nobody
              has called" and not "the page hasn't refreshed since this morning". */}
          {loadedOnce && refreshedAt > 0 && !statsLoading && (
            <span className="text-[11px] text-slate-400">progress {sinceLabel(refreshedAt)}</span>
          )}
          <button
            onClick={() => loadMembers(allIds)}
            disabled={statsLoading}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', statsLoading && 'animate-spin')} />
            {statsLoading ? 'Refreshing…' : 'Refresh progress'}
          </button>
        </div>
      </div>

      <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
        <input
          type="checkbox"
          checked={resetOnAssign}
          onChange={(e) => setResetOnAssign(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-300 accent-amber-600"
        />
        <span>
          <strong className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" /> Clear call history when assigning</strong>
          <span className="mt-0.5 block text-amber-800">
            Off by default. The old Sevak Call app always did this and it silently destroyed the status
            and notes of everyone in a batch each time it changed hands. Only switch it on for a genuinely
            fresh calling round.
          </span>
        </span>
      </label>

      {/* Bulk selection bar */}
      {editableVisible.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (selectedBatches.length === editableVisible.length) setSelectedIds(new Set());
                else setSelectedIds(new Set(editableVisible.map((b) => b.id)));
              }}
              className="font-medium text-slate-700 hover:text-orange-600"
            >
              {selectedBatches.length === editableVisible.length && editableVisible.length > 0
                ? 'Clear selection'
                : `Select all ${editableVisible.length} shown`}
            </button>
            {selectedBatches.length > 0 && (
              <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800">
                {selectedBatches.length} selected
              </span>
            )}
          </div>
          {selectedBatches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={openBulkRepoint}>
                <CalendarClock className="h-3.5 w-3.5" /> Re-point to Sabha
              </Button>
              <Button variant="secondary" size="sm" disabled={bulkBusy || !selectedBatches.some((b) => b.assignedVolunteerId)} onClick={handleBulkUnassign}>
                <UserMinus className="h-3.5 w-3.5" /> Unassign
              </Button>
              <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={handleBulkDelete} className="border-rose-200 text-rose-700 hover:bg-rose-50">
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </Button>
            </div>
          )}
        </div>
      )}

      {/* How much of the roster is on screen. Silent truncation on a filtered list
          reads as "that's all there is", which is how a batch gets cut twice. */}
      {(search || visible.length !== perBatch.length) && (
        <p className="text-[11px] text-slate-400">
          Showing <strong className="font-semibold text-slate-600">{shown.length}</strong>
          {shown.length !== visible.length && ` of ${visible.length}`} matching batch{visible.length === 1 ? '' : 'es'}
          {' '}· {perBatch.length} in total
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {shown.map((b) => {
          const assignedName = volunteerName(b.assignedVolunteerId);
          const busy = busyId === b.id;
          // Why this card survived the search, when it wasn't the batch itself
          // that matched. Without it a card with no visible connection to the
          // query looks like a broken filter.
          const matchedContact = matches?.get(b.id) || null;
          // Shown but not writable: see canEditBatch. A batch that spans every
          // area or every mandal is broader than a scoped moderator's territory,
          // so firestore.rules refuses the write. Better a disabled button with
          // a reason than a live one that fails.
          const editable = canEditBatch(b, scope);
          return (
            <Card key={b.id} className={cn('p-3.5', busy && 'opacity-60')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {renaming === b.id ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') commitRename(b); if (e.key === 'Escape') setRenaming(null); }}
                        className="h-8 min-w-0 flex-1 rounded border border-slate-200 px-2 text-sm"
                      />
                      <button onClick={() => commitRename(b)} aria-label="Save name" className="rounded p-1 text-emerald-600 hover:bg-emerald-50"><Check className="h-4 w-4" /></button>
                      <button onClick={() => setRenaming(null)} aria-label="Cancel" className="rounded p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      {editable && (
                        <input
                          type="checkbox"
                          checked={selectedIds.has(b.id)}
                          onChange={() => toggleSelected(b.id)}
                          aria-label={`Select ${b.name}`}
                          className="h-4 w-4 shrink-0 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                        />
                      )}
                      <p className="truncate text-sm font-semibold text-slate-900">{b.name}</p>
                      {editable && (
                        <button
                          onClick={() => { setRenaming(b.id); setRenameValue(b.name || ''); }}
                          aria-label="Rename batch"
                          className="shrink-0 rounded p-1 text-slate-300 hover:bg-slate-100 hover:text-slate-500"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-slate-400">
                    <span>{b.area || 'All areas'}</span>
                    {b.mandal && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">{b.mandal}</span>
                    )}
                    {b.eventDate && (
                      <span className="rounded bg-sky-50 px-1.5 py-0.5 font-medium text-sky-700">Sabha: {b.eventDate}</span>
                    )}
                    <span>· {b.total} contact{b.total === 1 ? '' : 's'}</span>
                    {b.missing > 0 && <span>· {b.missing} unknown</span>}
                  </p>
                  {matchedContact && (
                    <p className="mt-1 inline-flex items-center gap-1 rounded bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                      <Search className="h-3 w-3" /> contains {matchedContact}
                    </p>
                  )}
                </div>

                {editable && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      onClick={() => setEditingId(b.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                    >
                      <Users className="h-3.5 w-3.5" /> Edit contacts
                    </button>
                    <button onClick={() => handleDelete(b)} aria-label="Delete batch" className="rounded p-1.5 text-slate-300 hover:bg-rose-50 hover:text-rose-500">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>{b.called} called · {b.pending} pending</span>
                  <span className="font-medium">{b.progressPct}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${b.progressPct}%` }} />
                </div>

                {/* PHASE 42 — WHAT the calls actually produced, per batch.
                    "28 called · 12 pending" says a batch was worked; it does not
                    say whether those 28 said yes. Two batches at the same 70%
                    can mean "nineteen coming" or "nineteen not interested", and
                    that difference is the entire point of the round — it was
                    only visible by opening each batch one at a time.
                    Sorted by count so the dominant outcome leads. */}
                {b.called > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {Object.entries(b.statusCounts || {})
                      .sort((x, y) => y[1] - x[1])
                      .map(([value, count]) => (
                        <span
                          key={value}
                          title={`${outcomeVocab.label(value)} — ${count} of ${b.total}`}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium',
                            outcomeVocab.colorClasses(value),
                          )}
                        >
                          {outcomeVocab.emoji(value) && <span aria-hidden="true">{outcomeVocab.emoji(value)}</span>}
                          <span className="max-w-[9rem] truncate">{outcomeVocab.label(value)}</span>
                          <span className="tabular-nums font-semibold">{count}</span>
                        </span>
                      ))}
                    {b.pending > 0 && (
                      <span
                        title={`Not called yet — ${b.pending} of ${b.total}`}
                        className="inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500"
                      >
                        Not called <span className="tabular-nums font-semibold">{b.pending}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                {b.assignedVolunteerId ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700">
                      <UserPlus className="h-3 w-3" /> {assignedName}
                    </span>
                    {editable && (
                      <button
                        onClick={() => handleUnassign(b)}
                        disabled={busy}
                        className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-50 disabled:opacity-50 sm:ml-auto"
                      >
                        <UserMinus className="h-3.5 w-3.5" /> Unassign
                      </button>
                    )}
                  </>
                ) : !editable ? null : (() => {
                  // Volunteers whose own area/mandal covers this batch first, in
                  // a labelled group. With 22 volunteers and 8 mandals, scanning
                  // one flat alphabetical list is how a batch ends up with the
                  // wrong caller — and a search box is how you stop scanning at 80.
                  const active = volunteers.filter((v) => v.isActive !== false);
                  const fits = active.filter((v) => volunteerFitsBatch(v, b));
                  const rest = active.filter((v) => !fits.includes(v));
                  const toOpts = (list) => list.map((v) => ({ value: v.id, label: v.name }));
                  return (
                    <SearchableSelect
                      value=""
                      disabled={busy}
                      onChange={(v) => handleAssign(b, v)}
                      placeholder="Assign to a volunteer…"
                      searchPlaceholder="Search volunteers…"
                      className="sm:w-64"
                      groups={[
                        ...(fits.length ? [{ label: 'Assigned to this area / mandal', options: toOpts(fits) }] : []),
                        ...(rest.length ? [{ label: fits.length ? 'Other volunteers' : 'All volunteers', options: toOpts(rest) }] : []),
                      ]}
                    />
                  );
                })()}
              </div>

              {!editable && (
                <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] text-slate-500">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                  <span>Read-only for you — {readOnlyReason(b)}. An admin can assign, rename or delete it.</span>
                </p>
              )}
            </Card>
          );
        })}

        {visible.length === 0 && (
          <p className="rounded-lg border border-slate-100 px-4 py-8 text-center text-sm text-slate-400">
            {search
              ? <>No batch matches “{search}” — not by name, area, mandal, volunteer, or a contact inside it.</>
              : 'No batches match these filters.'}
          </p>
        )}

        {!showAll && visible.length > shown.length && (
          <button
            onClick={() => setShowAll(true)}
            className="w-full rounded-lg border border-dashed border-slate-200 py-2.5 text-xs font-medium text-slate-500 hover:bg-slate-50"
          >
            Show the remaining {visible.length - shown.length} batch{visible.length - shown.length === 1 ? '' : 'es'}
          </button>
        )}
      </div>

      {/* One editor for the whole list, driven by which card asked for it — forty
          mounted-but-closed modals is forty copies of its state. */}
      <BatchContactsEditor
        open={Boolean(editing)}
        batch={editing}
        members={members}
        batches={batches}
        onClose={() => setEditingId(null)}
      />

      {/* PHASE 49 — deals the unassigned batches across the ticked callers. Reads
          the already-loaded pool/held counts; the commit is the ordinary
          assignBatch per batch, so scope rules and the assignedAt stamp hold. */}
      <BatchAutoAssign
        open={autoOpen}
        onClose={() => setAutoOpen(false)}
        pool={autoPool}
        volunteers={volunteers}
        assignedBy={volunteer?.id}
        heldCountById={heldCountById}
        onAssigned={() => loadMembers(allIds)}
      />

      <Modal open={repointOpen} onClose={() => setRepointOpen(false)} title={`Re-point ${selectedBatches.length} selected batch${selectedBatches.length === 1 ? '' : 'es'}`} size="sm">
        <p className="mb-3 text-xs text-slate-500">
          Rolls the selected batches forward to a new sabha. Assignments, contacts, and call history stay untouched.
        </p>
        <Select value={repointEventId} onChange={(e) => setRepointEventId(e.target.value)}>
          {repointEvents.map((e) => (
            <option key={e.id} value={e.id}>
              {e.date || '????'} — {e.title || 'Sabha'}{e.mandal ? ` (${e.mandal})` : ''}
            </option>
          ))}
        </Select>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRepointOpen(false)}>Cancel</Button>
          <Button variant="accent" disabled={!repointEventId || bulkBusy} onClick={commitBulkRepoint}>
            {bulkBusy ? 'Re-pointing…' : 'Re-point batches'}
          </Button>
        </div>
      </Modal>

      <Modal open={shareOpen} onClose={() => setShareOpen(false)} title="Share Calling Progress" size="sm">
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
          {shareSummaryText}
        </pre>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              navigator.clipboard?.writeText(shareSummaryText);
              showToast({ type: 'success', message: 'Summary copied to clipboard.' });
            }}
          >
            <Copy className="h-3.5 w-3.5" /> Copy Text
          </Button>
          <a
            href={`https://wa.me/?text=${encodeURIComponent(shareSummaryText)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <MessageCircle className="h-3.5 w-3.5" /> Open WhatsApp
          </a>
        </div>
      </Modal>
    </div>
  );
}
