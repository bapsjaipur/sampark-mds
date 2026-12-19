// src/pages/ShivirStageDisplayPage.jsx
// Standalone Full-Screen Stage Monitor / TV / Speaker Display route (`/shivir/display/:shivirId`).
// Renders ONLY the synced live clock/countdown & flash messages with zero sidebar/admin chrome.

import { useState, useEffect, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Maximize2 } from 'lucide-react';
import { subscribeShivirStageTimer } from '../services/shivirService';
import { cn } from '../lib/cn';

const THEMES = {
  dark: { bg: 'bg-black text-white', sub: 'text-slate-400', barBg: 'bg-slate-800' },
  light: { bg: 'bg-white text-slate-900', sub: 'text-slate-500', barBg: 'bg-slate-200' },
  saffron: { bg: 'bg-gradient-to-br from-slate-950 via-slate-900 to-orange-950 text-white', sub: 'text-orange-200/80', barBg: 'bg-slate-800' },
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

function formatClockByMode(nowMs, mode) {
  const d = new Date(nowMs);
  if (mode === 'clock-24-hm') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  if (mode === 'clock-24-hms') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  if (mode === 'clock-12-hm') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
  if (mode === 'clock-12-hms') return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
  return '';
}

export default function ShivirStageDisplayPage() {
  const { shivirId } = useParams();
  const [timerState, setTimerState] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!shivirId) return;
    return subscribeShivirStageTimer(shivirId, setTimerState);
  }, [shivirId]);

  const state = timerState || {
    title: 'Shivir Stage Display',
    speaker: '',
    nextTitle: '',
    durationSec: 900,
    remainingOnPauseSec: 900,
    status: 'stopped',
    startedAtMs: 0,
    warnSec: 180,
    theme: 'dark',
    displayMode: 'countdown',
    clockScale: 100,
    messageScale: 100,
    blackout: false,
    message: '',
    messageFlash: false,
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
    return Math.max(0, Math.min(100, (remainingSec / total) * 100));
  }, [remainingSec, state.durationSec]);

  const clockColorClass = useMemo(() => {
    if (remainingSec <= 0) return 'text-rose-500 animate-pulse';
    if (remainingSec <= (state.warnSec ?? 180)) return 'text-amber-400';
    return state.theme === 'light' ? 'text-slate-900' : 'text-white';
  }, [remainingSec, state.warnSec, state.theme]);

  const themeCfg = THEMES[state.theme] || THEMES.dark;
  const isClockMode = String(state.displayMode || 'countdown').startsWith('clock-');
  const realClock = new Date(nowMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const clockScale = Number(state.clockScale || 100) / 100;
  const msgScale = Number(state.messageScale || 100) / 100;

  if (state.blackout) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-black text-slate-900">
        <span className="text-xs uppercase tracking-widest">Blackout</span>
      </div>
    );
  }

  return (
    <div className={cn('relative flex min-h-screen w-full flex-col justify-between p-6 sm:p-10', themeCfg.bg)}>
      <button
        type="button"
        onClick={() => document.documentElement.requestFullscreen?.().catch(() => {})}
        className="fixed right-4 top-4 z-10 inline-flex items-center gap-1 rounded-lg bg-slate-900/60 px-3 py-1.5 text-xs font-semibold text-white opacity-20 hover:opacity-100 transition-opacity"
      >
        <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
      </button>

      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-bold uppercase tracking-wider sm:text-2xl">
            {state.title || 'Shivir Stage Display'}
          </p>
          {state.speaker && (
            <p className={cn('truncate text-sm font-medium sm:text-lg', themeCfg.sub)}>
              Speaker: {state.speaker}
            </p>
          )}
        </div>
        <div className={cn('font-mono text-base font-semibold sm:text-xl', themeCfg.sub)}>
          {realClock}
        </div>
      </div>

      <div className="my-auto flex flex-col items-center justify-center text-center">
        <div
          className={cn(
            'font-mono font-extrabold leading-none tracking-tight select-none',
            isClockMode ? (state.theme === 'light' ? 'text-slate-900' : 'text-white') : clockColorClass
          )}
          style={{
            fontSize: isClockMode
              ? `calc(clamp(3.5rem, 13vw, 13rem) * ${clockScale})`
              : `calc(clamp(4.5rem, 17vw, 17rem) * ${clockScale})`,
          }}
        >
          {isClockMode ? formatClockByMode(nowMs, state.displayMode) : formatMMSS(remainingSec)}
        </div>

        {!isClockMode && remainingSec <= 0 && (
          <span className="mt-3 rounded-full bg-rose-600 px-4 py-1 text-sm font-bold uppercase tracking-wider text-white">
            Time Up (Overrun)
          </span>
        )}

        {state.message && (
          <div
            className={cn(
              'mt-5 max-w-4xl rounded-xl border-2 px-6 py-3.5 font-bold shadow-lg',
              state.messageFlash
                ? 'border-amber-400 bg-amber-500 text-slate-950 animate-pulse'
                : 'border-orange-500 bg-orange-600 text-white'
            )}
            style={{ fontSize: `calc(clamp(1.25rem, 2.8vw, 2.5rem) * ${msgScale})` }}
          >
            {state.message}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className={cn('h-3 w-full overflow-hidden rounded-full', themeCfg.barBg)}>
          <div
            className={cn(
              'h-full transition-all duration-300',
              remainingSec <= 0 ? 'bg-rose-500' : remainingSec <= (state.warnSec ?? 180) ? 'bg-amber-400' : 'bg-emerald-500'
            )}
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className={cn('flex items-center justify-between text-sm sm:text-base', themeCfg.sub)}>
          <span>{state.status === 'running' ? '● LIVE' : state.status === 'paused' ? '❚❚ PAUSED' : '■ STOPPED'}</span>
          {state.nextTitle && <span className="truncate max-w-[70%]">Next Up: {state.nextTitle}</span>}
        </div>
      </div>
    </div>
  );
}
