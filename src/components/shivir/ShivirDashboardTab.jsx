// src/components/shivir/ShivirDashboardTab.jsx
import { useState, useMemo, useEffect } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  Users, UserCheck, CalendarCheck, Percent, Search,
  Check, Minus, UserX, Layers, MapPin, Filter, MessageCircle, GitCompare, Activity, PackageCheck,
  Download, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import {
  fetchShivirComparisonData,
  markShivirAttendance,
  unmarkShivirAttendance,
} from '../../services/shivirService';
import { removeSingleOfflineScan } from '../../lib/shivirOffline';
import { useToast } from '../../contexts/ToastContext';
import { confirmDialog } from '../ui/ConfirmHost';
import { cn } from '../../lib/cn';

function buildWhatsAppUrl(person, shivir, session) {
  const digits = String(person?.mobileNo || '').replace(/\D/g, '');
  if (!digits) return null;
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const sessionLabel = session ? `${session.sessionId} (${session.sessionName})` : 'today’s Shivir session';
  const msg = `Jai Swaminarayan ${person.fullName || ''} ji,\n\nWe noticed you haven't checked in yet for *${sessionLabel}* of *${shivir?.title || 'Shivir'} (${shivir?.year || ''})*.\nYour Unique ID is *${person.uniqueId}*.\n\nPlease reach the gate desk when you arrive. 🙏`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
}

function MetricCard({ icon: Icon, label, value, sub, tone = 'slate' }) {
  const TONES = {
    slate: 'bg-slate-50 text-slate-600 ring-slate-100',
    orange: 'bg-orange-50 text-orange-600 ring-orange-100',
    emerald: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
    sky: 'bg-sky-50 text-sky-600 ring-sky-100',
    amber: 'bg-amber-50 text-amber-600 ring-amber-100',
  };
  return (
    <Card className="p-4">
      <div className={cn('inline-flex h-9 w-9 items-center justify-center rounded-lg ring-1', TONES[tone])}>
        <Icon className="h-4 w-4" />
      </div>
      <p className="mt-3 text-2xl font-bold leading-none tracking-tight text-slate-900">{value}</p>
      <p className="mt-1 text-xs font-medium uppercase tracking-wide text-slate-400">{label}</p>
      {sub && <p className="mt-1 text-xs text-slate-500">{sub}</p>}
    </Card>
  );
}

export default function ShivirDashboardTab({ shivir, shivirs = [], sessions, roster, mergedAttendance, canMark = false, volunteer = null }) {
  const { showToast } = useToast();
  const [mandalFilter, setMandalFilter] = useState('all');
  const [zoneFilter, setZoneFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [gateFilter, setGateFilter] = useState('all');
  const [sessionFocus, setSessionFocus] = useState(() => sessions.find((s) => s.isActive)?.id || sessions[0]?.id || 'all');
  const [absenteeOnly, setAbsenteeOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [matrixPage, setMatrixPage] = useState(1);
  const [matrixPageSize, setMatrixPageSize] = useState(50);
  const [pageJump, setPageJump] = useState('1');

  useEffect(() => {
    const active = sessions.find((s) => s.isActive) || sessions[0];
    if (active?.id && (sessionFocus === 'all' || !sessions.some((s) => s.id === sessionFocus))) {
      setSessionFocus(active.id);
    }
  }, [sessions]);

  // Multi-Year Comparison state (loaded on-demand to preserve Firebase free-tier reads)
  const otherShivirs = useMemo(() => shivirs.filter((s) => s.id !== shivir?.id), [shivirs, shivir?.id]);
  const [compareId, setCompareId] = useState('');
  const [compareData, setCompareData] = useState(null);
  const [comparing, setComparing] = useState(false);

  const runComparison = async () => {
    const targetId = compareId || otherShivirs[0]?.id;
    if (!targetId) return;
    setComparing(true);
    try {
      const targetShivir = otherShivirs.find((s) => s.id === targetId);
      const { roster: cRoster, attendance: cAtt } = await fetchShivirComparisonData(targetId);
      const cPresentSet = new Set(cAtt.map((a) => String(a.uniqueId || '').trim().toUpperCase()));
      const cUniquePresent = cRoster.filter((r) => cPresentSet.has(String(r.uniqueId || '').trim().toUpperCase())).length;
      const cPct = cRoster.length ? Math.round((cUniquePresent / cRoster.length) * 100) : 0;

      const mandalsUnion = Array.from(
        new Set([...roster.map((r) => r.mandal), ...cRoster.map((r) => r.mandal)].filter(Boolean))
      ).sort();

      const mandalRows = mandalsUnion.map((m) => {
        const curList = roster.filter((r) => r.mandal === m);
        const curPres = curList.filter((r) => uniquePresentSet.has(String(r.uniqueId).toUpperCase())).length;
        const curPct = curList.length ? Math.round((curPres / curList.length) * 100) : 0;

        const prevList = cRoster.filter((r) => r.mandal === m);
        const prevPres = prevList.filter((r) => cPresentSet.has(String(r.uniqueId).toUpperCase())).length;
        const prevPct = prevList.length ? Math.round((prevPres / prevList.length) * 100) : 0;

        return {
          mandal: m,
          curTotal: curList.length,
          curPres,
          curPct,
          prevTotal: prevList.length,
          prevPres,
          prevPct,
          deltaPct: curPct - prevPct,
        };
      });

      setCompareData({
        other: targetShivir,
        otherTotal: cRoster.length,
        otherPresent: cUniquePresent,
        otherPct: cPct,
        mandalRows,
      });
    } finally {
      setComparing(false);
    }
  };

  // Keep sessionFocus valid when sessions load
  const activeSession = useMemo(
    () => sessions.find((s) => s.isActive) || sessions[0] || null,
    [sessions]
  );

  // Build attendance lookup: sessionId -> Set(uniqueId) & gate lookup
  const { attendanceBySession, uniquePresentSet, gatesList } = useMemo(() => {
    const bySession = new Map();
    const uniqueSet = new Set();
    const gates = new Set();
    for (const s of sessions) bySession.set(s.id, new Set());
    for (const a of mergedAttendance) {
      const uid = String(a.uniqueId || '').trim().toUpperCase();
      if (!uid) continue;
      if (gateFilter !== 'all' && a.gateName !== gateFilter) continue;
      if (!bySession.has(a.sessionId)) bySession.set(a.sessionId, new Set());
      bySession.get(a.sessionId).add(uid);
      uniqueSet.add(uid);
      if (a.gateName) gates.add(a.gateName);
    }
    // Also collect all gates regardless of gateFilter for dropdown
    const allGates = new Set(mergedAttendance.map((a) => a.gateName).filter(Boolean));
    return {
      attendanceBySession: bySession,
      uniquePresentSet: uniqueSet,
      gatesList: Array.from(allGates).sort(),
    };
  }, [sessions, mergedAttendance, gateFilter]);

  const mandalOptions = useMemo(
    () => Array.from(new Set(roster.map((r) => r.mandal).filter(Boolean))).sort(),
    [roster]
  );
  const zoneOptions = useMemo(
    () => Array.from(new Set(roster.map((r) => r.zoneKshetra).filter(Boolean))).sort(),
    [roster]
  );
  const roleOptions = useMemo(
    () => Array.from(new Set(roster.map((r) => r.sevaRole).filter(Boolean))).sort(),
    [roster]
  );

  // Filtered roster for matrix & breakdowns
  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    const targetSid = sessionFocus !== 'all' ? sessionFocus : activeSession?.id;
    return roster.filter((r) => {
      if (mandalFilter !== 'all' && r.mandal !== mandalFilter) return false;
      if (zoneFilter !== 'all' && r.zoneKshetra !== zoneFilter) return false;
      if (roleFilter !== 'all' && r.sevaRole !== roleFilter) return false;
      if (absenteeOnly && targetSid) {
        const set = attendanceBySession.get(targetSid);
        if (set?.has(String(r.uniqueId).toUpperCase())) return false;
      }
      if (!q) return true;
      return (
        String(r.uniqueId || '').toLowerCase().includes(q) ||
        String(r.fullName || '').toLowerCase().includes(q) ||
        String(r.mobileNo || '').toLowerCase().includes(q)
      );
    });
  }, [roster, mandalFilter, zoneFilter, roleFilter, absenteeOnly, sessionFocus, activeSession, attendanceBySession, search]);

  const totalMatrixPages = Math.max(1, Math.ceil(filteredRoster.length / matrixPageSize));

  useEffect(() => {
    setMatrixPage(1);
    setPageJump('1');
  }, [mandalFilter, zoneFilter, roleFilter, gateFilter, absenteeOnly, sessionFocus, search, matrixPageSize]);

  useEffect(() => {
    if (matrixPage > totalMatrixPages) {
      setMatrixPage(totalMatrixPages);
      setPageJump(String(totalMatrixPages));
    }
  }, [matrixPage, totalMatrixPages]);

  const paginatedRoster = useMemo(() => {
    const start = (matrixPage - 1) * matrixPageSize;
    return filteredRoster.slice(start, start + matrixPageSize);
  }, [filteredRoster, matrixPage, matrixPageSize]);

  const goToMatrixPage = (p) => {
    const clamped = Math.max(1, Math.min(totalMatrixPages, Number(p) || 1));
    setMatrixPage(clamped);
    setPageJump(String(clamped));
  };

  // Summary KPIs
  const totalRegistered = roster.length;
  const totalUniquePresent = useMemo(() => {
    const rosterIds = new Set(roster.map((r) => String(r.uniqueId).toUpperCase()));
    let c = 0;
    for (const uid of uniquePresentSet) {
      if (rosterIds.has(uid)) c++;
    }
    return c;
  }, [roster, uniquePresentSet]);

  const activeSessionPresent = activeSession
    ? attendanceBySession.get(activeSession.id)?.size || 0
    : 0;
  const overallPct = totalRegistered > 0 ? Math.round((totalUniquePresent / totalRegistered) * 100) : 0;

  // Mandal Breakdown (for Single or Mixed Mandal Shivirs)
  const mandalStats = useMemo(() => {
    const targetSid = sessionFocus !== 'all' ? sessionFocus : activeSession?.id;
    const targetSet = targetSid ? attendanceBySession.get(targetSid) : uniquePresentSet;
    return mandalOptions.map((m) => {
      const members = roster.filter((r) => r.mandal === m);
      const present = members.filter((r) => targetSet?.has(String(r.uniqueId).toUpperCase())).length;
      const pct = members.length ? Math.round((present / members.length) * 100) : 0;
      return { name: m, total: members.length, present, pct };
    });
  }, [mandalOptions, roster, sessionFocus, activeSession, attendanceBySession, uniquePresentSet]);

  // Zone / Kshetra Breakdown
  const zoneStats = useMemo(() => {
    const targetSid = sessionFocus !== 'all' ? sessionFocus : activeSession?.id;
    const targetSet = targetSid ? attendanceBySession.get(targetSid) : uniquePresentSet;
    return zoneOptions.map((z) => {
      const members = roster.filter((r) => r.zoneKshetra === z);
      const present = members.filter((r) => targetSet?.has(String(r.uniqueId).toUpperCase())).length;
      const pct = members.length ? Math.round((present / members.length) * 100) : 0;
      return { name: z, total: members.length, present, pct };
    });
  }, [zoneOptions, roster, sessionFocus, activeSession, attendanceBySession, uniquePresentSet]);

  // Gate-Wise Live Sync & Volunteer Leaderboard
  const gateLeaderboard = useMemo(() => {
    const targetSid = sessionFocus !== 'all' ? sessionFocus : activeSession?.id;
    const cutoff5Min = Date.now() - 5 * 60 * 1000;
    const map = new Map();
    for (const a of mergedAttendance) {
      if (targetSid && a.sessionId !== targetSid) continue;
      const gName = String(a.gateName || 'Unassigned Gate').trim();
      if (!map.has(gName)) {
        map.set(gName, {
          gateName: gName,
          count: 0,
          last5Min: 0,
          offlineCount: 0,
          volunteers: new Set(),
          lastScanTs: 0,
        });
      }
      const entry = map.get(gName);
      entry.count += 1;
      if (a._offline) entry.offlineCount += 1;
      if (a.scannedBy) entry.volunteers.add(a.scannedBy);
      const ts = a.clientTimestamp ? new Date(a.clientTimestamp).getTime() : 0;
      if (ts >= cutoff5Min) entry.last5Min += 1;
      if (ts > entry.lastScanTs) entry.lastScanTs = ts;
    }
    const list = Array.from(map.values())
      .map((item) => ({
        ...item,
        volunteersList: Array.from(item.volunteers),
        perMin: (item.last5Min / 5).toFixed(1),
      }))
      .sort((a, b) => b.count - a.count);
    return list;
  }, [mergedAttendance, sessionFocus, activeSession]);

  // Optional Kit / Distribution Stats
  const kitStats = useMemo(() => {
    if (!shivir?.enableKitDistribution) return null;
    const collected = roster.filter((r) => r.kitCollected).length;
    const pct = roster.length ? Math.round((collected / roster.length) * 100) : 0;
    return { collected, total: roster.length, pct, label: shivir.kitLabel || 'Shivir Kit / Coupon' };
  }, [roster, shivir?.enableKitDistribution, shivir?.kitLabel]);

  const downloadGroupPDF = (groupType, groupName) => {
    const targetSid = sessionFocus !== 'all' ? sessionFocus : activeSession?.id;
    const targetSess = sessions.find((s) => s.id === targetSid);
    const members = roster.filter((r) =>
      groupType === 'mandal' ? r.mandal === groupName : r.zoneKshetra === groupName
    );
    const attByUid = new Map();
    for (const a of mergedAttendance) {
      if (targetSid && a.sessionId !== targetSid) continue;
      const uid = String(a.uniqueId || '').trim().toUpperCase();
      if (uid && !attByUid.has(uid)) attByUid.set(uid, a);
    }

    const absentRows = [];
    const presentRows = [];
    for (const r of members) {
      const uid = String(r.uniqueId || '').trim().toUpperCase();
      const rec = attByUid.get(uid);
      if (rec) {
        presentRows.push([
          r.uniqueId,
          r.fullName || '—',
          groupType === 'mandal' ? (r.zoneKshetra || '—') : (r.mandal || '—'),
          r.mobileNo || '—',
          rec.clientTimestamp ? new Date(rec.clientTimestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—',
          rec.gateName || '—',
        ]);
      } else {
        absentRows.push([
          r.uniqueId,
          r.fullName || '—',
          groupType === 'mandal' ? (r.zoneKshetra || '—') : (r.mandal || '—'),
          r.sevaRole || '—',
          r.mobileNo || '—',
        ]);
      }
    }

    const pct = members.length ? Math.round((presentRows.length / members.length) * 100) : 0;
    const doc = new jsPDF();
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(14);
    doc.text(`${groupType === 'mandal' ? 'Mandal' : 'Zone / Kshetra'}: ${groupName}`, 14, 12);
    doc.setFontSize(9);
    doc.text(
      `${shivir?.title || 'Shivir'} (${shivir?.year || ''}) · ${targetSess ? `${targetSess.sessionId} (${targetSess.sessionName})` : 'All Sessions'}`,
      14,
      19
    );
    doc.text(
      `Total: ${members.length}   |   Present: ${presentRows.length} (${pct}%)   |   Not Present: ${absentRows.length}`,
      14,
      25
    );
    doc.setTextColor(15, 23, 42);

    let nextY = 34;
    doc.setFontSize(11);
    doc.setTextColor(190, 18, 60);
    doc.text(`Not Present / Absentee List (${absentRows.length})`, 14, nextY);
    doc.setTextColor(15, 23, 42);
    autoTable(doc, {
      startY: nextY + 3,
      head: [['Unique ID', 'Full Name', groupType === 'mandal' ? 'Zone' : 'Mandal', 'Seva Role', 'Mobile']],
      body: absentRows.length ? absentRows : [['—', 'All members are present!', '—', '—', '—']],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [225, 29, 72] },
    });

    nextY = (doc.lastAutoTable?.finalY || nextY + 10) + 10;
    doc.setFontSize(11);
    doc.setTextColor(4, 120, 87);
    doc.text(`Present List (${presentRows.length})`, 14, nextY);
    doc.setTextColor(15, 23, 42);
    autoTable(doc, {
      startY: nextY + 3,
      head: [['Unique ID', 'Full Name', groupType === 'mandal' ? 'Zone' : 'Mandal', 'Mobile', 'Time', 'Gate']],
      body: presentRows.length ? presentRows : [['—', 'No one marked present yet.', '—', '—', '—', '—']],
      styles: { fontSize: 8 },
      headStyles: { fillColor: [5, 150, 105] },
    });

    const safeName = String(groupName || 'Group').replace(/[^a-zA-Z0-9_-]/g, '_');
    doc.save(`Shivir_${shivir?.year || ''}_${groupType}_${safeName}.pdf`);
    showToast({ type: 'success', message: `Downloaded ${groupName} PDF (${absentRows.length} absent, ${presentRows.length} present).` });
  };

  const toggleMatrixAttendance = async (person, session, isCurrentlyPresent) => {
    if (!canMark) return;
    const uid = String(person.uniqueId).toUpperCase();
    if (isCurrentlyPresent) {
      const ok = await confirmDialog({
        title: `Undo attendance for ${person.fullName}?`,
        message: `Remove ${uid} from session ${session.sessionId} (${session.sessionName}).`,
        confirmText: 'Undo Mark',
        tone: 'danger',
      });
      if (!ok) return;
      removeSingleOfflineScan(shivir.id, session.id, uid);
      try {
        await unmarkShivirAttendance(shivir.id, session.id, uid);
        showToast({ type: 'info', message: `Removed ${uid} from ${session.sessionId}.` });
      } catch (err) {
        showToast({ type: 'error', message: err?.message || 'Could not undo attendance.' });
      }
    } else {
      try {
        await markShivirAttendance({
          shivirId: shivir.id,
          sessionId: session.id,
          uniqueId: uid,
          gateName: 'Post-Session History',
          entryMethod: 'Manual',
          scannedBy: volunteer?.name || 'Admin',
        });
        showToast({ type: 'success', message: `Marked ${person.fullName} (${uid}) present in ${session.sessionId}.` });
      } catch (err) {
        showToast({ type: 'error', message: err?.message || 'Could not mark attendance.' });
      }
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Live Summary Overview */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard
          icon={Users}
          label="Total Registered"
          value={totalRegistered}
          sub={`${mandalOptions.length || shivir?.mandals?.length || 0} Mandal(s)`}
          tone="slate"
        />
        <MetricCard
          icon={UserCheck}
          label="Unique Present (All)"
          value={totalUniquePresent}
          sub="Attended ≥ 1 session"
          tone="emerald"
        />
        <MetricCard
          icon={CalendarCheck}
          label={activeSession ? `Active: ${activeSession.sessionId}` : 'Active Session'}
          value={activeSessionPresent}
          sub={activeSession ? `${activeSession.sessionName}` : 'No active session'}
          tone="orange"
        />
        <MetricCard
          icon={Percent}
          label="Overall Turnout"
          value={`${overallPct}%`}
          sub={`${totalRegistered - totalUniquePresent} not yet checked in`}
          tone="sky"
        />
      </div>

      {/* Optional Kit / Seat / Coupon Distribution Progress */}
      {kitStats && (
        <Card className="p-4 border-orange-200 bg-orange-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-orange-100 text-orange-700">
                <PackageCheck className="h-4 w-4" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-slate-900">{kitStats.label} Distribution</h4>
                <p className="text-xs text-slate-500">
                  {kitStats.collected} collected · {Math.max(0, kitStats.total - kitStats.collected)} remaining
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-2 w-32 overflow-hidden rounded-full bg-orange-100">
                <div className="h-full bg-orange-600" style={{ width: `${kitStats.pct}%` }} />
              </div>
              <span className="text-sm font-bold text-orange-700">{kitStats.pct}%</span>
            </div>
          </div>
        </Card>
      )}

      {/* 2. Session-by-Session Breakdown */}
      <Card className="overflow-hidden">
        <div className="border-b border-slate-100 px-4 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Session-by-Session Breakdown</h3>
          <span className="text-xs text-slate-400">{sessions.length} session(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/70 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Session</th>
                <th className="px-4 py-2.5">Day &amp; Timing</th>
                <th className="px-4 py-2.5 text-right">Present</th>
                <th className="px-4 py-2.5 text-right">Absent</th>
                <th className="px-4 py-2.5 text-right">Attendance %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    No sessions configured yet. Go to the Sessions &amp; Timings tab to add sessions.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => {
                  const presentCount = attendanceBySession.get(s.id)?.size || 0;
                  const absentCount = Math.max(0, totalRegistered - presentCount);
                  const pct = totalRegistered > 0 ? Math.round((presentCount / totalRegistered) * 100) : 0;
                  return (
                    <tr key={s.id} className={cn(s.isActive && 'bg-emerald-50/30')}>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                            {s.sessionId}
                          </span>
                          <span className="font-medium text-slate-900">{s.sessionName}</span>
                          {s.isActive && <Badge tone="green">Active</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-500">
                        {s.eventDay} · {s.startTime || '—'}–{s.endTime || '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold text-emerald-700">{presentCount}</td>
                      <td className="px-4 py-2.5 text-right text-rose-600">{absentCount}</td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="w-9 text-right font-semibold text-slate-700">{pct}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 3. Mandal & Zone Breakdown */}
      {(mandalStats.length > 0 || zoneStats.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Layers className="h-4 w-4 text-orange-600" />
                Mandal Breakdown
              </h4>
              <span className="text-[11px] text-slate-400">
                {sessionFocus !== 'all' ? sessionFocus : activeSession?.sessionId || 'Overall'}
              </span>
            </div>
            <div className="space-y-2.5">
              {mandalStats.map((m) => (
                <div key={m.name} className="text-xs">
                  <div className="flex items-center justify-between gap-2 font-medium text-slate-700">
                    <span className="truncate">{m.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span>
                        {m.present} / {m.total} ({m.pct}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => downloadGroupPDF('mandal', m.name)}
                        title={`Download ${m.name} Present & Absent PDF`}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-orange-300 hover:text-orange-700"
                      >
                        <Download className="h-2.5 w-2.5" /> PDF
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-orange-500" style={{ width: `${m.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <MapPin className="h-4 w-4 text-sky-600" />
                Zone / Kshetra Breakdown
              </h4>
              <span className="text-[11px] text-slate-400">{zoneStats.length} zones</span>
            </div>
            <div className="max-h-52 space-y-2.5 overflow-y-auto pr-1">
              {zoneStats.map((z) => (
                <div key={z.name} className="text-xs">
                  <div className="flex items-center justify-between gap-2 font-medium text-slate-700">
                    <span className="truncate">{z.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span>
                        {z.present} / {z.total} ({z.pct}%)
                      </span>
                      <button
                        type="button"
                        onClick={() => downloadGroupPDF('zone', z.name)}
                        title={`Download ${z.name} Present & Absent PDF`}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:border-sky-300 hover:text-sky-700"
                      >
                        <Download className="h-2.5 w-2.5" /> PDF
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-sky-500" style={{ width: `${z.pct}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 3b. Gate-Wise Live Sync & Volunteer Leaderboard */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Activity className="h-4 w-4 text-emerald-600" />
              Gate-Wise Live Sync &amp; Volunteer Leaderboard
            </h4>
            <p className="text-[11px] text-slate-500">
              Spot busy or slow queues during peak arrival. Click any gate to filter the attendance matrix below.
            </p>
          </div>
          <span className="text-[11px] text-slate-400">
            {gateLeaderboard.length} active gate(s)
          </span>
        </div>

        {gateLeaderboard.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">
            No gate scans recorded yet for this session.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {gateLeaderboard.map((g, idx) => {
              const topCount = gateLeaderboard[0]?.count || 1;
              const barPct = Math.round((g.count / topCount) * 100);
              const isSelected = gateFilter === g.gateName;
              return (
                <button
                  key={g.gateName}
                  type="button"
                  onClick={() => setGateFilter((prev) => (prev === g.gateName ? 'all' : g.gateName))}
                  className={cn(
                    'rounded-xl border p-3 text-left transition-all',
                    isSelected
                      ? 'border-orange-500 bg-orange-50/70 ring-1 ring-orange-200'
                      : 'border-slate-100 bg-slate-50/60 hover:border-slate-200 hover:bg-white'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[10px] font-bold text-white">
                        {idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-slate-900">{g.gateName}</span>
                    </div>
                    <span className="shrink-0 text-sm font-bold text-emerald-700">{g.count}</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${barPct}%` }} />
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="truncate">
                      {g.volunteersList.length ? g.volunteersList.join(', ') : 'Volunteer'}
                    </span>
                    <span className="shrink-0 font-medium text-slate-600">
                      {g.perMin}/min · {g.lastScanTs ? new Date(g.lastScanTs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                      {g.offlineCount > 0 && (
                        <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] text-amber-800">
                          +{g.offlineCount} offline
                        </span>
                      )}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* 4. Multi-Level Filters + Individual Karyakar Matrix + Absentee Toggle */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Filter className="h-4 w-4 text-slate-500" />
            Individual Attendance Matrix ({filteredRoster.length})
          </h3>
          <Button
            size="sm"
            variant={absenteeOnly ? 'dangerSolid' : 'secondary'}
            onClick={() => setAbsenteeOnly((v) => !v)}
          >
            <UserX className="h-3.5 w-3.5" />
            {absenteeOnly ? 'Showing Absentees Only' : 'Show Absentees Only'}
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-7">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, Name, Mobile…"
              className="pl-8 text-xs"
            />
          </div>
          <Select value={sessionFocus} onChange={(e) => setSessionFocus(e.target.value)} className="text-xs">
            <option value="all">All Sessions</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.sessionId} · {s.sessionName}
              </option>
            ))}
          </Select>
          <Select value={mandalFilter} onChange={(e) => setMandalFilter(e.target.value)} className="text-xs">
            <option value="all">All Mandals</option>
            {mandalOptions.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </Select>
          <Select value={zoneFilter} onChange={(e) => setZoneFilter(e.target.value)} className="text-xs">
            <option value="all">All Zones</option>
            {zoneOptions.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </Select>
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="text-xs">
            <option value="all">All Seva Roles</option>
            {roleOptions.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </Select>
          <Select value={gateFilter} onChange={(e) => setGateFilter(e.target.value)} className="text-xs">
            <option value="all">All Gates</option>
            {gatesList.map((g) => (
              <option key={g} value={g}>{g}</option>
            ))}
          </Select>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-100">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">ID</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Mandal</th>
                <th className="px-3 py-2">Zone</th>
                {sessions.map((s) => (
                  <th key={s.id} className="px-2.5 py-2 text-center" title={s.sessionName}>
                    {s.sessionId}
                  </th>
                ))}
                <th className="px-3 py-2 text-right">Score</th>
                <th className="px-3 py-2 text-right">WhatsApp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRoster.length === 0 ? (
                <tr>
                  <td colSpan={6 + sessions.length} className="px-4 py-8 text-center text-slate-400">
                    No participants match the current filters.
                  </td>
                </tr>
              ) : (
                paginatedRoster.map((r) => {
                  const uid = String(r.uniqueId).toUpperCase();
                  let attendedCount = 0;
                  const targetSessionObj =
                    (sessionFocus !== 'all' ? sessions.find((s) => s.id === sessionFocus) : null) ||
                    activeSession;
                  const waUrl = buildWhatsAppUrl(r, shivir, targetSessionObj);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900">{r.uniqueId}</td>
                      <td className="px-3 py-2 font-medium text-slate-800">{r.fullName}</td>
                      <td className="px-3 py-2 text-slate-600">{r.mandal || '—'}</td>
                      <td className="px-3 py-2 text-slate-500">{r.zoneKshetra || '—'}</td>
                      {sessions.map((s) => {
                        const present = attendanceBySession.get(s.id)?.has(uid);
                        if (present) attendedCount++;
                        return (
                          <td key={s.id} className="px-2.5 py-2 text-center">
                            {canMark ? (
                              <button
                                type="button"
                                onClick={() => toggleMatrixAttendance(r, s, present)}
                                title={
                                  present
                                    ? `Click to undo ${r.fullName} in ${s.sessionId}`
                                    : `Click to mark ${r.fullName} present in ${s.sessionId}`
                                }
                                className="inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-slate-100"
                              >
                                {present ? (
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                                    <Check className="h-3 w-3" />
                                  </span>
                                ) : (
                                  <Minus className="h-3.5 w-3.5 text-slate-300 hover:text-emerald-600" />
                                )}
                              </button>
                            ) : present ? (
                              <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                                <Check className="h-3 w-3" />
                              </span>
                            ) : (
                              <Minus className="mx-auto h-3.5 w-3.5 text-slate-300" />
                            )}
                          </td>
                        );
                      })}
                      <td className="px-3 py-2 text-right font-semibold text-slate-700">
                        {attendedCount}/{sessions.length}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {waUrl ? (
                          <a
                            href={waUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`Send WhatsApp message to ${r.mobileNo}`}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                          >
                            <MessageCircle className="h-3 w-3" />
                            Send
                          </a>
                        ) : (
                          <span className="text-[11px] text-slate-300">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {filteredRoster.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-3 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-slate-600">
                <span>
                  Showing{' '}
                  <strong>
                    {(matrixPage - 1) * matrixPageSize + 1}–{Math.min(matrixPage * matrixPageSize, filteredRoster.length)}
                  </strong>{' '}
                  of <strong>{filteredRoster.length}</strong>
                </span>
                <select
                  value={matrixPageSize}
                  onChange={(e) => setMatrixPageSize(Number(e.target.value))}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                  title="Rows per page"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                  <option value={200}>200 / page</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={matrixPage <= 1}
                  onClick={() => goToMatrixPage(matrixPage - 1)}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    goToMatrixPage(pageJump);
                  }}
                  className="flex items-center gap-1.5 px-1 text-slate-600"
                >
                  <span>Page</span>
                  <input
                    type="number"
                    min={1}
                    max={totalMatrixPages}
                    value={pageJump}
                    onChange={(e) => setPageJump(e.target.value)}
                    onBlur={() => goToMatrixPage(pageJump)}
                    className="h-7 w-12 rounded-md border border-slate-200 bg-white text-center text-xs font-semibold text-slate-800"
                  />
                  <span>of {totalMatrixPages}</span>
                </form>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={matrixPage >= totalMatrixPages}
                  onClick={() => goToMatrixPage(matrixPage + 1)}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* 5. Multi-Year Shivir Attendance Comparison */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <GitCompare className="h-4 w-4 text-orange-600" />
              Multi-Year Attendance Comparison
            </h3>
            <p className="text-xs text-slate-500">
              Compare {shivir?.year} turnout against a previous year’s Shivir (loads on demand).
            </p>
          </div>
          {otherShivirs.length > 0 && (
            <div className="flex items-center gap-2">
              <Select
                value={compareId || otherShivirs[0]?.id}
                onChange={(e) => setCompareId(e.target.value)}
                className="w-60 text-xs"
              >
                {otherShivirs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.year} · {s.title}
                  </option>
                ))}
              </Select>
              <Button size="sm" variant="primary" onClick={runComparison} disabled={comparing}>
                {comparing ? 'Comparing…' : 'Compare'}
              </Button>
            </div>
          )}
        </div>

        {otherShivirs.length === 0 ? (
          <p className="text-xs text-slate-400">
            Create another year’s Shivir (e.g. {Number(shivir?.year || 2026) - 1} or {Number(shivir?.year || 2026) + 1}) to compare multi-year attendance trends.
          </p>
        ) : compareData ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium uppercase text-slate-400">{shivir?.year} (Current)</p>
                <p className="mt-1 text-lg font-bold text-slate-900">
                  {totalUniquePresent} / {totalRegistered} ({overallPct}%)
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium uppercase text-slate-400">
                  {compareData.other?.year} · {compareData.other?.title}
                </p>
                <p className="mt-1 text-lg font-bold text-slate-900">
                  {compareData.otherPresent} / {compareData.otherTotal} ({compareData.otherPct}%)
                </p>
              </div>
              <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium uppercase text-slate-400">Year-over-Year Change</p>
                <p
                  className={cn(
                    'mt-1 text-lg font-bold',
                    overallPct - compareData.otherPct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                  )}
                >
                  {overallPct - compareData.otherPct >= 0 ? '+' : ''}
                  {overallPct - compareData.otherPct}% turnout
                </p>
              </div>
            </div>

            {compareData.mandalRows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-100">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Mandal</th>
                      <th className="px-3 py-2 text-right">{compareData.other?.year}</th>
                      <th className="px-3 py-2 text-right">{shivir?.year}</th>
                      <th className="px-3 py-2 text-right">YoY Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {compareData.mandalRows.map((row) => (
                      <tr key={row.mandal}>
                        <td className="px-3 py-2 font-medium text-slate-800">{row.mandal}</td>
                        <td className="px-3 py-2 text-right text-slate-600">
                          {row.prevPres}/{row.prevTotal} ({row.prevPct}%)
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900">
                          {row.curPres}/{row.curTotal} ({row.curPct}%)
                        </td>
                        <td
                          className={cn(
                            'px-3 py-2 text-right font-semibold',
                            row.deltaPct >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          )}
                        >
                          {row.deltaPct >= 0 ? '+' : ''}
                          {row.deltaPct}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
