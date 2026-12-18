// src/components/shivir/ShivirScannerTab.jsx
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Html5Qrcode } from 'html5-qrcode';
import {
  QrCode, Camera, CameraOff, Keyboard, CheckCircle2,
  AlertTriangle, XCircle, Search, WifiOff, RefreshCw, ShieldCheck, History, Eye,
  Maximize2, X, Flashlight, SwitchCamera, Activity, Undo2, PackageCheck,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import Modal from '../ui/Modal';
import { confirmDialog } from '../ui/ConfirmHost';
import { markShivirAttendance, unmarkShivirAttendance, markRosterKitCollected } from '../../services/shivirService';
import {
  playSuccessBeep,
  playDuplicateBeep,
  playErrorBuzz,
  removeSingleOfflineScan,
} from '../../lib/shivirOffline';
import { getSessionWindowStatus, resolveActiveShivirSession } from '../../lib/shivirWindow';
import { cn } from '../../lib/cn';

const SCANNER_REGION_ID = 'shivir-qr-reader-region';

export default function ShivirScannerTab({
  shivir,
  sessions,
  roster,
  mergedAttendance,
  volunteer,
  canManage = false,
  isOnline,
  pendingOfflineCount,
  onSyncNow,
  syncing,
}) {
  // Sticky Session & Gate Name (Auto by time or Manual per Shivir setting)
  const activeSessionDefault = useMemo(() => {
    const resolved = resolveActiveShivirSession(sessions, shivir);
    return resolved?.id || '';
  }, [sessions, shivir]);

  const [selectedSessionId, setSelectedSessionId] = useState(activeSessionDefault);
  const gateStations = useMemo(
    () => (Array.isArray(shivir?.gateStations) ? shivir.gateStations : []),
    [shivir?.gateStations]
  );
  const assignedGate = useMemo(() => {
    if (!gateStations.length) return null;
    const vId = volunteer?.id || volunteer?.uid;
    const vName = String(volunteer?.name || '').trim().toLowerCase();
    return (
      gateStations.find((g) => {
        if (Array.isArray(g.assignedVolunteers) && g.assignedVolunteers.length > 0) {
          return g.assignedVolunteers.some(
            (v) =>
              (v.id && vId && v.id === vId) ||
              (v.name && vName && v.name.trim().toLowerCase() === vName)
          );
        }
        return (
          (g.assignedVolunteerId && vId && g.assignedVolunteerId === vId) ||
          (g.assignedVolunteerName && vName && g.assignedVolunteerName.trim().toLowerCase() === vName)
        );
      }) || null
    );
  }, [gateStations, volunteer?.id, volunteer?.uid, volunteer?.name]);

  const [gateName, setGateName] = useState(() => localStorage.getItem('mds_shivir_gate_name') || 'Gate A - Main Hall');

  // Auto-select assigned Gate Spot (or first fixed Gate Spot if current gateName isn't in the list)
  useEffect(() => {
    if (assignedGate) {
      setGateName(assignedGate.name);
      return;
    }
    if (gateStations.length > 0 && !gateStations.some((g) => g.name === gateName)) {
      setGateName(gateStations[0].name);
    }
  }, [assignedGate, gateStations, gateName]);

  useEffect(() => {
    if (!canManage && activeSessionDefault && selectedSessionId !== activeSessionDefault) {
      setSelectedSessionId(activeSessionDefault);
    } else if (!selectedSessionId && activeSessionDefault) {
      setSelectedSessionId(activeSessionDefault);
    }
  }, [activeSessionDefault, selectedSessionId, canManage]);

  const effectiveGateName = useMemo(
    () => (volunteer?.name ? `${gateName.trim() || 'Gate'} · ${volunteer.name}` : gateName),
    [gateName, volunteer?.name]
  );

  useEffect(() => {
    localStorage.setItem('mds_shivir_gate_name', gateName);
  }, [gateName]);

  // Camera Scanner State
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState('environment');
  const [torchOn, setTorchOn] = useState(false);
  const [autoNextScan, setAutoNextScan] = useState(false);
  const [scanLocked, setScanLocked] = useState(false);
  const [scanMode, setScanMode] = useState('attendance'); // 'attendance' | 'kit'
  const kitEnabled = Boolean(shivir?.enableKitDistribution);
  const kitLabel = shivir?.kitLabel || 'Shivir Kit / Coupon';

  useEffect(() => {
    if (!kitEnabled && scanMode !== 'attendance') setScanMode('attendance');
  }, [kitEnabled, scanMode]);
  const qrInstanceRef = useRef(null);
  const lastScanRef = useRef({ code: '', firstTime: 0, lastSeenTime: 0 });
  const isProcessingScanRef = useRef(false);
  const autoNextScanRef = useRef(autoNextScan);
  const scanLockedRef = useRef(scanLocked);

  useEffect(() => {
    autoNextScanRef.current = autoNextScan;
    if (autoNextScan) {
      scanLockedRef.current = false;
      setScanLocked(false);
    }
  }, [autoNextScan]);

  useEffect(() => {
    scanLockedRef.current = scanLocked;
  }, [scanLocked]);

  const handleNextScan = useCallback(() => {
    scanLockedRef.current = false;
    setScanLocked(false);
    lastScanRef.current = { code: '', firstTime: 0, lastSeenTime: 0 };
  }, []);

  // Manual / USB 2D Scanner Input
  const [manualId, setManualId] = useState('');
  const manualInputRef = useRef(null);

  // Test Mode (Dry Run: runs full Roster/Token/Duplicate checks & shows actual details without saving)
  const [testMode, setTestMode] = useState(false);
  const testScannedRef = useRef(new Map());

  // Help Desk Lookup
  const [lookupQuery, setLookupQuery] = useState('');

  // 3-State Feedback Banner: { state: 'success' | 'duplicate' | 'error', title, subtitle, meta, time }
  const [feedback, setFeedback] = useState(null);
  const [lastScannedPerson, setLastScannedPerson] = useState(null);
  const [recentScans, setRecentScans] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [detailPerson, setDetailPerson] = useState(null);

  // Full-Screen 50/50 Mobile Scanner Mode
  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const fsQrRef = useRef(null);

  // Fast O(1) lookup maps (by Original Unique_ID and by Pre-Printed activeCardCode)
  const { rosterMap, cardCodeMap } = useMemo(() => {
    const rMap = new Map();
    const cMap = new Map();
    for (const r of roster) {
      rMap.set(String(r.uniqueId || r.id).trim().toUpperCase(), r);
      if (r.activeCardCode) {
        cMap.set(String(r.activeCardCode).trim().toUpperCase(), r);
      }
    }
    return { rosterMap: rMap, cardCodeMap: cMap };
  }, [roster]);

  const sessionAttendanceMap = useMemo(() => {
    const map = new Map();
    for (const a of mergedAttendance) {
      if (a.sessionId === selectedSessionId) {
        map.set(String(a.uniqueId || '').trim().toUpperCase(), a);
      }
    }
    return map;
  }, [mergedAttendance, selectedSessionId]);

  const processScan = useCallback(
    async (rawCode, entryMethod = 'QR') => {
      const cleaned = String(rawCode || '').trim().toUpperCase();
      if (!cleaned) return;

      if (!selectedSessionId) {
        playErrorBuzz();
        setFeedback({
          state: 'error',
          title: 'No Session Selected',
          subtitle: 'Select an active session at the top before scanning.',
          time: new Date().toLocaleTimeString(),
        });
        return;
      }

      // Special TEST-001 verification badge (Phase 5.2 SOP)
      if (cleaned === 'TEST-001') {
        playSuccessBeep();
        setFeedback({
          state: 'success',
          title: 'TEST-001 · Gate Scanner Verified',
          subtitle: `Session ${selectedSessionId} · ${gateName} is logging correctly.`,
          meta: 'Test Badge (not saved to attendance)',
          time: new Date().toLocaleTimeString(),
        });
        return;
      }

      // Enforce Attendance Timing Window for non-admin volunteers (unless Skip Window or Test Mode is ON)
      const sessObj = sessions.find((s) => s.id === selectedSessionId);
      const winCheck = getSessionWindowStatus(sessObj, shivir);
      if (!testMode && !winCheck.isOpen && !canManage) {
        playErrorBuzz();
        setFeedback({
          state: 'error',
          title: 'Attendance Window Closed',
          subtitle: `${winCheck.label}. Only Shivir Admin can mark attendance outside the scheduled window.`,
          time: new Date().toLocaleTimeString(),
        });
        return;
      }

      // 1. Resolve either pre-printed activeCardCode (e.g. QR-0001) or Unique_ID[#TOKEN]
      let person = cardCodeMap.get(cleaned);
      let matchedViaCard = Boolean(person);
      let scannedToken = '';
      let lookupId = cleaned;

      if (!person) {
        const hashIdx = cleaned.indexOf('#');
        if (hashIdx !== -1) {
          lookupId = cleaned.slice(0, hashIdx).trim();
          scannedToken = cleaned.slice(hashIdx + 1).trim();
        }
        person = rosterMap.get(lookupId);
      }

      const lockIfManualNext = () => {
        if (entryMethod === 'QR' && !autoNextScanRef.current) {
          scanLockedRef.current = true;
          setScanLocked(true);
        }
      };

      if (!person) {
        playErrorBuzz();
        setLastScannedPerson(null);
        setFeedback({
          state: 'error',
          title: `Invalid / Unassigned ID: ${cleaned}`,
          subtitle: 'Not found in Master Roster or not activated. Direct to Help Desk.',
          time: new Date().toLocaleTimeString(),
        });
        lockIfManualNext();
        return;
      }

      // 1b. Optional Secret QR Token check (blocks third-party forged QRs when enabled)
      if (
        entryMethod === 'QR' &&
        !matchedViaCard &&
        shivir?.requireQrToken &&
        person.qrToken &&
        scannedToken !== String(person.qrToken).trim().toUpperCase()
      ) {
        playErrorBuzz();
        setFeedback({
          state: 'error',
          title: `Unverified QR for ${lookupId}`,
          subtitle: 'Secret QR Token missing or invalid (possible third-party QR). Verify at Help Desk.',
          time: new Date().toLocaleTimeString(),
        });
        lockIfManualNext();
        return;
      }

      const uid = String(person.uniqueId || person.id).trim().toUpperCase();
      setLastScannedPerson(person);

      // 1c. Optional Kit / Seat / Coupon Distribution Mode
      if (kitEnabled && scanMode === 'kit') {
        if (person.kitCollected) {
          playDuplicateBeep();
          const ts = person.kitCollectedAt
            ? new Date(person.kitCollectedAt).toLocaleTimeString()
            : 'Earlier';
          setFeedback({
            state: 'duplicate',
            title: `${testMode ? '[TEST] ' : ''}Already Collected (${kitLabel}): ${person.fullName}`,
            subtitle: `${uid} · ${person.mandal || '—'}${person.sevaRole ? ` · ${person.sevaRole}` : ''}`,
            meta: `Issued at ${ts}${person.kitCollectedBy ? ` (${person.kitCollectedBy})` : ''}`,
            time: new Date().toLocaleTimeString(),
          });
          lockIfManualNext();
          return;
        }
        playSuccessBeep();
        if (!testMode) {
          await markRosterKitCollected(shivir.id, uid, {
            collected: true,
            collectedBy: effectiveGateName,
          });
        }
        setFeedback({
          state: 'success',
          kitUndoUid: testMode ? undefined : uid,
          title: `${testMode ? '[TEST] ' : ''}${kitLabel} Issued: ${person.fullName}`,
          subtitle: `${uid} · ${person.mandal || '—'}${person.sevaRole ? ` · ${person.sevaRole}` : ''}`,
          meta: testMode
            ? 'Test Mode (Not saved to database)'
            : `Marked collected at ${effectiveGateName}`,
          time: new Date().toLocaleTimeString(),
        });
        lockIfManualNext();
        return;
      }

      // 2. Duplicate Check for the Selected Session (also checks in-memory test scans in Test Mode)
      const existing = sessionAttendanceMap.get(uid) || (testMode ? testScannedRef.current.get(uid) : null);
      if (existing) {
        playDuplicateBeep();
        const ts = existing.clientTimestamp
          ? new Date(existing.clientTimestamp).toLocaleTimeString()
          : 'Earlier';
        setFeedback({
          state: 'duplicate',
          title: `${testMode ? '[TEST] ' : ''}Already Scanned: ${person.fullName}`,
          subtitle: `${uid} · ${person.mandal || '—'}${person.sevaRole ? ` · ${person.sevaRole}` : ''}`,
          meta: `First scanned at ${ts} (${existing.gateName || 'Gate'})${testMode ? ' · Not saved' : ''}`,
          time: new Date().toLocaleTimeString(),
        });
        lockIfManualNext();
        return;
      }

      // 3. Valid Entry → Log Attendance (or Dry Run in Test Mode)
      playSuccessBeep();
      if (testMode) {
        testScannedRef.current.set(uid, {
          clientTimestamp: new Date().toISOString(),
          gateName: effectiveGateName,
        });
        setFeedback({
          state: 'success',
          title: `[TEST] Valid Entry: ${person.fullName}`,
          subtitle: `${uid} · ${person.mandal || '—'}${person.sevaRole ? ` · ${person.sevaRole}` : ''}`,
          meta: `Test Mode (Not saved to database) · ${selectedSessionId} · ${effectiveGateName}`,
          time: new Date().toLocaleTimeString(),
        });
        lockIfManualNext();
        return;
      }

      const result = await markShivirAttendance({
        shivirId: shivir.id,
        sessionId: selectedSessionId,
        uniqueId: uid,
        gateName: effectiveGateName,
        entryMethod,
        scannedBy: volunteer?.name || 'Gate Volunteer',
      });

      setFeedback({
        state: 'success',
        uniqueId: uid,
        title: `Valid Entry: ${person.fullName}`,
        subtitle: `${uid} · ${person.mandal || '—'}${person.sevaRole ? ` · ${person.sevaRole}` : ''}`,
        meta:
          result.status === 'queued_offline'
            ? 'Saved Locally (Offline Queue — will auto-sync)'
            : `Logged to ${selectedSessionId} · ${effectiveGateName}`,
        time: new Date().toLocaleTimeString(),
      });
      lockIfManualNext();

      setRecentScans((prev) => [
        {
          uniqueId: uid,
          fullName: person.fullName,
          mandal: person.mandal,
          entryMethod,
          offline: result.status === 'queued_offline',
          time: new Date().toLocaleTimeString(),
        },
        ...prev.slice(0, 14),
      ]);
    },
    [selectedSessionId, effectiveGateName, rosterMap, cardCodeMap, sessionAttendanceMap, sessions, shivir, canManage, volunteer, kitEnabled, scanMode, kitLabel, testMode]
  );

  const processScanRef = useRef(processScan);
  useEffect(() => {
    processScanRef.current = processScan;
  }, [processScan]);

  const handleDecodedQr = useCallback((decodedText) => {
    if (scanLockedRef.current || isProcessingScanRef.current) return;
    const now = Date.now();
    const code = String(decodedText || '').trim().toUpperCase();
    if (!code) return;

    const prev = lastScanRef.current;
    // If the exact same QR is still being held in front of the camera,
    // extend lastSeenTime silently so it NEVER loops Amber duplicate beeps.
    if (prev.code === code && now - prev.lastSeenTime < 2200) {
      prev.lastSeenTime = now;
      return;
    }
    // Global minimum gap (600ms) between different scans
    if (prev.code !== code && now - prev.lastSeenTime < 600) {
      return;
    }

    lastScanRef.current = { code, firstTime: now, lastSeenTime: now };
    isProcessingScanRef.current = true;
    Promise.resolve(processScanRef.current(code, 'QR')).finally(() => {
      isProcessingScanRef.current = false;
    });
  }, []);

  const handleUndoAttendance = useCallback(
    async (uid) => {
      if (!uid || !selectedSessionId) return;
      const cleanUid = String(uid).trim().toUpperCase();
      removeSingleOfflineScan(shivir.id, selectedSessionId, cleanUid);
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          await unmarkShivirAttendance(shivir.id, selectedSessionId, cleanUid);
        }
      } catch {
        // ignore if only existed in local offline queue
      }
      setRecentScans((prev) => prev.filter((s) => s.uniqueId !== cleanUid));
      if (feedback?.uniqueId === cleanUid) {
        setFeedback({
          state: 'duplicate',
          title: `Undone: ${cleanUid}`,
          subtitle: `Removed accidental attendance mark for ${selectedSessionId}.`,
          time: new Date().toLocaleTimeString(),
        });
      }
    },
    [shivir.id, selectedSessionId, feedback?.uniqueId]
  );

  // Camera lifecycle
  const stopCamera = useCallback(async () => {
    const inst = qrInstanceRef.current;
    qrInstanceRef.current = null;
    if (inst) {
      try {
        if (inst.isScanning) await inst.stop();
        inst.clear();
      } catch {
        // ignore cleanup errors
      }
    }
    setCameraActive(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(async (mode = facingMode) => {
    setCameraError('');
    await stopCamera();
    try {
      const inst = new Html5Qrcode(SCANNER_REGION_ID);
      qrInstanceRef.current = inst;
      await inst.start(
        { facingMode: mode },
        {
          fps: 15,
          disableFlip: false,
          qrbox: (vw, vh) => {
            const size = Math.max(140, Math.floor(Math.min(vw, vh) * 0.65));
            return { width: size, height: size };
          },
        },
        handleDecodedQr,
        () => {}
      );
      setCameraActive(true);
    } catch (err) {
      setCameraError(err?.message || 'Camera access denied or unavailable on this device.');
      setCameraActive(false);
    }
  }, [facingMode, stopCamera, handleDecodedQr]);

  const toggleTorch = async () => {
    const inst = fullScreenOpen ? fsQrRef.current : qrInstanceRef.current;
    if (!inst) return;
    const next = !torchOn;
    try {
      await inst.applyVideoConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      setCameraError('Flashlight / torch is not supported by this camera.');
    }
  };

  const handleSwitchCamera = async () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    setTorchOn(false);
    if (!fullScreenOpen && cameraActive) {
      await stopCamera();
      await startCamera(nextMode);
    }
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const stopFullScreenCamera = useCallback(async () => {
    const inst = fsQrRef.current;
    fsQrRef.current = null;
    if (inst) {
      try {
        if (inst.isScanning) await inst.stop();
        inst.clear();
      } catch {
        // ignore
      }
    }
  }, []);

  const enterFullScreen = async () => {
    await stopCamera();
    setFullScreenOpen(true);
  };

  const exitFullScreen = async () => {
    await stopFullScreenCamera();
    setFullScreenOpen(false);
  };

  useEffect(() => {
    if (!fullScreenOpen) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      try {
        const inst = new Html5Qrcode('shivir-qr-fullscreen-region');
        fsQrRef.current = inst;
        await inst.start(
          { facingMode },
          {
            fps: 15,
            disableFlip: false,
            qrbox: (vw, vh) => {
              const size = Math.max(140, Math.floor(Math.min(vw, vh) * 0.65));
              return { width: size, height: size };
            },
          },
          handleDecodedQr,
          () => {}
        );
        if (cancelled) {
          try {
            if (inst.isScanning) await inst.stop();
            inst.clear();
          } catch {
            // ignore
          }
          if (fsQrRef.current === inst) fsQrRef.current = null;
        }
      } catch {
        // fallback to manual ID in full-screen if camera unavailable
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stopFullScreenCamera();
    };
  }, [fullScreenOpen, facingMode, handleDecodedQr, stopFullScreenCamera]);

  const handleManualSubmit = (e) => {
    e.preventDefault();
    if (!manualId.trim()) return;
    processScan(manualId, 'Manual');
    setManualId('');
    manualInputRef.current?.focus();
  };

  const lookupResults = useMemo(() => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return [];
    return roster
      .filter(
        (r) =>
          String(r.fullName || '').toLowerCase().includes(q) ||
          String(r.mobileNo || '').toLowerCase().includes(q) ||
          String(r.uniqueId || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [roster, lookupQuery]);

  const [nowTick, setNowTick] = useState(() => new Date());
  const currentSession = sessions.find((s) => s.id === selectedSessionId);
  const windowStatus = getSessionWindowStatus(currentSession, shivir, nowTick);

  useEffect(() => {
    if (windowStatus.state !== 'upcoming') return undefined;
    const id = setInterval(() => setNowTick(new Date()), 1000);
    return () => clearInterval(id);
  }, [windowStatus.state]);

  const sessionHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return mergedAttendance
      .filter((a) => a.sessionId === selectedSessionId)
      .map((a) => {
        const uid = String(a.uniqueId || '').trim().toUpperCase();
        const person = rosterMap.get(uid);
        return { ...a, uniqueId: uid, person };
      })
      .filter((row) => {
        if (!q) return true;
        return (
          row.uniqueId.toLowerCase().includes(q) ||
          String(row.person?.fullName || '').toLowerCase().includes(q) ||
          String(row.scannedBy || '').toLowerCase().includes(q) ||
          String(row.gateName || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(b.clientTimestamp || '').localeCompare(String(a.clientTimestamp || '')));
  }, [mergedAttendance, selectedSessionId, rosterMap, historySearch]);

  // Live Gate Throughput (last 5 minutes)
  const throughput = useMemo(() => {
    const cutoff = Date.now() - 5 * 60 * 1000;
    const recent = sessionHistory.filter((r) => {
      const t = r.clientTimestamp ? new Date(r.clientTimestamp).getTime() : 0;
      return t >= cutoff;
    }).length;
    return { last5Min: recent, perMin: (recent / 5).toFixed(1) };
  }, [sessionHistory]);

  return (
    <div className="space-y-4">
      {/* Sticky Session & Gate Selector */}
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {canManage ? 'Active Session (Admin Select)' : 'Active Session (Auto-Locked by Schedule)'}
            </label>
            <Select
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              disabled={!canManage}
            >
              {sessions.length === 0 ? (
                <option value="">No sessions configured</option>
              ) : (
                sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.sessionId} · {s.eventDay} — {s.sessionName} ({s.startTime || '—'})
                    {s.isActive ? ' ★' : ''}
                  </option>
                ))
              )}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {gateStations.length > 0 ? 'Gate / Station Spot' : 'Gate / Station Name'}
              {assignedGate ? ' (Auto-Assigned)' : ''}
            </label>
            {gateStations.length > 0 ? (
              <Select
                value={gateName}
                onChange={(e) => setGateName(e.target.value)}
              >
                {gateStations.map((g) => {
                  const names = Array.isArray(g.assignedVolunteers) && g.assignedVolunteers.length > 0
                    ? g.assignedVolunteers.map((v) => v.name).join(', ')
                    : g.assignedVolunteerName || '';
                  return (
                    <option key={g.name} value={g.name}>
                      {g.name}
                      {names ? ` (${names})` : ''}
                    </option>
                  );
                })}
              </Select>
            ) : (
              <Input
                value={gateName}
                onChange={(e) => setGateName(e.target.value)}
                placeholder="e.g. Gate A - Main Hall"
              />
            )}
            {volunteer?.name && (
              <p className="mt-1 truncate text-[11px] text-slate-500">
                Logged as: <strong className="text-slate-700">{effectiveGateName}</strong>
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between">
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                <p className="text-[10px] font-semibold uppercase text-slate-400">Session Headcount</p>
                <p className="text-base font-bold text-slate-900">
                  {sessionAttendanceMap.size}{' '}
                  <span className="text-xs font-normal text-slate-500">/ {roster.length}</span>
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs" title="Live Gate Speed (last 5 min)">
                <p className="flex items-center gap-1 text-[10px] font-semibold uppercase text-slate-400">
                  <Activity className="h-3 w-3 text-emerald-500" /> Speed
                </p>
                <p className="text-base font-bold text-slate-900">
                  {throughput.perMin} <span className="text-[11px] font-normal text-slate-500">/min</span>
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-1.5">
              <Button
                size="sm"
                variant="accent"
                onClick={enterFullScreen}
                className="w-full sm:w-auto justify-center"
                title="Open 50/50 Full-Screen Mobile Scanner"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Full Screen
              </Button>
              <Button
                size="sm"
                variant={testMode ? 'primary' : 'secondary'}
                onClick={() => {
                  setTestMode((v) => {
                    const next = !v;
                    if (!next) testScannedRef.current.clear();
                    return next;
                  });
                }}
                className="w-full sm:w-auto justify-center"
                title="Toggle Dry-Run Test Mode (scans real QR cards & shows Green/Amber/Red without saving)"
              >
                <ShieldCheck className={cn('h-3.5 w-3.5', testMode ? 'text-white' : 'text-emerald-600')} />
                {testMode ? 'Test Mode: ON' : 'Test Mode'}
              </Button>
            </div>
          </div>
        </div>

        {kitEnabled && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-orange-200 bg-orange-50/60 px-3 py-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-orange-900">
              <PackageCheck className="h-4 w-4 text-orange-600" />
              Scanner Mode:
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScanMode('attendance')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
                  scanMode === 'attendance'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100'
                )}
              >
                Session Attendance
              </button>
              <button
                type="button"
                onClick={() => setScanMode('kit')}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-semibold transition-colors',
                  scanMode === 'kit'
                    ? 'bg-orange-600 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100'
                )}
              >
                {kitLabel} Counter
              </button>
            </div>
          </div>
        )}

        {testMode && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
            <span className="font-medium">
              <strong>Test Mode Active (Dry Run):</strong> Scan any real QR or type an ID to preview Green / Amber / Red &amp; full attendee details — <strong>nothing is saved to Firebase</strong>.
            </span>
            <button
              type="button"
              onClick={() => {
                testScannedRef.current.clear();
                setTestMode(false);
              }}
              className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200 hover:bg-sky-100"
            >
              Exit Test Mode
            </button>
          </div>
        )}

        {!windowStatus.isOpen && (
          <div
            className={cn(
              'mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
              canManage
                ? 'border-sky-200 bg-sky-50 text-sky-900'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            )}
          >
            <span className="font-medium">
              {canManage
                ? `Window Status: ${windowStatus.label} — Admin Override Active (you can mark anytime).`
                : `Attendance Window Closed (${windowStatus.label}) — Only Shivir Admin can mark attendance right now.`}
            </span>
            {windowStatus.state === 'upcoming' && windowStatus.countdown && (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-white/80 px-2.5 py-1 font-mono text-[11px] font-bold text-rose-900 ring-1 ring-rose-200">
                Starts in: {windowStatus.countdown}
              </span>
            )}
          </div>
        )}

        {!isOnline && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-full bg-amber-500/15 px-3.5 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-400/50">
            <span className="flex items-center gap-2 min-w-0 truncate">
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500 animate-pulse" />
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span className="truncate">Offline — Saving locally, auto-syncs when online</span>
            </span>
            {pendingOfflineCount > 0 && (
              <span className="shrink-0 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">
                {pendingOfflineCount} queued
              </span>
            )}
          </div>
        )}

        {isOnline && (pendingOfflineCount > 0 || syncing) && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-full bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-900 ring-1 ring-sky-400/50">
            <span className="flex items-center gap-2 min-w-0 truncate">
              <RefreshCw className={cn('h-3.5 w-3.5 shrink-0 text-sky-700', syncing && 'animate-spin')} />
              <span className="truncate">
                {syncing
                  ? `Syncing ${pendingOfflineCount} offline scan(s) to server…`
                  : `${pendingOfflineCount} offline scan(s) ready to sync`}
              </span>
            </span>
            <button
              type="button"
              onClick={onSyncNow}
              disabled={syncing}
              className="shrink-0 rounded-full bg-sky-600 px-3 py-0.5 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-60"
            >
              {syncing ? 'Syncing…' : 'Sync Now'}
            </button>
          </div>
        )}
      </Card>

      {/* Instant 3-State Feedback Banner */}
      {feedback && (
        <div
          className={cn(
            'flex items-start gap-3 rounded-xl border-2 p-4 transition-all',
            feedback.state === 'success' && 'border-emerald-500 bg-emerald-50 text-emerald-950',
            feedback.state === 'duplicate' && 'border-amber-500 bg-amber-50 text-amber-950',
            feedback.state === 'error' && 'border-rose-500 bg-rose-50 text-rose-950'
          )}
        >
          {feedback.state === 'success' && <CheckCircle2 className="mt-0.5 h-7 w-7 shrink-0 text-emerald-600" />}
          {feedback.state === 'duplicate' && <AlertTriangle className="mt-0.5 h-7 w-7 shrink-0 text-amber-600" />}
          {feedback.state === 'error' && <XCircle className="mt-0.5 h-7 w-7 shrink-0 text-rose-600" />}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-base font-bold">{feedback.title}</p>
              <span className="text-xs font-medium opacity-75">{feedback.time}</span>
            </div>
            <p className="mt-0.5 text-sm font-medium opacity-90">{feedback.subtitle}</p>
            {feedback.meta && <p className="mt-1 text-xs opacity-75">{feedback.meta}</p>}

            {(scanLocked || (feedback.state === 'success' && (feedback.uniqueId || feedback.kitUndoUid))) && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {scanLocked && (
                  <button
                    type="button"
                    onClick={handleNextScan}
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-orange-500 active:scale-[0.99] transition-all"
                  >
                    Next Scan →
                  </button>
                )}
                {feedback.state === 'success' && (feedback.uniqueId || feedback.kitUndoUid) && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (feedback.kitUndoUid) {
                        await markRosterKitCollected(shivir.id, feedback.kitUndoUid, { collected: false });
                        setFeedback(null);
                      } else {
                        handleUndoAttendance(feedback.uniqueId);
                      }
                    }}
                    title="Undo accidental mark"
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-bold text-rose-600 shadow-sm hover:bg-rose-50 active:scale-[0.99] transition-all"
                  >
                    <Undo2 className="h-4 w-4" /> Undo
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Scanner + Manual Entry Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Camera QR Scanner + Manual/USB Input */}
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-orange-600" />
              <h4 className="text-sm font-semibold text-slate-900">Camera QR Scanner</h4>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={autoNextScan}
                  onChange={(e) => setAutoNextScan(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-orange-600"
                />
                Auto Next Scan
              </label>
              {cameraActive && (
                <>
                  <Button size="sm" variant={torchOn ? 'accent' : 'secondary'} onClick={toggleTorch} title="Toggle Flashlight">
                    <Flashlight className="h-3.5 w-3.5" />
                  </Button>
                  <Button size="sm" variant="secondary" onClick={handleSwitchCamera} title="Switch Front / Back Camera">
                    <SwitchCamera className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              {cameraActive ? (
                <Button size="sm" variant="danger" onClick={stopCamera}>
                  <CameraOff className="h-3.5 w-3.5" /> Stop
                </Button>
              ) : (
                <Button size="sm" variant="accent" onClick={() => startCamera(facingMode)}>
                  <Camera className="h-3.5 w-3.5" /> Start Camera
                </Button>
              )}
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
            <div
              id={SCANNER_REGION_ID}
              className="min-h-[240px] w-full [&_video]:!w-full [&_video]:!max-h-[340px] [&_video]:!object-contain"
            />
            {!cameraActive && (
              <div className="flex flex-col items-center justify-center py-8 text-center text-slate-400">
                <Camera className="h-8 w-8 opacity-50" />
                <p className="mt-2 text-xs">
                  Click &ldquo;Start Camera&rdquo; for continuous auto-scan, or use USB 2D scanner / manual ID below.
                </p>
              </div>
            )}
          </div>
          {cameraError && <p className="text-xs text-rose-600">{cameraError}</p>}

          {/* Manual / USB 2D Barcode Scanner Input */}
          <form onSubmit={handleManualSubmit} className="border-t border-slate-100 pt-3">
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Keyboard className="h-3.5 w-3.5 text-slate-400" />
              USB 2D Scanner / Manual Unique ID Entry
            </label>
            <div className="flex gap-2">
              <Input
                ref={manualInputRef}
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                placeholder="Scan or type Unique ID (e.g. BM-001) & press Enter"
                className="font-mono uppercase"
                autoComplete="off"
              />
              <Button type="submit" variant="primary">
                Mark
              </Button>
            </div>
          </form>
        </Card>

        {/* Right: Help Desk Lookup & Recent Scans */}
        <div className="space-y-4">
          <Card className="p-4">
            <h4 className="text-sm font-semibold text-slate-900">Help Desk Lookup (Forgot Badge)</h4>
            <p className="text-xs text-slate-500">
              Search by Name or Mobile to mark attendance manually for {currentSession?.sessionId || 'active session'}.
            </p>
            <div className="relative mt-2.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={lookupQuery}
                onChange={(e) => setLookupQuery(e.target.value)}
                placeholder="Type name, mobile, or ID…"
                className="pl-9"
              />
            </div>

            {lookupResults.length > 0 && (
              <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-100">
                {lookupResults.map((r) => {
                  const already = sessionAttendanceMap.has(String(r.uniqueId).toUpperCase());
                  return (
                    <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          <span className="font-mono text-orange-600">{r.uniqueId}</span> · {r.fullName}
                        </p>
                        <p className="truncate text-slate-500">
                          {[r.mandal, r.zoneKshetra, r.mobileNo].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant={already ? 'secondary' : 'accent'}
                        onClick={() => processScan(r.uniqueId, 'Manual')}
                      >
                        {already ? 'Scanned' : 'Mark Present'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h4 className="text-sm font-semibold text-slate-900">Recent Gate Scans (This Device)</h4>
            {recentScans.length === 0 ? (
              <p className="mt-3 text-center text-xs text-slate-400 py-4">
                No scans recorded on this device yet.
              </p>
            ) : (
              <div className="mt-2 divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {recentScans.map((s, idx) => (
                  <div key={`${s.uniqueId}-${idx}`} className="flex items-center justify-between py-2 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-slate-900">{s.uniqueId}</span>{' '}
                      <span className="text-slate-700">{s.fullName}</span>
                      {s.mandal && <Badge tone="orange" className="ml-1.5">{s.mandal}</Badge>}
                    </div>
                    <div className="flex items-center gap-1.5 text-slate-400">
                      {s.offline && <Badge tone="yellow">Offline</Badge>}
                      <span>{s.time}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Total Session Attendance History & Details */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <History className="h-4 w-4 text-orange-600" />
            Total Attendance Records — {currentSession?.sessionId || 'Session'} ({sessionHistory.length})
          </h4>
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Filter ID, name, marked by…"
              className="pl-8 text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-100 max-h-72 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Unique ID</th>
                <th className="px-3 py-2">Participant</th>
                <th className="px-3 py-2">Mandal</th>
                <th className="px-3 py-2">Marked By</th>
                <th className="px-3 py-2">Gate / Method</th>
                <th className="px-3 py-2">Time</th>
                <th className="px-3 py-2 text-right">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessionHistory.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No attendance records for this session yet.
                  </td>
                </tr>
              ) : (
                sessionHistory.slice(0, 150).map((row) => (
                  <tr key={row.id || `${row.sessionId}_${row.uniqueId}`} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2 font-mono font-semibold text-slate-900">{row.uniqueId}</td>
                    <td className="px-3 py-2 font-medium text-slate-800">{row.person?.fullName || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{row.person?.mandal || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{row.scannedBy || '—'}</td>
                    <td className="px-3 py-2 text-slate-500">
                      {row.gateName || 'Gate'} · <Badge tone="slate">{row.entryMethod || 'QR'}</Badge>
                    </td>
                    <td className="px-3 py-2 text-slate-500">
                      {row.clientTimestamp ? new Date(row.clientTimestamp).toLocaleTimeString() : '—'}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1">
                        {row.person && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setDetailPerson(row.person)}
                            title="View participant details"
                          >
                            <Eye className="h-3.5 w-3.5 text-slate-600" /> View
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const ok = await confirmDialog({
                              title: `Undo attendance for ${row.uniqueId}?`,
                              message: `Remove ${row.person?.fullName || row.uniqueId} from ${currentSession?.sessionId || 'this session'}.`,
                              confirmText: 'Undo Mark',
                              tone: 'danger',
                            });
                            if (ok) handleUndoAttendance(row.uniqueId);
                          }}
                          title="Undo / Remove attendance mark"
                        >
                          <Undo2 className="h-3.5 w-3.5 text-rose-500" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Participant Details Modal */}
      <Modal
        open={Boolean(detailPerson)}
        onClose={() => setDetailPerson(null)}
        title="Participant Details"
        size="sm"
      >
        {detailPerson && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
              <p className="font-mono text-sm font-bold text-orange-600">{detailPerson.uniqueId}</p>
              <p className="mt-0.5 text-base font-bold text-slate-900">{detailPerson.fullName}</p>
              <p className="text-slate-500">{[detailPerson.mandal, detailPerson.zoneKshetra].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <p className="text-[10px] uppercase text-slate-400">Seva Role</p>
                <p className="font-medium text-slate-800">{detailPerson.sevaRole || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-slate-400">Mobile No</p>
                <p className="font-medium text-slate-800">{detailPerson.mobileNo || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-slate-400">Status</p>
                <p className="font-medium text-slate-800">{detailPerson.status || 'Confirmed'}</p>
              </div>
              {detailPerson.activeCardCode && (
                <div>
                  <p className="text-[10px] uppercase text-slate-400">Linked Card</p>
                  <p className="font-mono font-medium text-purple-700">{detailPerson.activeCardCode}</p>
                </div>
              )}
              {detailPerson.customFields &&
                Object.entries(detailPerson.customFields).map(([k, v]) => (
                  <div key={k}>
                    <p className="text-[10px] uppercase text-slate-400">{k}</p>
                    <p className="font-medium text-slate-800">{v || '—'}</p>
                  </div>
                ))}
            </div>
            <div className="border-t border-slate-100 pt-2">
              <p className="mb-1.5 text-[10px] font-semibold uppercase text-slate-400">Sessions Attended</p>
              <div className="flex flex-wrap gap-1.5">
                {sessions.map((s) => {
                  const isPres = mergedAttendance.some(
                    (a) =>
                      a.sessionId === s.id &&
                      String(a.uniqueId).toUpperCase() === String(detailPerson.uniqueId).toUpperCase()
                  );
                  return (
                    <Badge key={s.id} tone={isPres ? 'green' : 'slate'}>
                      {s.sessionId}: {isPres ? 'Present' : 'Absent'}
                    </Badge>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Full-Screen Gate Scanner Portal (Mobile: 50% Top / 50% Bottom; PC/Laptop: 50% Left Full Camera / 50% Right Details) */}
      {fullScreenOpen &&
        createPortal(
          <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 md:flex-row">
            {/* CAMERA PANEL (Mobile: Top 50dvh | PC: Left 50% Full Height) */}
            <div className="flex h-[50dvh] w-full flex-col justify-between bg-slate-950 p-3 text-white md:h-full md:w-1/2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-orange-400">
                    {currentSession?.sessionId || 'Session'} · {effectiveGateName}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Headcount: <strong className="text-white">{sessionAttendanceMap.size}</strong>/{roster.length} ·{' '}
                    <strong className="text-emerald-400">{throughput.perMin}/min</strong>
                    {!isOnline ? ' · Offline' : ''}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAutoNextScan((v) => !v)}
                    title="Toggle Auto Next Scan"
                    className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${autoNextScan ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                  >
                    Auto: {autoNextScan ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={toggleTorch}
                    title="Toggle Flashlight"
                    className={`rounded-lg p-1.5 ${torchOn ? 'bg-orange-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                  >
                    <Flashlight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    title="Switch Camera"
                    className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700"
                  >
                    <SwitchCamera className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={exitFullScreen}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                  >
                    <X className="h-4 w-4" /> Exit
                  </button>
                </div>
              </div>

              <div className="my-1.5 flex-1 min-h-0 overflow-hidden rounded-xl border border-slate-800 bg-black flex items-center justify-center">
                <div
                  id="shivir-qr-fullscreen-region"
                  className="w-full h-full flex items-center justify-center [&_video]:!w-full [&_video]:!h-full [&_video]:!object-contain"
                />
              </div>

              <form onSubmit={handleManualSubmit} className="flex gap-1.5">
                <Input
                  value={manualId}
                  onChange={(e) => setManualId(e.target.value)}
                  placeholder="Type Unique ID (e.g. BM-001)…"
                  className="h-8 bg-slate-900 border-slate-700 text-xs font-mono uppercase text-white placeholder:text-slate-500"
                />
                <Button type="submit" size="sm" variant="accent">Mark</Button>
              </form>
            </div>

            {/* DETAILS & HISTORY PANEL (Mobile: Bottom 50dvh | PC: Right 50% Full Height) */}
            <div className="h-[50dvh] w-full overflow-y-auto rounded-t-2xl bg-white p-3.5 space-y-3 md:h-full md:w-1/2 md:rounded-none md:border-l md:border-slate-200 md:p-4">
              {!isOnline && (
                <div className="flex items-center justify-between gap-2 rounded-full bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-400/50">
                  <span className="flex items-center gap-1.5 truncate">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500 animate-pulse" />
                    <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                    <span className="truncate">Offline · Saving locally until network returns</span>
                  </span>
                  {pendingOfflineCount > 0 && (
                    <span className="shrink-0 rounded-full bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">
                      {pendingOfflineCount}
                    </span>
                  )}
                </div>
              )}

              {isOnline && (pendingOfflineCount > 0 || syncing) && (
                <div className="flex items-center justify-between gap-2 rounded-full bg-sky-500/15 px-3 py-1.5 text-[11px] font-semibold text-sky-900 ring-1 ring-sky-400/50">
                  <span className="flex items-center gap-1.5 truncate">
                    <RefreshCw className={cn('h-3.5 w-3.5 shrink-0 text-sky-700', syncing && 'animate-spin')} />
                    <span className="truncate">
                      {syncing ? `Syncing ${pendingOfflineCount} to server…` : `${pendingOfflineCount} offline scan(s) ready`}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={onSyncNow}
                    disabled={syncing}
                    className="shrink-0 rounded-full bg-sky-600 px-2.5 py-0.5 text-[10px] font-bold text-white"
                  >
                    {syncing ? 'Syncing…' : 'Sync'}
                  </button>
                </div>
              )}

              {feedback ? (
                <div
                  className={cn(
                    'rounded-xl border-2 p-3.5',
                    feedback.state === 'success' && 'border-emerald-500 bg-emerald-50 text-emerald-950',
                    feedback.state === 'duplicate' && 'border-amber-500 bg-amber-50 text-amber-950',
                    feedback.state === 'error' && 'border-rose-500 bg-rose-50 text-rose-950'
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-bold">{feedback.title}</p>
                    <span className="text-[11px] opacity-75">{feedback.time}</span>
                  </div>
                  <p className="mt-0.5 text-xs font-medium">{feedback.subtitle}</p>
                  {feedback.meta && <p className="mt-1 text-[11px] opacity-75">{feedback.meta}</p>}

                  {lastScannedPerson && (
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-black/10 pt-2 text-[11px]">
                      <div>
                        <span className="opacity-60">Zone:</span>{' '}
                        <strong>{lastScannedPerson.zoneKshetra || '—'}</strong>
                      </div>
                      <div>
                        <span className="opacity-60">Mobile:</span>{' '}
                        <strong>{lastScannedPerson.mobileNo || '—'}</strong>
                      </div>
                      {lastScannedPerson.customFields &&
                        Object.entries(lastScannedPerson.customFields).map(([k, v]) => (
                          <div key={k}>
                            <span className="opacity-60">{k}:</span> <strong>{v || '—'}</strong>
                          </div>
                        ))}
                    </div>
                  )}

                  {(scanLocked || (feedback.state === 'success' && (feedback.uniqueId || feedback.kitUndoUid))) && (
                    <div className="mt-3 flex items-center gap-2 pt-1">
                      {scanLocked && (
                        <button
                          type="button"
                          onClick={handleNextScan}
                          className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-orange-500 active:scale-[0.99] transition-all"
                        >
                          Next Scan →
                        </button>
                      )}
                      {feedback.state === 'success' && (feedback.uniqueId || feedback.kitUndoUid) && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (feedback.kitUndoUid) {
                              await markRosterKitCollected(shivir.id, feedback.kitUndoUid, { collected: false });
                              setFeedback(null);
                            } else {
                              handleUndoAttendance(feedback.uniqueId);
                            }
                          }}
                          className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-bold text-rose-600 shadow-sm hover:bg-rose-50 active:scale-[0.99] transition-all"
                        >
                          <Undo2 className="h-4 w-4" /> Undo
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
                  Point camera at a QR badge — scanned person details will appear here.
                </div>
              )}

              {/* Scroll down for Session History */}
              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
                  <History className="h-3.5 w-3.5 text-orange-600" />
                  Session History ({sessionHistory.length})
                </h4>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {sessionHistory.slice(0, 50).map((row) => (
                    <div key={row.id || `${row.sessionId}_${row.uniqueId}`} className="flex items-center justify-between px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          <span className="font-mono text-orange-600">{row.uniqueId}</span> · {row.person?.fullName || '—'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {row.person?.mandal || '—'} · By {row.scannedBy || 'Volunteer'}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {row.clientTimestamp ? new Date(row.clientTimestamp).toLocaleTimeString() : '—'}
                      </span>
                    </div>
                  ))}
                  {sessionHistory.length === 0 && (
                    <p className="p-4 text-center text-xs text-slate-400">No scans yet for this session.</p>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
