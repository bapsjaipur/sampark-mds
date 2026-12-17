// src/components/shivir/ShivirStageTimerTab.jsx
// Real-time Stage Timer & Speaker Pager (stagetimer.io-style) synced across all
// devices via 1 single Firestore document (`shivirs/{id}/stageTimer/live`).
// Zero Firestore reads while ticking — countdown runs locally from startedAtMs.

import { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Play, Pause, RotateCcw, Maximize2, X, MessageSquare,
  Zap, EyeOff, SkipForward, Clock, Send, Trash2,
} from 'lucide-react';
import { Card } from '../ui/Card';
import { Button } from '../ui/Button';
import { Badge } from '../ui/Badge';
import { Input, Select } from '../ui/Input';
import { updateShivirStageTimer } from '../../services/shivirService';
import { useToast } from '../../contexts/ToastContext';
import { cn } from '../../lib/cn';

const PRE_MESSAGES = [
  'Please wrap up in 2 mins 🙏',
  'Time is up — please conclude',
  'Pujya Sant has arrived at stage',
  'Skip to final conclusion',
  'Speak slightly closer to mic',
  'AV / Video ready — give cue',
];

const THEMES = {
  dark: { label: 'Pro Dark (#000)', bg: 'bg-black text-white', sub: 'text-slate-400', barBg: 'bg-slate-800' },
  light: { label: 'High-Contrast Light', bg: 'bg-white text-slate-900', sub: 'text-slate-500', barBg: 'bg-slate-200' },
  saffron: { label: 'BAPS Saffron Stage', bg: 'bg-gradient-to-br from-slate-950 via-slate-900 to-orange-950 text-white', sub: 'text-orange-200/80', barBg: 'bg-slate-800' },
};

function formatMMSS(totalSeconds) {
  const neg = totalSeconds < 0;
  const abs = Math.abs(Math.floor(totalSeconds));
  const hrs = Math.floor(abs / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const secs = abs % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const core = hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  return neg ? `-${core}` : core;
}

function calcCueDurationSec(item) {
  if (!item?.startTime || !item?.endTime) return 15 * 60;
  const [sh, sm] = String(item.startTime).split(':').map(Number);
  const [eh, em] = String(item.endTime).split(':').map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return 15 * 60;
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff > 0 ? diff * 60 : 15 * 60;
}

export default function ShivirStageTimerTab({ shivir, timerState, agenda, canManage }) {
  const { showToast } = useToast();
  const fsContainerRef = useRef(null);

  const [fullScreenOpen, setFullScreenOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [customMsg, setCustomMsg] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [customMins, setCustomMins] = useState(15);

  // Smooth local 250ms tick (0 Firestore reads!)
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  const state = timerState || {
    title: shivir?.title || 'Shivir Stage Timer',
    speaker: '',
    nextTitle: '',
    durationSec: 15 * 60,
    remainingOnPauseSec: 15 * 60,
    status: 'stopped', // stopped | running | paused
    startedAtMs: 0,
    warnSec: 180,
    theme: 'dark',
    blackout: false,
    message: '',
    messageFlash: false,
    agendaIdx: -1,
  };

  const remainingSec = useMemo(() => {
    if (state.status === 'running' && state.startedAtMs) {
      const elapsed = Math.floor((nowMs - state.startedAtMs) / 1000);
      return (state.remainingOnPauseSec ?? state.durationSec) - elapsed;
    }
    return state.remainingOnPauseSec ?? state.durationSec ?? 900;
  }, [state, nowMs]);

  const progressPct = useMemo(() => {
    const total = Math.max(1, state.durationSec || 900);
    const pct = (remainingSec / total) * 100;
    return Math.max(0, Math.min(100, pct));
  }, [remainingSec, state.durationSec]);

  const clockColorClass = useMemo(() => {
    if (remainingSec <= 0) return 'text-rose-500 animate-pulse';
    if (remainingSec <= (state.warnSec ?? 180)) return 'text-amber-400';
    return state.theme === 'light' ? 'text-slate-900' : 'text-white';
  }, [remainingSec, state.warnSec, state.theme]);

  const sortedAgenda = useMemo(() => {
    return (agenda || [])
      .slice()
      .sort((a, b) => {
        const d = String(a.eventDay || '').localeCompare(String(b.eventDay || ''));
        if (d !== 0) return d;
        return (Number(a.order) || 0) - (Number(b.order) || 0);
      });
  }, [agenda]);

  const pushUpdate = async (patch) => {
    try {
      await updateShivirStageTimer(shivir.id, patch);
    } catch (err) {
      showToast({ type: 'error', message: err?.message || 'Failed to update stage timer.' });
    }
  };

  const handleStartPause = () => {
    if (state.status === 'running') {
      pushUpdate({
        status: 'paused',
        remainingOnPauseSec: remainingSec,
        startedAtMs: 0,
      });
    } else {
      pushUpdate({
        status: 'running',
        startedAtMs: Date.now(),
        remainingOnPauseSec: remainingSec,
      });
    }
  };

  const handleReset = () => {
    pushUpdate({
      status: 'stopped',
      remainingOnPauseSec: state.durationSec || 900,
      startedAtMs: 0,
    });
  };

  const handleAdjustMinutes = (deltaMins) => {
    const delta = deltaMins * 60;
    const nextRem = remainingSec + delta;
    const nextDur = Math.max(60, (state.durationSec || 900) + delta);
    if (state.status === 'running') {
      pushUpdate({
        durationSec: nextDur,
        remainingOnPauseSec: nextRem,
        startedAtMs: Date.now(),
      });
    } else {
      pushUpdate({
        durationSec: nextDur,
        remainingOnPauseSec: nextRem,
      });
    }
  };

  const loadAgendaCue = (idx, autoStart = false) => {
    const item = sortedAgenda[idx];
    if (!item) return;
    const dur = calcCueDurationSec(item);
    const next = sortedAgenda[idx + 1];
    pushUpdate({
      title: item.title || 'Session',
      speaker: item.speaker || '',
      nextTitle: next ? `${next.title}${next.speaker ? ` (${next.speaker})` : ''}` : '',
      durationSec: dur,
      remainingOnPauseSec: dur,
      status: autoStart ? 'running' : 'stopped',
      startedAtMs: autoStart ? Date.now() : 0,
      agendaIdx: idx,
      blackout: false,
    });
  };

  const handleLoadCustom = (e) => {
    e.preventDefault();
    const dur = Math.max(1, Number(customMins) || 15) * 60;
    pushUpdate({
      title: customTitle.trim() || 'Stage Timer',
      speaker: '',
      nextTitle: '',
      durationSec: dur,
      remainingOnPauseSec: dur,
      status: 'stopped',
      startedAtMs: 0,
      agendaIdx: -1,
    });
  };

  const sendMessage = (text, flash = true) => {
    if (!text.trim()) return;
    pushUpdate({
      message: text.trim(),
      messageFlash: flash,
      messageAtMs: Date.now(),
    });
  };

  const openFullScreen = () => {
    setFullScreenOpen(true);
    setTimeout(() => {
      fsContainerRef.current?.requestFullscreen?.().catch(() => {});
    }, 50);
  };

  const closeFullScreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
    setFullScreenOpen(false);
  };

  const themeCfg = THEMES[state.theme] || THEMES.dark;
  const realClock = new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const renderStageFace = (isFull = false) => {
    if (state.blackout) {
      return (
        <div className="flex h-full w-full items-center justify-center bg-black text-slate-800">
          <span className="text-xs uppercase tracking-widest">Blackout Active</span>
        </div>
      );
    }
    return (
      <div className={cn('relative flex h-full w-full flex-col justify-between p-5 sm:p-8', themeCfg.bg)}>
        {/* Top Bar: Title + Real Clock */}
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className={cn('truncate font-bold uppercase tracking-wider', isFull ? 'text-lg sm:text-2xl' : 'text-xs')}>
              {state.title || 'Shivir Stage Timer'}
            </p>
            {state.speaker && (
              <p className={cn('truncate font-medium', themeCfg.sub, isFull ? 'text-sm sm:text-lg' : 'text-[11px]')}>
                Speaker: {state.speaker}
              </p>
            )}
          </div>
          <div className={cn('font-mono font-semibold', themeCfg.sub, isFull ? 'text-base sm:text-xl' : 'text-xs')}>
            {realClock}
          </div>
        </div>

        {/* Center: Giant Countdown + Flash Message */}
        <div className="my-auto flex flex-col items-center justify-center text-center">
          <div
            className={cn(
              'font-mono font-extrabold leading-none tracking-tight select-none',
              clockColorClass,
              isFull ? 'text-[18vw] sm:text-[14vw]' : 'text-5xl sm:text-6xl'
            )}
          >
            {formatMMSS(remainingSec)}
          </div>
          {remainingSec <= 0 && (
            <span className={cn('mt-2 rounded-full bg-rose-600 px-3 py-0.5 font-bold uppercase tracking-wider text-white', isFull ? 'text-sm' : 'text-[10px]')}>
              Time Up (Overrun)
            </span>
          )}

          {state.message && (
            <div
              className={cn(
                'mt-4 max-w-3xl rounded-xl border-2 px-5 py-3 font-bold shadow-lg',
                state.messageFlash
                  ? 'border-amber-400 bg-amber-500 text-slate-950 animate-pulse'
                  : 'border-orange-500 bg-orange-600 text-white',
                isFull ? 'text-xl sm:text-3xl' : 'text-xs sm:text-sm'
              )}
            >
              {state.message}
            </div>
          )}
        </div>

        {/* Bottom: Progress Bar + Next Up */}
        <div className="space-y-2">
          <div className={cn('w-full overflow-hidden rounded-full', themeCfg.barBg, isFull ? 'h-3' : 'h-1.5')}>
            <div
              className={cn(
                'h-full transition-all duration-300',
                remainingSec <= 0 ? 'bg-rose-500' : remainingSec <= (state.warnSec ?? 180) ? 'bg-amber-400' : 'bg-emerald-500'
              )}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className={cn('flex items-center justify-between', themeCfg.sub, isFull ? 'text-sm sm:text-base' : 'text-[11px]')}>
            <span>{state.status === 'running' ? '● LIVE' : state.status === 'paused' ? '❚❚ PAUSED' : '■ STOPPED'}</span>
            {state.nextTitle && <span className="truncate max-w-[70%]">Next Up: {state.nextTitle}</span>}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Preview & Full-Screen Launch */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Live Stage Timer &amp; Speaker Display</h3>
            <p className="text-xs text-slate-500">
              Synced in real time across all connected stage, podium, and cabin screens.
            </p>
          </div>
          <Button size="sm" variant="accent" onClick={openFullScreen}>
            <Maximize2 className="h-3.5 w-3.5" />
            Open Full-Screen Stage Display
          </Button>
        </div>

        <div className="h-52 sm:h-64 w-full">{renderStageFace(false)}</div>
      </Card>

      {canManage && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Left: Timer Playback, Theme & Custom Timer */}
          <Card className="p-4 space-y-4">
            <h4 className="text-sm font-semibold text-slate-900">Controller</h4>

            <div className="flex flex-wrap gap-2">
              <Button variant={state.status === 'running' ? 'secondary' : 'accent'} onClick={handleStartPause}>
                {state.status === 'running' ? (
                  <>
                    <Pause className="h-4 w-4" /> Pause
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" /> Start
                  </>
                )}
              </Button>
              <Button variant="secondary" onClick={handleReset}>
                <RotateCcw className="h-4 w-4" /> Reset
              </Button>
              <Button variant="secondary" onClick={() => handleAdjustMinutes(-1)}>-1m</Button>
              <Button variant="secondary" onClick={() => handleAdjustMinutes(1)}>+1m</Button>
              <Button variant="secondary" onClick={() => handleAdjustMinutes(5)}>+5m</Button>
              {sortedAgenda.length > 0 && (
                <Button
                  variant="secondary"
                  onClick={() => loadAgendaCue((state.agendaIdx + 1) % sortedAgenda.length, false)}
                >
                  <SkipForward className="h-4 w-4" /> Next Cue
                </Button>
              )}
              <Button
                variant={state.blackout ? 'dangerSolid' : 'secondary'}
                onClick={() => pushUpdate({ blackout: !state.blackout })}
              >
                <EyeOff className="h-4 w-4" /> {state.blackout ? 'Unblackout' : 'Blackout'}
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Clock UI Theme</label>
                <Select value={state.theme || 'dark'} onChange={(e) => pushUpdate({ theme: e.target.value })} className="text-xs">
                  {Object.entries(THEMES).map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Amber Warning At</label>
                <Select value={state.warnSec ?? 180} onChange={(e) => pushUpdate({ warnSec: Number(e.target.value) })} className="text-xs">
                  <option value={60}>Last 1 min</option>
                  <option value={120}>Last 2 mins</option>
                  <option value={180}>Last 3 mins</option>
                  <option value={300}>Last 5 mins</option>
                  <option value={600}>Last 10 mins</option>
                </Select>
              </div>
            </div>

            <form onSubmit={handleLoadCustom} className="border-t border-slate-100 pt-3 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">Quick Custom Timer</label>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Segment title…"
                  className="flex-1 min-w-[140px] text-xs"
                />
                <Input
                  type="number"
                  min="1"
                  max="300"
                  value={customMins}
                  onChange={(e) => setCustomMins(e.target.value)}
                  className="w-20 text-xs"
                  title="Minutes"
                />
                <Button type="submit" size="sm" variant="primary">Set</Button>
              </div>
            </form>
          </Card>

          {/* Right: Instant Pre-Message Templates & Custom Pager */}
          <Card className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <MessageSquare className="h-4 w-4 text-orange-600" />
                Instant Speaker Flash Messages
              </h4>
              {state.message && (
                <Button size="sm" variant="ghost" onClick={() => pushUpdate({ message: '', messageFlash: false })}>
                  <Trash2 className="h-3.5 w-3.5 text-rose-500" /> Clear
                </Button>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Tap any preset below to flash immediately on the speaker’s stage screen — no typing needed.
            </p>

            <div className="flex flex-wrap gap-1.5">
              {PRE_MESSAGES.map((msg) => (
                <button
                  key={msg}
                  type="button"
                  onClick={() => sendMessage(msg, true)}
                  className="inline-flex items-center gap-1 rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-medium text-orange-800 hover:bg-orange-100 transition-colors"
                >
                  <Zap className="h-3 w-3 text-orange-600" />
                  {msg}
                </button>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(customMsg, true);
                setCustomMsg('');
              }}
              className="flex gap-2 border-t border-slate-100 pt-3"
            >
              <Input
                value={customMsg}
                onChange={(e) => setCustomMsg(e.target.value)}
                placeholder="Or type a custom message to flash…"
                className="text-xs"
              />
              <Button type="submit" size="sm" variant="accent">
                <Send className="h-3.5 w-3.5" /> Flash
              </Button>
            </form>
          </Card>
        </div>
      )}

      {/* Load Directly from Agenda & Cue Sheet */}
      {canManage && sortedAgenda.length > 0 && (
        <Card className="p-4 space-y-2.5">
          <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Clock className="h-4 w-4 text-orange-600" />
            Load Directly from Agenda &amp; Cue Sheet
          </h4>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sortedAgenda.map((item, idx) => {
              const durMin = Math.round(calcCueDurationSec(item) / 60);
              const isCurrent = state.agendaIdx === idx;
              return (
                <div
                  key={item.id}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs',
                    isCurrent ? 'border-orange-400 bg-orange-50/50' : 'border-slate-100'
                  )}
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900">{item.title}</p>
                    <p className="text-[11px] text-slate-500">
                      {item.startTime}–{item.endTime} ({durMin}m){item.speaker ? ` · ${item.speaker}` : ''}
                    </p>
                  </div>
                  <Button size="sm" variant={isCurrent ? 'accent' : 'secondary'} onClick={() => loadAgendaCue(idx, true)}>
                    <Play className="h-3 w-3" /> Go
                  </Button>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* Full-Screen Stage Display Portal */}
      {fullScreenOpen &&
        createPortal(
          <div ref={fsContainerRef} className="fixed inset-0 z-50 flex flex-col bg-black">
            <button
              type="button"
              onClick={closeFullScreen}
              className="absolute right-4 top-4 z-10 inline-flex items-center gap-1 rounded-lg bg-slate-900/70 px-3 py-1.5 text-xs font-semibold text-white opacity-40 hover:opacity-100 transition-opacity"
            >
              <X className="h-4 w-4" /> Exit Stage View
            </button>
            {renderStageFace(true)}
          </div>,
          document.body
        )}
    </div>
  );
}
