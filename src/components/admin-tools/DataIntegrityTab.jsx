// src/components/admin-tools/DataIntegrityTab.jsx — Attio redesign.
//
// PHASE 24 — READS. Finding duplicate phone numbers means comparing every contact
// against every other one, so this screen genuinely needs the whole collection —
// ~3,100 documents, against a daily allowance of 50,000. That was fine as a
// deliberate audit and ruinous as a side effect, and it was the latter: Data
// Integrity is the DEFAULT Admin Tools tab, so merely opening Admin Tools to change
// an email template spent 6% of the day's reads on a scan nobody asked for.
//
// The scan is now behind a button. The listener lives in the inner component, so
// until someone presses it no query exists at all. Pressing it is free if the
// Contacts page is already open in this session — both use the same shared
// listener (see useAllContacts).
//
// PHASE 41 — the Duplicates tab is now a MERGE tab (MergeDuplicatesPanel). It
// used to group on the phone number alone and offer "Delete this one", which
// read as "delete three of these four people" for the ordinary case of a family
// sharing a handset, and threw away attendance history even when the duplicate
// was real. The delete affordance is gone from this screen entirely — deleting a
// contact is a Contacts-page action, and it is not what any of this needs.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PartyPopper, MapPin, ScanSearch } from 'lucide-react';
import { useAllContacts } from '../../hooks/useAllContacts';
import { useAuth } from '../../hooks/usePermissions';
import { describeScope, SCOPE_KINDS } from '../../lib/scope';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { findLikelyDuplicates, findMissingInfo, findMissingAreaInHousehold } from '../../services/integrityService';
import { backfillMemberAreas } from '../../services/bulkService';
import MergeDuplicatesPanel from './MergeDuplicatesPanel';
import DobRepairCard from './DobRepairCard';
import IndividualForm from '../individuals/IndividualForm';
import Modal from '../ui/Modal';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';

/**
 * The gate. Renders no query — mounting this component is free, which is what
 * makes it safe to leave as the default Admin Tools tab.
 */
export default function DataIntegrityTab() {
  const [scanning, setScanning] = useState(false);
  const { scope } = useAuth();
  // The scan reads through useAllContacts, so it has always covered exactly the
  // caller's scope — but the copy said "the whole contact list", which told a
  // mandal head their 12 duplicates were the city's 12. Say which it is.
  const scoped = !scope?.unrestricted && scope?.kind !== SCOPE_KINDS.NONE;

  if (!scanning) {
    return (
      <>
        <Card className="flex flex-col items-center gap-3 border-dashed p-10 text-center">
          <ScanSearch className="h-6 w-6 text-slate-300" />
          <div>
            <p className="text-sm font-medium text-slate-800">Data integrity scan</p>
            <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
              Finds records of the same person entered twice, contacts missing a number or Mandal,
              and household members with no Area.
              {scoped ? (
                <> It covers <span className="font-medium text-slate-600">{describeScope(scope)}</span> —
                the same contacts you see everywhere else — and any fix it offers touches only those.</>
              ) : (
                <> It has to compare every contact against every other one, so it
                loads the whole contact list — a few thousand reads out of the day&apos;s free 50,000.</>
              )}
              {' '}It doesn&apos;t run until you ask, and it&apos;s free if you already have Contacts open.
            </p>
          </div>
          <Button variant="accent" size="sm" onClick={() => setScanning(true)}>Run scan</Button>
        </Card>
        <DobRepairCard />
      </>
    );
  }

  return <IntegrityReport onClose={() => setScanning(false)} />;
}

function IntegrityReport({ onClose }) {
  const { contacts, loading, updateContact, deleteContact, bulkDeleteContacts } = useAllContacts();
  const { showToast } = useToast();
  const [tab, setTab] = useState('duplicates');
  const [backfilling, setBackfilling] = useState(false);
  // Missing-info tab: the contact currently being fixed inline (drives the modal),
  // the set of ids ticked for a bulk remove, and a guard while a delete is in
  // flight. Selection only ever holds standalone contacts — household members are
  // never removable from here (see renderMissingList), so bulk remove can never
  // orphan a household.
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [removing, setRemoving] = useState(false);

  const toggleSelect = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleSelectMany = (ids, checked) => setSelected((prev) => {
    const next = new Set(prev);
    ids.forEach((id) => { if (checked) next.add(id); else next.delete(id); });
    return next;
  });

  // Counted here so the tab label can carry a number; MergeDuplicatesPanel runs
  // the same memo on the same array, which React de-duplicates for free.
  const dupeCount = useMemo(
    () => findLikelyDuplicates(contacts).groups.filter((g) => g.confidence !== 'possible').length,
    [contacts],
  );
  const missing = useMemo(() => findMissingInfo(contacts), [contacts]);
  const missingArea = useMemo(() => findMissingAreaInHousehold(contacts), [contacts]);

  async function handleBackfillAreas() {
    const ok = await confirmDialog({
      title: `Copy the household’s Area onto ${missingArea.length} member(s)?`,
      message: 'This only fills blanks — it never overwrites an area already set.',
      confirmText: 'Fill blanks',
    });
    if (!ok) return;
    setBackfilling(true);
    try {
      const { updated, skippedNoHouseholdArea } = await backfillMemberAreas(missingArea);
      const extra = skippedNoHouseholdArea > 0 ? ` ${skippedNoHouseholdArea} skipped (their household has no Area set).` : '';
      showToast({ type: 'success', message: `Fixed ${updated} member area(s).${extra}` });
    } catch (err) {
      console.error(err);
      showToast({ type: 'error', message: "Couldn't backfill areas. Try again." });
    } finally {
      setBackfilling(false);
    }
  }

  // Fix inline: IndividualForm calls this with its assembled payload and closes
  // itself when we return a truthy result (updateContact resolves true/false).
  async function handleFix(payload) {
    if (!editing) return false;
    return updateContact(editing.id, payload);
  }

  // "removing if not require that person in list" — a single delete, only ever
  // offered on standalone contacts (household members get "Open household").
  async function handleRemoveOne(ind) {
    const ok = await confirmDialog({
      title: `Remove ${ind.name || 'this contact'}?`,
      message: 'This permanently deletes the contact. Household members are kept — open the household to edit them there.',
      confirmText: 'Remove',
      tone: 'danger',
    });
    if (!ok) return;
    await deleteContact(ind.id);
    setSelected((prev) => { const n = new Set(prev); n.delete(ind.id); return n; });
  }

  // "bulk selection so remove it in one click" — ids are pre-filtered to
  // standalone contacts by the caller, so this never touches a household member.
  async function handleRemoveSelected(ids) {
    if (ids.length === 0) return;
    const ok = await confirmDialog({
      title: `Remove ${ids.length} contact${ids.length === 1 ? '' : 's'}?`,
      message: 'This permanently deletes the selected contacts. Anyone in a Household is left untouched.',
      confirmText: `Remove ${ids.length}`,
      tone: 'danger',
    });
    if (!ok) return;
    setRemoving(true);
    try {
      await bulkDeleteContacts(ids);
      setSelected(new Set());
    } finally {
      setRemoving(false);
    }
  }

  // One renderer for both missing-info lists (phone, mandal). A row is removable
  // only when it has no householdId; the "select shown" box and the bulk button
  // act on the removable rows in view. Called as a function, not mounted as a
  // component, so it shares this component's state without extra hooks.
  function renderMissingList(heading, list, emptyText) {
    const visible = list.slice(0, 50);
    const visibleRemovable = visible.filter((ind) => !ind.householdId).map((i) => i.id);
    const allShownSelected = visibleRemovable.length > 0 && visibleRemovable.every((id) => selected.has(id));
    const selectedHere = list.filter((ind) => selected.has(ind.id) && !ind.householdId).map((i) => i.id);
    return (
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-slate-700">{heading} ({list.length})</p>
          <div className="flex items-center gap-3">
            {visibleRemovable.length > 0 && (
              <label className="flex items-center gap-1.5 text-xs text-slate-500">
                <input type="checkbox" checked={allShownSelected} onChange={(e) => toggleSelectMany(visibleRemovable, e.target.checked)} className="rounded border-slate-300" />
                Select shown
              </label>
            )}
            {selectedHere.length > 0 && (
              <Button variant="danger" size="sm" onClick={() => handleRemoveSelected(selectedHere)} disabled={removing}>
                {removing ? 'Removing…' : `Remove selected (${selectedHere.length})`}
              </Button>
            )}
          </div>
        </div>
        {list.length === 0 ? <p className="text-sm text-slate-400">{emptyText}</p> : (
          <div className="space-y-1">
            {visible.map((ind) => (
              <div key={ind.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm">
                <div className="flex min-w-0 items-center gap-2">
                  {!ind.householdId && (
                    <input type="checkbox" checked={selected.has(ind.id)} onChange={() => toggleSelect(ind.id)} className="rounded border-slate-300" />
                  )}
                  <span className="truncate">{ind.name || <span className="text-slate-400">(no name)</span>}</span>
                  {ind.householdId && <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">Household</span>}
                </div>
                <div className="flex shrink-0 items-center gap-3 text-xs">
                  <button type="button" onClick={() => setEditing(ind)} className="font-medium text-orange-600 hover:underline">Fix</button>
                  {ind.householdId ? (
                    <Link to={`/households/${ind.householdId}`} className="text-slate-500 hover:underline">Open household</Link>
                  ) : (
                    <button type="button" onClick={() => handleRemoveOne(ind)} className="text-rose-600 hover:underline">Remove</button>
                  )}
                </div>
              </div>
            ))}
            {list.length > 50 && <p className="text-xs text-slate-400">+{list.length - 50} more…</p>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button onClick={() => setTab('duplicates')} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'duplicates' ? 'bg-orange-50 text-orange-700' : 'text-slate-500 hover:bg-slate-50'}`}>Duplicate records ({dupeCount})</button>
        <button onClick={() => setTab('missing')} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'missing' ? 'bg-orange-50 text-orange-700' : 'text-slate-500 hover:bg-slate-50'}`}>Missing info ({missing.missingPhone.length + missing.missingMandal.length})</button>
        <button onClick={() => setTab('area')} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${tab === 'area' ? 'bg-orange-50 text-orange-700' : 'text-slate-500 hover:bg-slate-50'}`}>Missing area ({missingArea.length})</button>
        <span className="ml-auto flex items-center gap-3 text-xs text-slate-400">
          {loading ? 'Scanning…' : `${contacts.length} contacts scanned`}
          <button onClick={onClose} className="font-medium text-slate-500 hover:text-slate-700">Close</button>
        </span>
      </div>

      {tab === 'duplicates' && <MergeDuplicatesPanel contacts={contacts} />}

      {tab === 'missing' && (
        <div className="space-y-6">
          {renderMissingList('Missing or invalid phone number', missing.missingPhone, 'None — everyone has a valid 10-digit number.')}
          {renderMissingList('Missing Mandal', missing.missingMandal, 'None — everyone has a Mandal assigned.')}
        </div>
      )}

      {tab === 'area' && (
        <div>
          <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 border-orange-200 bg-orange-50/40 p-4">
            <div className="flex items-start gap-2.5">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-orange-600" />
              <div>
                <p className="text-sm font-medium text-slate-800">Members in a household with no Area</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  These inherit their household's Area. New members do this automatically now;
                  this one-time fix backfills members added before that change. Blanks only — it never overwrites an existing area.
                </p>
              </div>
            </div>
            <Button variant="accent" size="sm" onClick={handleBackfillAreas} disabled={backfilling || missingArea.length === 0}>
              {backfilling ? 'Fixing…' : `Fix missing areas (${missingArea.length})`}
            </Button>
          </Card>

          {missingArea.length === 0 ? (
            <p className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-slate-200 py-10 text-sm text-slate-400"><PartyPopper className="h-4 w-4" /> Every household member has an Area.</p>
          ) : (
            <div className="space-y-1">
              {missingArea.slice(0, 50).map((ind) => (
                <div key={ind.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm">
                  <span>{ind.name}</span>
                  <Link to={`/households/${ind.householdId}`} className="text-xs text-orange-600 hover:underline">View household</Link>
                </div>
              ))}
              {missingArea.length > 50 && <p className="text-xs text-slate-400">+{missingArea.length - 50} more…</p>}
            </div>
          )}
        </div>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing ? `Fix ${editing.name || 'contact'}` : 'Fix contact'}
      >
        {editing && (
          <IndividualForm
            individual={editing}
            onSubmit={handleFix}
            onCancel={() => setEditing(null)}
            withinHousehold={Boolean(editing.householdId)}
          />
        )}
      </Modal>
    </div>
  );
}
