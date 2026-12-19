// src/components/admin-tools/CampaignsTab.jsx
import { useState, useEffect } from 'react';
import { collection, doc, onSnapshot, setDoc, deleteDoc, getDocs, query, where, writeBatch, serverTimestamp } from 'firebase/firestore';
import { Plus, Trash2, Pencil, X, Check, Calendar } from 'lucide-react';
import { db } from '../../lib/firebase';
import { useAuth } from '../../hooks/usePermissions';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { Button } from '../ui/Button';
import { Input, Label } from '../ui/Input';
import { cn } from '../../lib/cn';

function localTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addMonthsIso(baseIso, months) {
  const base = baseIso ? new Date(`${baseIso}T00:00:00`) : new Date();
  if (Number.isNaN(base.getTime())) return '';
  const d = new Date(base.getFullYear(), base.getMonth() + months, base.getDate());
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function campaignStatus(c, today) {
  const s = c.startDate || '';
  const e = c.endDate || '';
  if (!s && !e) return null;
  if (e && e < today) return { label: 'Ended', cls: 'bg-slate-100 text-slate-600' };
  if (s && s > today) return { label: 'Upcoming', cls: 'bg-sky-50 text-sky-700' };
  return { label: 'Active now', cls: 'bg-emerald-50 text-emerald-700' };
}

export default function CampaignsTab() {
  const [campaigns, setCampaigns] = useState([]);
  const [newCampaign, setNewCampaign] = useState('');
  const [startDate, setStartDate] = useState(() => localTodayIso());
  const [endDate, setEndDate] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editStart, setEditStart] = useState('');
  const [editEnd, setEditEnd] = useState('');
  const [processing, setProcessing] = useState(false);
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  useEffect(() => {
    return onSnapshot(collection(db, 'campaigns'), (snap) => {
      setCampaigns(
        snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '') || a.name.localeCompare(b.name)),
      );
    });
  }, []);

  async function handleAdd(e) {
    e.preventDefault();
    if (!hasPermission('manage_users')) return;
    const name = newCampaign.trim();
    if (!name) return;

    if (campaigns.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showToast({ type: 'warning', message: 'Campaign already exists.' });
      return;
    }
    if (startDate && endDate && endDate < startDate) {
      showToast({ type: 'warning', message: 'End date cannot be earlier than start date.' });
      return;
    }

    try {
      await setDoc(doc(db, 'campaigns', name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()), {
        name,
        startDate: startDate || null,
        endDate: endDate || null,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
      setNewCampaign('');
      setStartDate(localTodayIso());
      setEndDate('');
      showToast({ type: 'success', message: 'Campaign added.' });
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't add campaign." });
    }
  }

  async function handleSaveEdit(campaign) {
    const newName = editName.trim();
    if (!newName) return;

    if (editStart && editEnd && editEnd < editStart) {
      showToast({ type: 'warning', message: 'End date cannot be earlier than start date.' });
      return;
    }

    const nameChanged = newName.toLowerCase() !== campaign.name.toLowerCase();
    if (nameChanged && campaigns.some((c) => c.id !== campaign.id && c.name.toLowerCase() === newName.toLowerCase())) {
      showToast({ type: 'warning', message: 'Another campaign with this name already exists.' });
      return;
    }

    if (nameChanged) {
      const ok = await confirmDialog({
        title: `Rename “${campaign.name}” to “${newName}”?`,
        message: 'All events associated with it will also be updated.',
        confirmText: 'Save',
      });
      if (!ok) return;
    }

    setProcessing(true);
    try {
      let count = 0;
      if (nameChanged) {
        const eventsSnap = await getDocs(query(collection(db, 'padhramaniEvents'), where('campaign', '==', campaign.name)));
        let batch = writeBatch(db);
        eventsSnap.docs.forEach((d) => {
          batch.update(d.ref, { campaign: newName, updatedAt: serverTimestamp() });
          count++;
          if (count % 400 === 0) {
            batch.commit();
            batch = writeBatch(db);
          }
        });
        if (count % 400 !== 0) await batch.commit();
      }

      await setDoc(doc(db, 'campaigns', campaign.id), {
        name: newName,
        startDate: editStart || null,
        endDate: editEnd || null,
        updatedAt: serverTimestamp(),
      }, { merge: true });

      showToast({
        type: 'success',
        message: nameChanged ? `Campaign updated (${count} events renamed).` : 'Campaign dates updated.',
      });
      setEditingId(null);
    } catch (err) {
      console.error(err);
      showToast({ type: 'error', message: "Couldn't update campaign." });
    } finally {
      setProcessing(false);
    }
  }

  async function handleDelete(campaign) {
    const ok = await confirmDialog({
      title: `Delete campaign “${campaign.name}”?`,
      message: 'All associated events will be moved to ‘Uncategorized’.',
      confirmText: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    setProcessing(true);
    try {
      const eventsSnap = await getDocs(query(collection(db, 'padhramaniEvents'), where('campaign', '==', campaign.name)));
      let batch = writeBatch(db);
      let count = 0;

      eventsSnap.docs.forEach((d) => {
        batch.update(d.ref, { campaign: '', updatedAt: serverTimestamp() });
        count++;
        if (count % 400 === 0) {
          batch.commit();
          batch = writeBatch(db);
        }
      });
      if (count % 400 !== 0) await batch.commit();

      await deleteDoc(doc(db, 'campaigns', campaign.id));

      showToast({ type: 'success', message: `Campaign removed. ${count} events moved to Uncategorized.` });
    } catch (err) {
      console.error(err);
      showToast({ type: 'error', message: "Couldn't remove campaign." });
    } finally {
      setProcessing(false);
    }
  }

  const today = localTodayIso();

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-100 bg-white p-6 shadow-sm">
        <h2 className="mb-1 text-lg font-semibold text-slate-900">Manage Padhramani Campaigns</h2>
        <p className="mb-4 text-sm text-slate-500">
          Set start and end dates so the Padhramani tab automatically highlights and selects the active campaign for today&apos;s date.
        </p>

        <form onSubmit={handleAdd} className="mb-6 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <Label>Campaign Name</Label>
              <Input
                value={newCampaign}
                disabled={processing}
                onChange={(e) => setNewCampaign(e.target.value)}
                placeholder="e.g. Jholi 2026"
                className="mt-1 bg-white"
              />
            </div>
            <div>
              <Label>Start Date</Label>
              <Input
                type="date"
                value={startDate}
                disabled={processing}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 bg-white"
              />
            </div>
            <div>
              <Label>End Date</Label>
              <Input
                type="date"
                value={endDate}
                disabled={processing}
                onChange={(e) => setEndDate(e.target.value)}
                className="mt-1 bg-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Quick duration:</span>
              {[1, 2, 3].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setEndDate(addMonthsIso(startDate || today, m))}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
                >
                  +{m} Month{m === 1 ? '' : 's'}
                </button>
              ))}
              {endDate && (
                <button
                  type="button"
                  onClick={() => setEndDate('')}
                  className="rounded-md px-2 py-1 text-xs text-slate-400 hover:text-slate-600"
                >
                  Clear end
                </button>
              )}
            </div>

            <Button variant="accent" type="submit" disabled={!newCampaign.trim() || processing}>
              <Plus className="h-4 w-4" /> Add Campaign
            </Button>
          </div>
        </form>

        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {campaigns.length === 0 ? (
            <p className="p-4 text-center text-sm text-slate-500">No custom campaigns added. The default ones will be shown.</p>
          ) : (
            campaigns.map((c) => {
              const st = campaignStatus(c, today);
              return (
                <div key={c.id} className="flex flex-col gap-2 p-3 hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between">
                  {editingId === c.id ? (
                    <div className="grid flex-1 gap-2 sm:grid-cols-3">
                      <Input
                        autoFocus
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="h-8 bg-white"
                        disabled={processing}
                      />
                      <Input
                        type="date"
                        value={editStart}
                        onChange={(e) => setEditStart(e.target.value)}
                        className="h-8 bg-white"
                        disabled={processing}
                      />
                      <div className="flex items-center gap-1">
                        <Input
                          type="date"
                          value={editEnd}
                          onChange={(e) => setEditEnd(e.target.value)}
                          className="h-8 bg-white"
                          disabled={processing}
                        />
                        <button
                          type="button"
                          onClick={() => setEditEnd(addMonthsIso(editStart || today, 1))}
                          className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                          title="Set end date to +1 month"
                        >
                          +1m
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditEnd(addMonthsIso(editStart || today, 2))}
                          className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                          title="Set end date to +2 months"
                        >
                          +2m
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-slate-800">{c.name}</span>
                        {st && (
                          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', st.cls)}>
                            {st.label}
                          </span>
                        )}
                      </div>
                      {(c.startDate || c.endDate) && (
                        <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                          <Calendar className="h-3 w-3 text-slate-400" />
                          {c.startDate || '…'} → {c.endDate || 'Ongoing'}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                    {editingId === c.id ? (
                      <>
                        <button onClick={() => setEditingId(null)} disabled={processing} className="rounded p-1.5 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                        <button onClick={() => handleSaveEdit(c)} disabled={processing} className="rounded p-1.5 text-emerald-500 hover:bg-emerald-50"><Check className="h-4 w-4" /></button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            setEditingId(c.id);
                            setEditName(c.name);
                            setEditStart(c.startDate || '');
                            setEditEnd(c.endDate || '');
                          }}
                          disabled={processing}
                          className="rounded p-1.5 text-slate-400 transition-colors hover:bg-blue-50 hover:text-blue-500"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button onClick={() => handleDelete(c)} disabled={processing} className="rounded p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
