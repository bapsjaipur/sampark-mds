// src/pages/ShivirPage.jsx
// Dedicated Shivir (Seminar) Management, QR Gate Attendance & Live Analytics module.
// Supports all Mandals (single-Mandal or 2+ Mixed Mandal Shivirs), multi-year events,
// multi-day sessions with custom timings, Excel Unique_ID roster import, offline-first
// gate scanning with auto-sync, and per-session + combined Excel/PDF exports.

import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Plus, Edit2, LayoutDashboard, QrCode, Users, Clock,
  FileBarChart2, Wifi, WifiOff, RefreshCw, Sparkles, MapPin, Calendar, ListOrdered, BookOpen, Settings, Trash2, Timer,
} from 'lucide-react';
import { useAuth } from '../hooks/usePermissions';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Select } from '../components/ui/Input';
import ShivirModal from '../components/shivir/ShivirModal';
import ShivirDashboardTab from '../components/shivir/ShivirDashboardTab';
import ShivirScannerTab from '../components/shivir/ShivirScannerTab';
import ShivirRosterTab from '../components/shivir/ShivirRosterTab';
import ShivirSessionsTab from '../components/shivir/ShivirSessionsTab';
import ShivirAgendaTab from '../components/shivir/ShivirAgendaTab';
import ShivirReportsTab from '../components/shivir/ShivirReportsTab';
import ShivirGuideTestTab from '../components/shivir/ShivirGuideTestTab';
import ShivirSettingsTab from '../components/shivir/ShivirSettingsTab';
import ShivirStageTimerTab from '../components/shivir/ShivirStageTimerTab';
import {
  subscribeShivirs,
  createShivir,
  updateShivir,
  deleteShivir,
  subscribeShivirSessions,
  subscribeShivirRoster,
  subscribeShivirAttendance,
  subscribeShivirAgenda,
  subscribeShivirStageTimer,
  syncOfflineShivirQueue,
} from '../services/shivirService';
import {
  loadShivirCache,
  saveShivirCache,
  loadOfflineQueue,
} from '../lib/shivirOffline';
import { useToast } from '../contexts/ToastContext';
import { confirmDialog } from '../components/ui/ConfirmHost';
import { cn } from '../lib/cn';

const TABS = [
  { key: 'dashboard', label: 'Dashboard & Stats', icon: LayoutDashboard },
  { key: 'scanner', label: 'Gate Scanner', icon: QrCode },
  { key: 'roster', label: 'Roster & ID Cards', icon: Users },
  { key: 'sessions', label: 'Sessions & Timings', icon: Clock },
  { key: 'agenda', label: 'Agenda & Cue Sheet', icon: ListOrdered },
  { key: 'timer', label: 'Stage Timer', icon: Timer },
  { key: 'reports', label: 'Reports & Export', icon: FileBarChart2 },
  { key: 'guide', label: 'Guide & Test', icon: BookOpen },
  { key: 'settings', label: 'Settings', icon: Settings },
];

export default function ShivirPage() {
  const { permissions, volunteer } = useAuth();
  const { showToast } = useToast();

  const canManage = useMemo(
    () =>
      ['shivir_admin', 'manage_users', 'manage_roles'].some((p) =>
        permissions?.includes(p)
      ),
    [permissions]
  );

  const canScan = useMemo(
    () =>
      ['shivir_attendance', 'manage_users', 'manage_roles'].some((p) =>
        permissions?.includes(p)
      ),
    [permissions]
  );

  const isAttendanceOnly = !canManage && canScan;

  const [shivirs, setShivirs] = useState([]);
  const [selectedShivirId, setSelectedShivirId] = useState(() => localStorage.getItem('mds_active_shivir_id') || '');
  const [activeTab, setActiveTab] = useState(() => (canScan && !canManage ? 'scanner' : 'dashboard'));

  const [sessions, setSessions] = useState([]);
  const [roster, setRoster] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [agenda, setAgenda] = useState([]);
  const [timerState, setTimerState] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingShivir, setEditingShivir] = useState(null);
  const [firestoreError, setFirestoreError] = useState('');

  // Network & Offline Sync State
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [offlineQueue, setOfflineQueue] = useState(() => loadOfflineQueue());
  const [syncing, setSyncing] = useState(false);

  const refreshQueue = useCallback(() => {
    const next = loadOfflineQueue();
    setOfflineQueue((prev) => {
      if (prev.length === 0 && next.length === 0) return prev;
      if (prev.length === next.length && JSON.stringify(prev) === JSON.stringify(next)) return prev;
      return next;
    });
  }, []);

  const closeShivirModal = useCallback(() => setModalOpen(false), []);

  const handleSyncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await syncOfflineShivirQueue();
      refreshQueue();
      if (res.synced > 0) {
        showToast({ type: 'success', message: `Synced ${res.synced} offline attendance scan(s).` });
      }
    } catch (err) {
      showToast({ type: 'error', message: `Sync failed: ${err?.message || err}` });
    } finally {
      setSyncing(false);
    }
  }, [refreshQueue, showToast]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      handleSyncNow();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [handleSyncNow]);

  // Poll local queue length on storage changes / scans
  useEffect(() => {
    const id = setInterval(refreshQueue, 2000);
    return () => clearInterval(id);
  }, [refreshQueue]);

  // Subscribe to Shivirs list
  useEffect(() => {
    const unsub = subscribeShivirs(
      (rows) => {
        setShivirs(rows);
        if (rows.length > 0) {
          setSelectedShivirId((prev) => {
            if (prev && rows.some((r) => r.id === prev)) return prev;
            const active = rows.find((r) => r.status === 'active') || rows[0];
            return active.id;
          });
        }
      },
      (err) => {
        console.warn('[ShivirPage] subscribeShivirs error:', err?.message || err);
        if (err?.code === 'permission-denied') {
          setFirestoreError('Firestore refused Shivir access. Run "firebase deploy --only firestore:rules" to deploy the new Shivir rules.');
        } else {
          setFirestoreError(err?.message || 'Could not load Shivirs.');
        }
      }
    );
    return unsub;
  }, []);

  useEffect(() => {
    if (selectedShivirId) localStorage.setItem('mds_active_shivir_id', selectedShivirId);
  }, [selectedShivirId]);

  // Load cached data immediately when switching Shivirs (for instant offline resilience)
  useEffect(() => {
    if (!selectedShivirId) return;
    const cached = loadShivirCache(selectedShivirId);
    if (cached.sessions.length) setSessions(cached.sessions);
    if (cached.roster.length) setRoster(cached.roster);
    if (cached.attendance.length) setAttendance(cached.attendance);
  }, [selectedShivirId]);

  // Live Firestore subscriptions for selected Shivir
  useEffect(() => {
    if (!selectedShivirId) {
      setSessions([]);
      setRoster([]);
      setAttendance([]);
      setAgenda([]);
      setTimerState(null);
      return;
    }
    const u1 = subscribeShivirSessions(selectedShivirId, (rows) => {
      setSessions(rows);
      saveShivirCache(selectedShivirId, { sessions: rows });
    });
    const u2 = subscribeShivirRoster(selectedShivirId, (rows) => {
      setRoster(rows);
      saveShivirCache(selectedShivirId, { roster: rows });
    });
    const u3 = subscribeShivirAttendance(selectedShivirId, (rows) => {
      setAttendance(rows);
      saveShivirCache(selectedShivirId, { attendance: rows });
    });
    const u4 = subscribeShivirAgenda(selectedShivirId, (rows) => {
      setAgenda(rows);
    });
    const u5 = subscribeShivirStageTimer(selectedShivirId, (data) => {
      setTimerState(data);
    });
    return () => {
      u1();
      u2();
      u3();
      u4();
      u5();
    };
  }, [selectedShivirId]);

  const selectedShivir = useMemo(
    () => shivirs.find((s) => s.id === selectedShivirId) || null,
    [shivirs, selectedShivirId]
  );

  // Merge Firestore attendance + local offline queue for the selected Shivir
  const shivirOfflineScans = useMemo(
    () => offlineQueue.filter((q) => q.shivirId === selectedShivirId),
    [offlineQueue, selectedShivirId]
  );

  const mergedAttendance = useMemo(() => {
    if (!shivirOfflineScans.length) return attendance;
    const keys = new Set(attendance.map((a) => `${a.sessionId}__${String(a.uniqueId).toUpperCase()}`));
    const extras = shivirOfflineScans.filter(
      (q) => !keys.has(`${q.sessionId}__${String(q.uniqueId).toUpperCase()}`)
    );
    return [...attendance, ...extras];
  }, [attendance, shivirOfflineScans]);

  const handleSaveShivir = async (data) => {
    if (editingShivir) {
      await updateShivir(editingShivir.id, data);
      showToast({ type: 'success', message: 'Shivir updated.' });
    } else {
      const id = await createShivir(data, volunteer);
      setSelectedShivirId(id);
      showToast({ type: 'success', message: `${data.title} (${data.year}) created!` });
    }
  };

  const handleDeleteShivir = async () => {
    if (!selectedShivir) return;
    const ok = await confirmDialog({
      title: `Delete "${selectedShivir.title} (${selectedShivir.year})"?`,
      message: 'This will permanently erase all sessions, roster, attendance, and agenda for this Shivir.',
      confirmText: 'Delete Shivir',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const deletedId = selectedShivir.id;
      await deleteShivir(deletedId);
      saveShivirCache(deletedId, { roster: [], sessions: [], attendance: [] });
      setSelectedShivirId('');
      showToast({ type: 'info', message: `Deleted Shivir "${selectedShivir.title}".` });
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to delete Shivir.' });
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      {/* Header */}
      {firestoreError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <strong>Firestore Notice:</strong> {firestoreError}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">Shivir (Seminar)</h1>
            <Badge tone={isOnline ? 'green' : 'yellow'}>
              {isOnline ? (
                <span className="flex items-center gap-1"><Wifi className="h-3 w-3" /> Online</span>
              ) : (
                <span className="flex items-center gap-1"><WifiOff className="h-3 w-3" /> Offline Mode</span>
              )}
            </Badge>
            {shivirOfflineScans.length > 0 && isOnline && (
              <Button size="sm" variant="secondary" onClick={handleSyncNow} disabled={syncing}>
                <RefreshCw className={cn('h-3 w-3', syncing && 'animate-spin')} />
                Sync {shivirOfflineScans.length} Pending
              </Button>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            All-Mandal annual seminar attendance, QR gate scanning, offline resilience &amp; live analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && canScan && shivirs.length > 0 && (
            <Button
              variant={activeTab === 'scanner' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setActiveTab('scanner')}
            >
              <QrCode className="h-4 w-4 text-orange-600" /> Mark Attendance
            </Button>
          )}
          {canManage && (
            <Button
              variant="accent"
              size="sm"
              onClick={() => {
                setEditingShivir(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> New Shivir
            </Button>
          )}
        </div>
      </div>

      {/* Shivir Selector Bar */}
      {shivirs.length === 0 ? (
        <Card className="p-10 text-center">
          <Sparkles className="mx-auto h-10 w-10 text-orange-400" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">No Shivir Created Yet</h2>
          <p className="mx-auto mt-1 max-w-md text-xs text-slate-500">
            Create your first Single-Mandal or Mixed Multi-Mandal Shivir to import the Excel roster, configure sessions, and start QR gate scanning.
          </p>
          {canManage && (
            <Button
              variant="accent"
              className="mt-4"
              onClick={() => {
                setEditingShivir(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Create First Shivir
            </Button>
          )}
        </Card>
      ) : (
        <>
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
                <div className="w-full sm:w-80">
                  <Select
                    value={selectedShivirId}
                    onChange={(e) => setSelectedShivirId(e.target.value)}
                  >
                    {shivirs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.year} · {s.title} ({s.mandals?.length > 1 ? `Mixed: ${s.mandals.length}` : s.mandals?.[0] || 'Shivir'})
                      </option>
                    ))}
                  </Select>
                </div>

                {selectedShivir && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <Badge tone={selectedShivir.mandals?.length > 1 ? 'purple' : 'orange'}>
                      {selectedShivir.mandals?.length > 1 ? 'Mixed Mandal' : 'Single Mandal'}
                    </Badge>
                    {(selectedShivir.mandals || []).map((m) => (
                      <Badge key={m} tone="slate">{m}</Badge>
                    ))}
                    {selectedShivir.venue && (
                      <span className="ml-1 inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" /> {selectedShivir.venue}
                      </span>
                    )}
                    {selectedShivir.startDate && (
                      <span className="ml-1 inline-flex items-center gap-1">
                        <Calendar className="h-3 w-3" /> {selectedShivir.startDate}
                        {selectedShivir.endDate ? ` – ${selectedShivir.endDate}` : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {canManage && selectedShivir && (
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setEditingShivir(selectedShivir);
                      setModalOpen(true);
                    }}
                  >
                    <Edit2 className="h-3.5 w-3.5" /> Edit Shivir
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={handleDeleteShivir}
                    title="Delete Shivir"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              )}
            </div>
          </Card>

          {/* Sub-Tab Navigation (hidden for Shivir Attendance-only volunteers for a focused QR-only UI) */}
          {!isAttendanceOnly && (
            <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-px [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden md:flex-wrap md:overflow-visible">
              {TABS.map((t) => {
                if (t.key === 'scanner' && !canScan) return null;
                if (t.key === 'settings' && !canManage) return null;
                const Icon = t.icon;
                const active = activeTab === t.key;
                return (
                  <button
                    key={t.key}
                    onClick={() => setActiveTab(t.key)}
                    className={cn(
                      'flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors',
                      active
                        ? 'border-orange-600 text-orange-600'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Sub-Tab Content */}
          {selectedShivir && (
            <div>
              {!isAttendanceOnly && activeTab === 'dashboard' && (
                <ShivirDashboardTab
                  shivir={selectedShivir}
                  shivirs={shivirs}
                  sessions={sessions}
                  roster={roster}
                  mergedAttendance={mergedAttendance}
                  canMark={canScan}
                  volunteer={volunteer}
                />
              )}
              {(isAttendanceOnly || activeTab === 'scanner') && (
                <ShivirScannerTab
                  shivir={selectedShivir}
                  sessions={sessions}
                  roster={roster}
                  mergedAttendance={mergedAttendance}
                  volunteer={volunteer}
                  canManage={canManage}
                  isOnline={isOnline}
                  pendingOfflineCount={shivirOfflineScans.length}
                  onSyncNow={handleSyncNow}
                  syncing={syncing}
                />
              )}
              {activeTab === 'roster' && (
                <ShivirRosterTab
                  shivir={selectedShivir}
                  roster={roster}
                  volunteer={volunteer}
                  canManage={canManage}
                />
              )}
              {activeTab === 'sessions' && (
                <ShivirSessionsTab
                  shivir={selectedShivir}
                  sessions={sessions}
                  canManage={canManage}
                />
              )}
              {activeTab === 'agenda' && (
                <ShivirAgendaTab
                  shivir={selectedShivir}
                  sessions={sessions}
                  agenda={agenda}
                  canManage={canManage}
                />
              )}
              {activeTab === 'timer' && (
                <ShivirStageTimerTab
                  shivir={selectedShivir}
                  timerState={timerState}
                  agenda={agenda}
                  canManage={canManage}
                />
              )}
              {activeTab === 'reports' && (
                <ShivirReportsTab
                  shivir={selectedShivir}
                  sessions={sessions}
                  roster={roster}
                  mergedAttendance={mergedAttendance}
                />
              )}
              {activeTab === 'guide' && (
                <ShivirGuideTestTab
                  shivir={selectedShivir}
                  sessions={sessions}
                  roster={roster}
                  canManage={canManage}
                />
              )}
              {activeTab === 'settings' && canManage && (
                <ShivirSettingsTab shivir={selectedShivir} sessions={sessions} />
              )}
            </div>
          )}
        </>
      )}

      <ShivirModal
        open={modalOpen}
        onClose={closeShivirModal}
        initial={editingShivir}
        onSave={handleSaveShivir}
      />
    </div>
  );
}
