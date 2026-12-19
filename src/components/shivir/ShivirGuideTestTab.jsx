// src/components/shivir/ShivirGuideTestTab.jsx
// Interactive Shivir Attendance Self-Test & Step-by-Step User Guide.
// Helps new coordinators verify all scanner states, offline caching, and
// test sessions before gates open, with a clear mobile-friendly walkthrough.

import { useState } from 'react';
import {
  CheckCircle2, AlertTriangle, XCircle, Play, Trash2,
  BookOpen, ShieldCheck, Volume2, WifiOff, QrCode, Users,
  Clock, FileBarChart2, ListOrdered, Sparkles,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import {
  saveShivirSession,
  deleteShivirSession,
} from '../../services/shivirService';
import {
  loadShivirCache,
  playSuccessBeep,
  playDuplicateBeep,
  playErrorBuzz,
} from '../../lib/shivirOffline';
import { useToast } from '../../contexts/ToastContext';
import { cn } from '../../lib/cn';

const GUIDE_STEPS = [
  {
    step: 1,
    icon: Sparkles,
    title: 'Create or Select a Shivir',
    desc: 'Click "+ New Shivir" at the top. Enter the Title, Year (e.g. 2026), Venue, Dates, and select 1 Mandal (Single) or 2+ Mandals (Mixed Shivir). Optionally enable "Secret QR Token Protection" to block third-party forged QRs.',
  },
  {
    step: 2,
    icon: Clock,
    title: 'Configure Sessions & Timings',
    desc: 'Open "Sessions & Timings" and click "Add 5-Session Preset" (or add custom sessions across Day 1–3 with Start & End times). Click "Set Active" on the session that is currently open at the gate.',
  },
  {
    step: 3,
    icon: Users,
    title: 'Import Excel Roster & Print ID Cards / QR Stickers',
    desc: 'Open "Roster & ID Cards", download the Sample Excel if needed, and import your roster with fixed Unique_IDs (e.g. BM-001). Then use "Bulk ID Cards Studio" (upload your blank card template), "QR Stickers (Gumming Sheet)" (mm/cm/in on A4/A3/12x18/Custom), or "ID Merge CSV" for CorelDRAW/InDesign.',
  },
  {
    step: 4,
    icon: QrCode,
    title: 'Pre-Printed Blank QR Pool (Optional)',
    desc: 'If cards were printed without IDs, print a Blank Pre-Printed Pool (e.g. QR-0001 to QR-0200) from "QR Stickers (Gumming Sheet)". At the registration desk, click "Link" on any person to activate/assign their sticker to their Original Unique_ID.',
  },
  {
    step: 5,
    icon: ShieldCheck,
    title: 'Run Gate Scanner (Online or Offline)',
    desc: 'Open "Gate Scanner", confirm the Locked Active Session & Gate Name, and click "Start Camera" (or use a USB 2D scanner / Manual ID box). Green + High Beep = Valid, Amber + Double Beep = Already Scanned, Red + Low Buzz = Invalid. If Wi-Fi drops, scans queue locally and auto-sync when online.',
  },
  {
    step: 6,
    icon: ListOrdered,
    title: 'Build Agenda & Circulate Cabin PDF',
    desc: 'Open "Agenda & Cue Sheet" to add program segments with dedicated Light Cabin, AV Playback, Sound, and Stage cues. Click "Print Illustrative PDF" to circulate a master or department-specific sheet.',
  },
  {
    step: 7,
    icon: FileBarChart2,
    title: 'Live Dashboard, WhatsApp Follow-Up & Reports',
    desc: 'Use "Dashboard & Stats" for live headcounts, Mandal/Zone breakdowns, "Show Absentees Only", one-click WhatsApp (wa.me) reminders, and Multi-Year comparison. Export per-session or combined Excel/PDF reports in "Reports & Export".',
  },
];

export default function ShivirGuideTestTab({ shivir, sessions, roster, canManage }) {
  const { showToast } = useToast();
  const [testResults, setTestResults] = useState(null);
  const [simState, setSimState] = useState(null);
  const [creatingTestSession, setCreatingTestSession] = useState(false);

  const hasTestSession = sessions.some((s) => s.sessionId === 'TEST' || s.id === 'TEST');

  const runReadinessCheck = () => {
    const cache = loadShivirCache(shivir?.id);
    const activeSess = sessions.find((s) => s.isActive);
    const results = [
      {
        label: 'Shivir Created & Selected',
        ok: Boolean(shivir?.id),
        detail: shivir ? `${shivir.title} (${shivir.year})` : 'No Shivir selected',
      },
      {
        label: 'Sessions Configured',
        ok: sessions.length > 0,
        detail: sessions.length ? `${sessions.length} session(s) ready` : 'Add sessions in Sessions & Timings',
      },
      {
        label: 'Active Gate Session Set',
        ok: Boolean(activeSess),
        detail: activeSess ? `${activeSess.sessionId} · ${activeSess.sessionName}` : 'Mark one session Active',
      },
      {
        label: 'Master Roster Imported',
        ok: roster.length > 0,
        detail: roster.length ? `${roster.length} participant(s) loaded` : 'Import Excel in Roster & ID Cards',
      },
      {
        label: 'Offline Cache Ready (Wi-Fi Drop Protection)',
        ok: cache.roster.length > 0 || roster.length > 0,
        detail: `${cache.roster.length} roster & ${cache.sessions.length} session(s) cached locally`,
      },
      {
        label: 'LocalStorage Queue Writable',
        ok: (() => {
          try {
            localStorage.setItem('mds_shivir_test_rw', '1');
            localStorage.removeItem('mds_shivir_test_rw');
            return true;
          } catch {
            return false;
          }
        })(),
        detail: 'Device can store offline scans safely',
      },
    ];
    setTestResults(results);
    const passed = results.filter((r) => r.ok).length;
    showToast({
      type: passed === results.length ? 'success' : 'info',
      message: `Readiness Check: ${passed}/${results.length} checks passed.`,
    });
  };

  const simulateFeedback = (type) => {
    if (type === 'success') {
      playSuccessBeep();
      setSimState({
        type: 'success',
        title: 'TEST-001 · Valid Entry (Green + High Beep)',
        desc: 'Audio & Green Banner working. Ready for gate scanning.',
      });
    } else if (type === 'duplicate') {
      playDuplicateBeep();
      setSimState({
        type: 'duplicate',
        title: 'TEST-001 · Already Scanned (Amber + Double Beep)',
        desc: 'Duplicate scan blocking alert working.',
      });
    } else {
      playErrorBuzz();
      setSimState({
        type: 'error',
        title: 'FAKE-999 · Invalid / Unverified QR (Red + Low Buzz)',
        desc: 'Invalid ID & forged QR alert working.',
      });
    }
  };

  const handleToggleTestSession = async () => {
    setCreatingTestSession(true);
    try {
      if (hasTestSession) {
        await deleteShivirSession(shivir.id, 'TEST');
        showToast({ type: 'info', message: 'Removed TEST rehearsal session.' });
      } else {
        await saveShivirSession(shivir.id, {
          sessionId: 'TEST',
          sessionName: 'Gate Rehearsal & Test Session',
          eventDay: 'Day 1',
          startTime: '08:00',
          endTime: '08:30',
          order: 0,
          isActive: sessions.length === 0,
        });
        showToast({
          type: 'success',
          message: 'Created TEST session! Select "TEST" in Gate Scanner to rehearse live scans.',
        });
      }
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to update TEST session.' });
    } finally {
      setCreatingTestSession(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* 1. Self-Test & Gate Rehearsal */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Shivir System Self-Test &amp; Gate Rehearsal
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Verify roster, offline cache, 3-state scanner alerts, or create a temporary <code className="rounded bg-slate-100 px-1">TEST</code> session for gate volunteers.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={runReadinessCheck}>
              <Play className="h-3.5 w-3.5" />
              Run Readiness Check
            </Button>
            {canManage && (
              <Button
                size="sm"
                variant={hasTestSession ? 'danger' : 'secondary'}
                onClick={handleToggleTestSession}
                disabled={creatingTestSession}
              >
                {hasTestSession ? (
                  <>
                    <Trash2 className="h-3.5 w-3.5" /> Delete TEST Session
                  </>
                ) : (
                  <>
                    <QrCode className="h-3.5 w-3.5 text-orange-600" /> Create TEST Session
                  </>
                )}
              </Button>
            )}
          </div>
        </div>

        {/* Readiness Results */}
        {testResults && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {testResults.map((r) => (
              <div
                key={r.label}
                className={cn(
                  'flex items-start gap-2.5 rounded-lg border p-3 text-xs',
                  r.ok ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'
                )}
              >
                {r.ok ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                )}
                <div>
                  <p className="font-semibold text-slate-900">{r.label}</p>
                  <p className="text-slate-600">{r.detail}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 3-State Sound & Visual Tester */}
        <div className="border-t border-slate-100 pt-3 space-y-2.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Volume2 className="h-3.5 w-3.5 text-slate-500" />
            Test 3-State Gate Scanner Audio &amp; Visual Alerts:
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => simulateFeedback('success')}>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> Test Green (Valid)
            </Button>
            <Button size="sm" variant="secondary" onClick={() => simulateFeedback('duplicate')}>
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" /> Test Amber (Duplicate)
            </Button>
            <Button size="sm" variant="secondary" onClick={() => simulateFeedback('error')}>
              <XCircle className="h-3.5 w-3.5 text-rose-600" /> Test Red (Invalid)
            </Button>
          </div>

          {simState && (
            <div
              className={cn(
                'rounded-lg border p-3 text-xs',
                simState.type === 'success' && 'border-emerald-400 bg-emerald-50 text-emerald-900',
                simState.type === 'duplicate' && 'border-amber-400 bg-amber-50 text-amber-900',
                simState.type === 'error' && 'border-rose-400 bg-rose-50 text-rose-900'
              )}
            >
              <p className="font-bold">{simState.title}</p>
              <p className="mt-0.5 opacity-90">{simState.desc}</p>
            </div>
          )}
        </div>
      </Card>

      {/* 2. Step-by-Step Beginner Guide */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <BookOpen className="h-4 w-4 text-orange-600" />
            Step-by-Step Shivir User Guide
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Anyone new to the system can follow these 7 steps from setup to final report.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {GUIDE_STEPS.map((g) => {
            const Icon = g.icon;
            return (
              <div key={g.step} className="flex gap-3 rounded-lg border border-slate-100 bg-slate-50/50 p-3.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-100 text-xs font-bold text-orange-700">
                  {g.step}
                </div>
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                    <Icon className="h-3.5 w-3.5 text-orange-600 shrink-0" />
                    {g.title}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{g.desc}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-100 bg-sky-50/60 p-3 text-xs text-sky-900">
          <WifiOff className="h-4 w-4 shrink-0 text-sky-600" />
          <span>
            <strong>Offline Tip:</strong> Open the Shivir page once on each gate phone/tablet while connected to Wi-Fi so the roster caches locally. If Wi-Fi drops during entry, keep scanning — everything syncs automatically when internet returns.
          </span>
        </div>
      </Card>
    </div>
  );
}
