// src/components/shivir/ShivirSessionsTab.jsx
import { useState } from 'react';
import { Plus, Play, Trash2, Edit2, Clock, Sparkles, CheckCircle2 } from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import Modal from '../ui/Modal';
import {
  saveShivirSession,
  setActiveShivirSession,
  deleteShivirSession,
  scaffoldDefaultSessions,
} from '../../services/shivirService';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { getSessionWindowStatus } from '../../lib/shivirWindow';
import { cn } from '../../lib/cn';

export default function ShivirSessionsTab({ shivir, sessions, canManage }) {
  const { showToast } = useToast();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [scaffolding, setScaffolding] = useState(false);

  const [sessionId, setSessionId] = useState('');
  const [sessionName, setSessionName] = useState('');
  const [eventDay, setEventDay] = useState('Day 1');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('12:00');
  const [delayMins, setDelayMins] = useState(0);
  const [order, setOrder] = useState(1);
  const [targetMandals, setTargetMandals] = useState([]);
  const [saving, setSaving] = useState(false);

  const shivirMandals = Array.isArray(shivir?.mandals) ? shivir.mandals : [];

  const openNew = () => {
    const nextNum = sessions.length + 1;
    setEditing(null);
    setSessionId(`S${nextNum}`);
    setSessionName('');
    setEventDay('Day 1');
    setDate(shivir?.startDate || '');
    setStartTime('09:00');
    setEndTime('12:00');
    setDelayMins(0);
    setOrder(nextNum);
    setTargetMandals([]);
    setModalOpen(true);
  };

  const openEdit = (s) => {
    setEditing(s);
    setSessionId(s.sessionId || s.id);
    setSessionName(s.sessionName || '');
    setEventDay(s.eventDay || 'Day 1');
    setDate(s.date || '');
    setStartTime(s.startTime || '');
    setEndTime(s.endTime || '');
    setDelayMins(Number(s.delayMins) || 0);
    setOrder(s.order || 1);
    setTargetMandals(Array.isArray(s.targetMandals) ? s.targetMandals : []);
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!sessionId.trim() || !sessionName.trim()) return;
    setSaving(true);
    try {
      await saveShivirSession(shivir.id, {
        sessionId: sessionId.trim().toUpperCase(),
        sessionName: sessionName.trim(),
        eventDay,
        date,
        startTime,
        endTime,
        delayMins: Number(delayMins) || 0,
        order: Number(order) || 1,
        targetMandals,
        isActive: editing ? editing.isActive : sessions.length === 0,
      });
      showToast({ type: 'success', message: `Session ${sessionId.trim().toUpperCase()} saved.` });
      setModalOpen(false);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to save session.' });
    } finally {
      setSaving(false);
    }
  };

  const handleScaffold = async () => {
    setScaffolding(true);
    try {
      await scaffoldDefaultSessions(shivir.id, shivir.startDate || '');
      showToast({ type: 'success', message: '5-session Shivir schedule created. Customize timings anytime.' });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to create default sessions.' });
    } finally {
      setScaffolding(false);
    }
  };

  const handleActivate = async (s) => {
    try {
      await setActiveShivirSession(shivir.id, s.id, sessions);
      showToast({ type: 'success', message: `${s.sessionId} · ${s.sessionName} is now the active gate session.` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Could not switch active session.' });
    }
  };

  const handleDelete = async (s) => {
    const ok = await confirmDialog({
      title: `Delete session ${s.sessionId}?`,
      message: `Remove "${s.sessionName}" from this Shivir.`,
      confirmText: 'Delete',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await deleteShivirSession(shivir.id, s.id);
      showToast({ type: 'info', message: `Session ${s.sessionId} deleted.` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to delete session.' });
    }
  };

  const toggleMandal = (m) => {
    setTargetMandals((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Shivir Sessions & Timings</h3>
          <p className="text-xs text-slate-500">
            Configure multi-day sessions with distinct timings. Mark one session Active for gate scanners.
          </p>
        </div>
        {canManage && (
          <div className="flex items-center gap-2">
            {sessions.length === 0 && (
              <Button variant="secondary" size="sm" onClick={handleScaffold} disabled={scaffolding}>
                <Sparkles className="h-3.5 w-3.5 text-orange-500" />
                {scaffolding ? 'Creating…' : 'Add 5-Session Preset'}
              </Button>
            )}
            <Button variant="accent" size="sm" onClick={openNew}>
              <Plus className="h-3.5 w-3.5" />
              Add Session
            </Button>
          </div>
        )}
      </div>

      {sessions.length === 0 ? (
        <Card className="p-8 text-center">
          <Clock className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-2 text-sm font-medium text-slate-700">No sessions configured yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Add sessions manually or use the 5-Session Preset for a 2–3 day Shivir.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {sessions.map((s) => {
            const win = getSessionWindowStatus(s, shivir);
            return (
              <Card
                key={s.id}
                className={cn(
                  'p-4 transition-colors',
                  s.isActive ? 'border-emerald-300 bg-emerald-50/30' : 'border-slate-100'
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-bold text-white">
                        {s.sessionId || s.id}
                      </span>
                      <Badge tone="blue">{s.eventDay || 'Day 1'}</Badge>
                      {s.isActive && (
                        <Badge tone="green">
                          <CheckCircle2 className="mr-1 h-3 w-3" /> Active
                        </Badge>
                      )}
                      <Badge tone={win.isOpen ? 'green' : win.state === 'upcoming' ? 'yellow' : 'slate'}>
                        {win.label}
                      </Badge>
                      {Number(s.delayMins) > 0 && (
                        <Badge tone="orange">+{s.delayMins}m delay</Badge>
                      )}
                    </div>
                  <h4 className="mt-2 truncate text-sm font-semibold text-slate-900">{s.sessionName}</h4>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock className="h-3.5 w-3.5 text-slate-400" />
                    {s.date ? `${s.date} · ` : ''}
                    {s.startTime || '—'} – {s.endTime || '—'}
                  </p>
                  {Array.isArray(s.targetMandals) && s.targetMandals.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {s.targetMandals.map((m) => (
                        <Badge key={m} tone="orange">{m}</Badge>
                      ))}
                    </div>
                  )}
                </div>

                {canManage && (
                  <div className="flex flex-col items-end gap-1.5">
                    {!s.isActive && (
                      <Button size="sm" variant="secondary" onClick={() => handleActivate(s)}>
                        <Play className="h-3 w-3 text-emerald-600" /> Set Active
                      </Button>
                    )}
                    <div className="flex items-center gap-1">
                      <Button size="icon" variant="ghost" onClick={() => openEdit(s)} title="Edit session">
                        <Edit2 className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" onClick={() => handleDelete(s)} title="Delete session">
                        <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </Card>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Session ${editing.sessionId}` : 'Add Shivir Session'}
        size="md"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Session ID *</label>
              <Input
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                placeholder="e.g. S1"
                disabled={Boolean(editing)}
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-600">Session Name *</label>
              <Input
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder="e.g. Morning Keynote & Group Study"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Event Day</label>
              <Select value={eventDay} onChange={(e) => setEventDay(e.target.value)}>
                <option value="Day 1">Day 1</option>
                <option value="Day 2">Day 2</option>
                <option value="Day 3">Day 3</option>
                <option value="Day 4">Day 4</option>
                <option value="Day 5">Day 5</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Date</label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">Start Time</label>
              <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">End Time</label>
              <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Session Delay / Extension (extra minutes after End Time)
            </label>
            <Select value={delayMins} onChange={(e) => setDelayMins(Number(e.target.value))}>
              <option value={0}>No Delay (0 min)</option>
              <option value={15}>+15 minutes</option>
              <option value={30}>+30 minutes</option>
              <option value={45}>+45 minutes</option>
              <option value={60}>+1 hour (60 min)</option>
              <option value={90}>+1.5 hours (90 min)</option>
            </Select>
          </div>

          {shivirMandals.length > 1 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Specific Mandals (optional — leave empty for all Shivir Mandals)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {shivirMandals.map((m) => {
                  const active = targetMandals.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleMandal(m)}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                        active
                          ? 'border-orange-500 bg-orange-50 text-orange-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      )}
                    >
                      {m}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="accent" disabled={saving}>
              {saving ? 'Saving…' : 'Save Session'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
