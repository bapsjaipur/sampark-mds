// src/components/volunteers/VolunteerEmailPreferences.jsx
// Sub-tab inside Admin → Volunteers for bulk-managing:
//   1. Volunteer account access (Active / Disabled) + 30+ day inactivity filter
//   2. Automated daily/periodic email toggles per volunteer (Birthday, Daily, Post-Sabha, Digest)
import { useMemo, useState } from 'react';
import { doc, updateDoc, writeBatch } from 'firebase/firestore';
import {
  Mail, Search, Cake, BarChart3, CalendarCheck, ClipboardList,
  PauseCircle, PlayCircle, Loader2, ShieldOff, ShieldCheck, Clock,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { cn } from '../../lib/cn';

const DAY_MS = 86400000;

const EMAIL_TYPES = [
  { key: 'birthday', label: 'Birthday', short: 'Birthday', hint: '6:00 AM daily birthday & anniversary summary', icon: Cake },
  { key: 'daily', label: 'Daily Report', short: 'Daily', hint: '10:00 PM daily calling summary', icon: BarChart3 },
  { key: 'postSabha', label: 'Post-Sabha', short: 'Post-Sabha', hint: 'Attendance & SK follow-up after a sabha', icon: CalendarCheck },
  { key: 'sabhaDigest', label: 'Sabha Digest', short: 'Digest', hint: 'Weekly sabha coverage digest', icon: ClipboardList },
];

function isDeliverableEmail(addr) {
  const s = String(addr || '').trim();
  return Boolean(s && s.includes('@') && !s.endsWith('.local'));
}

function roleIdsOf(v) {
  const many = Array.isArray(v?.roleRefs) ? v.roleRefs.filter(Boolean) : [];
  if (many.length) return [...new Set(many)];
  return v?.roleRef ? [v.roleRef] : [];
}

function toMillis(ts) {
  if (!ts) return 0;
  if (ts.toMillis) return ts.toMillis();
  if (ts.toDate) return ts.toDate().getTime();
  const t = new Date(ts).getTime();
  return Number.isFinite(t) ? t : 0;
}

function lastActiveInfo(v) {
  const ms = Math.max(toMillis(v?.lastSeenAt), toMillis(v?.lastLoginAt));
  if (!ms) return { ms: 0, days: null, label: 'Never' };
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60000);
  const days = Math.floor(diff / DAY_MS);
  if (mins < 2) return { ms, days: 0, label: 'Just now' };
  if (mins < 60) return { ms, days: 0, label: `${mins}m ago` };
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return { ms, days: 0, label: `${hrs}h ago` };
  return { ms, days, label: `${days}d ago` };
}

function isPrefOn(v, key) {
  if (v?.reportEmailEnabled === false) return false;
  return v?.emailPrefs?.[key] !== false;
}

function TogglePill({ checked, disabled, busy, onClick, label, tone = 'emerald' }) {
  const onClass = tone === 'blue'
    ? 'border-blue-600 bg-blue-600 justify-end'
    : 'border-emerald-500 bg-emerald-500 justify-end';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled || busy}
      onClick={onClick}
      className={cn(
        'inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500/30',
        disabled && 'cursor-not-allowed opacity-40',
        checked ? onClass : 'border-slate-300 bg-slate-200 justify-start',
      )}
    >
      <span className="flex h-4.5 w-4.5 items-center justify-center rounded-full bg-white shadow-sm">
        {busy && <Loader2 className="h-2.5 w-2.5 animate-spin text-slate-400" />}
      </span>
    </button>
  );
}

export default function VolunteerEmailPreferences({
  volunteers = [],
  rolesById = {},
  currentVolunteerId = null,
  onNotice,
  onError,
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('hasEmail'); // 'hasEmail' | 'inactive' | 'never' | 'disabled' | 'birthdayOn' | 'paused' | 'all'
  const [inactiveDays, setInactiveDays] = useState(30);
  const [busyKey, setBusyKey] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [armDisableBulk, setArmDisableBulk] = useState(false);

  const enriched = useMemo(
    () => volunteers.map((v) => ({ ...v, _last: lastActiveInfo(v) })),
    [volunteers],
  );

  const stats = useMemo(() => {
    let active = 0;
    let disabled = 0;
    let withEmail = 0;
    let birthdayOn = 0;
    let paused = 0;
    let inactive = 0;
    let never = 0;

    enriched.forEach((v) => {
      const isAct = v.isActive !== false;
      if (isAct) active += 1;
      else disabled += 1;

      if (isAct && (v._last.days === null || v._last.days >= inactiveDays)) inactive += 1;
      if (isAct && v._last.days === null) never += 1;

      if (isAct && isDeliverableEmail(v.reportEmail)) {
        withEmail += 1;
        if (v.reportEmailEnabled === false) paused += 1;
        if (isPrefOn(v, 'birthday')) birthdayOn += 1;
      }
    });
    return { total: enriched.length, active, disabled, withEmail, birthdayOn, paused, inactive, never };
  }, [enriched, inactiveDays]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter((v) => {
      const isAct = v.isActive !== false;
      const hasEmail = isDeliverableEmail(v.reportEmail);

      if (filter === 'hasEmail' && (!isAct || !hasEmail)) return false;
      if (filter === 'birthdayOn' && (!isAct || !hasEmail || !isPrefOn(v, 'birthday'))) return false;
      if (filter === 'paused' && (!isAct || !hasEmail || v.reportEmailEnabled !== false)) return false;
      if (filter === 'inactive' && (!isAct || (v._last.days !== null && v._last.days < inactiveDays))) return false;
      if (filter === 'never' && (!isAct || v._last.days !== null)) return false;
      if (filter === 'disabled' && isAct) return false;

      if (!q) return true;
      const roleNames = roleIdsOf(v).map((id) => rolesById[id]?.name || '').join(' ');
      const territory = [...(v.assignedAreas || []), ...(v.assignedMandals || [])].join(' ');
      return (
        (v.name || '').toLowerCase().includes(q)
        || (v.mobile || '').toLowerCase().includes(q)
        || (v.reportEmail || '').toLowerCase().includes(q)
        || roleNames.toLowerCase().includes(q)
        || territory.toLowerCase().includes(q)
      );
    });
  }, [enriched, filter, inactiveDays, search, rolesById]);

  const filteredMailable = useMemo(
    () => filtered.filter((v) => v.isActive !== false && isDeliverableEmail(v.reportEmail)),
    [filtered],
  );

  const filteredDisableable = useMemo(
    () => filtered.filter((v) => v.isActive !== false && v.id !== currentVolunteerId),
    [filtered, currentVolunteerId],
  );

  const filteredEnableable = useMemo(
    () => filtered.filter((v) => v.isActive === false),
    [filtered],
  );

  async function toggleActive(v) {
    if (v.id === currentVolunteerId) return;
    const next = v.isActive === false;
    const key = `${v.id}:active`;
    setBusyKey(key);
    onError?.(null);
    try {
      await updateDoc(doc(db, 'volunteers', v.id), { isActive: next });
    } catch (err) {
      onError?.(err?.message || 'Could not update volunteer access.');
    } finally {
      setBusyKey(null);
    }
  }

  async function toggleMaster(v) {
    const next = v.reportEmailEnabled === false;
    const key = `${v.id}:master`;
    setBusyKey(key);
    onError?.(null);
    try {
      await updateDoc(doc(db, 'volunteers', v.id), { reportEmailEnabled: next });
    } catch (err) {
      onError?.(err?.message || 'Could not update email status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function toggleType(v, typeKey) {
    const currentlyOn = v.emailPrefs?.[typeKey] !== false;
    const next = !currentlyOn;
    const key = `${v.id}:${typeKey}`;
    setBusyKey(key);
    onError?.(null);
    try {
      await updateDoc(doc(db, 'volunteers', v.id), { [`emailPrefs.${typeKey}`]: next });
    } catch (err) {
      onError?.(err?.message || 'Could not update email preference.');
    } finally {
      setBusyKey(null);
    }
  }

  async function bulkUpdate(targets, patch, label) {
    if (!targets.length) return;
    setBulkBusy(true);
    setArmDisableBulk(false);
    onError?.(null);
    try {
      for (let i = 0; i < targets.length; i += 400) {
        const batch = writeBatch(db);
        targets.slice(i, i + 400).forEach((v) => {
          batch.update(doc(db, 'volunteers', v.id), patch);
        });
        await batch.commit();
      }
      onNotice?.(`${label} (${targets.length} volunteer${targets.length === 1 ? '' : 's'}).`);
    } catch (err) {
      onError?.(err?.message || 'Bulk update failed.');
    } finally {
      setBulkBusy(false);
    }
  }

  const FILTERS = [
    { key: 'hasEmail', label: `With Email (${stats.withEmail})` },
    { key: 'birthdayOn', label: `Birthday ON (${stats.birthdayOn})` },
    { key: 'inactive', label: `Inactive ${inactiveDays}+ days (${stats.inactive})` },
    { key: 'never', label: `Never In (${stats.never})` },
    { key: 'disabled', label: `Disabled (${stats.disabled})` },
    { key: 'paused', label: `Emails Paused (${stats.paused})` },
    { key: 'all', label: `All (${stats.total})` },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Mail className="h-4 w-4 text-orange-500" />
              Access &amp; Automated Email Controls
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Disable inactive accounts (e.g. not logged in for 30+ days) to stay within free-tier usage, or turn off daily birthday/report emails per volunteer.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkBusy || !filteredMailable.length}
              onClick={() => bulkUpdate(filteredMailable, { 'emailPrefs.birthday': false }, 'Paused daily birthday emails')}
              title="Turn OFF daily Birthday & Anniversary emails for shown active volunteers with an email"
            >
              <PauseCircle className="h-3.5 w-3.5 text-amber-600" />
              Birthday OFF ({filteredMailable.length})
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={bulkBusy || !filteredMailable.length}
              onClick={() => bulkUpdate(filteredMailable, { 'emailPrefs.birthday': true }, 'Enabled daily birthday emails')}
              title="Turn ON daily Birthday & Anniversary emails for shown active volunteers with an email"
            >
              <PlayCircle className="h-3.5 w-3.5 text-emerald-600" />
              Birthday ON ({filteredMailable.length})
            </Button>

            {filteredDisableable.length > 0 && (filter === 'inactive' || filter === 'never') && (
              armDisableBulk ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="dangerSolid"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => bulkUpdate(filteredDisableable, { isActive: false }, 'Disabled inactive volunteers')}
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Confirm Disable {filteredDisableable.length}?
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setArmDisableBulk(false)}>Cancel</Button>
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={bulkBusy}
                  onClick={() => setArmDisableBulk(true)}
                  className="border-rose-200 text-rose-700 hover:bg-rose-50"
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  Disable Shown ({filteredDisableable.length})
                </Button>
              )
            )}

            {filteredEnableable.length > 0 && filter === 'disabled' && (
              <Button
                variant="secondary"
                size="sm"
                disabled={bulkBusy}
                onClick={() => bulkUpdate(filteredEnableable, { isActive: true }, 'Re-enabled volunteers')}
                className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Re-enable Shown ({filteredEnableable.length})
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => { setFilter(f.key); setArmDisableBulk(false); }}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  filter === f.key
                    ? 'border-orange-500 bg-orange-50 text-orange-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50',
                )}
              >
                {f.label}
              </button>
            ))}

            <label className="ml-1 inline-flex items-center gap-1 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>Window:</span>
              <select
                value={inactiveDays}
                onChange={(e) => setInactiveDays(Number(e.target.value))}
                className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-700 focus:outline-none focus:ring-1 focus:ring-orange-500"
              >
                <option value={15}>15+ days</option>
                <option value={30}>30+ days</option>
                <option value={60}>60+ days</option>
                <option value={90}>90+ days</option>
              </select>
            </label>
          </div>

          <div className="relative w-full lg:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, mobile, email, role…"
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-400">
          No volunteers match this filter.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Volunteer</th>
                  <th className="px-3 py-2.5">Last Login</th>
                  <th className="px-3 py-2.5 text-center">Access</th>
                  <th className="px-3 py-2.5">Report Email</th>
                  <th className="px-3 py-2.5 text-center">All Emails</th>
                  {EMAIL_TYPES.map((t) => (
                    <th key={t.key} className="px-3 py-2.5 text-center" title={t.hint}>
                      {t.short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((v) => {
                  const isAct = v.isActive !== false;
                  const isSelf = v.id === currentVolunteerId;
                  const hasEmail = isDeliverableEmail(v.reportEmail);
                  const masterOn = v.reportEmailEnabled !== false;
                  const roleNames = roleIdsOf(v).map((id) => rolesById[id]?.name).filter(Boolean).join(', ');
                  const territory = [...(v.assignedMandals || []), ...(v.assignedAreas || [])].slice(0, 2).join(' · ');
                  const stale = v._last.days === null || v._last.days >= inactiveDays;

                  return (
                    <tr key={v.id} className={cn('hover:bg-slate-50/60', !isAct && 'bg-slate-50/70 opacity-70')}>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <Avatar src={v.profilePhotoURL} name={v.name} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 truncate font-medium text-slate-900">
                              <span className="truncate">{v.name || 'Volunteer'}</span>
                              {isSelf && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">You</span>}
                            </div>
                            <div className="truncate text-xs text-slate-400">
                              {roleNames || 'No role'}{territory ? ` · ${territory}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-xs">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium',
                            v._last.days === null
                              ? 'bg-rose-50 text-rose-700'
                              : stale
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-emerald-50 text-emerald-700',
                          )}
                        >
                          {v._last.label}
                        </span>
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <TogglePill
                            checked={isAct}
                            disabled={isSelf}
                            busy={busyKey === `${v.id}:active`}
                            onClick={() => toggleActive(v)}
                            label={`Toggle access for ${v.name}`}
                            tone="blue"
                          />
                          <span className={cn('text-[10px]', isAct ? 'text-blue-600' : 'text-rose-600')}>
                            {isAct ? 'Active' : 'Disabled'}
                          </span>
                        </div>
                      </td>

                      <td className="px-3 py-2.5 text-xs">
                        {hasEmail ? (
                          <span className="font-mono text-slate-700">{v.reportEmail}</span>
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">No email</span>
                        )}
                      </td>

                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex flex-col items-center gap-0.5">
                          <TogglePill
                            checked={isAct && hasEmail && masterOn}
                            disabled={!isAct || !hasEmail}
                            busy={busyKey === `${v.id}:master`}
                            onClick={() => toggleMaster(v)}
                            label={`Toggle all emails for ${v.name}`}
                          />
                          <span className="text-[10px] text-slate-400">
                            {!isAct || !hasEmail ? '—' : masterOn ? 'Sending' : 'Paused'}
                          </span>
                        </div>
                      </td>

                      {EMAIL_TYPES.map((t) => {
                        const on = isAct && hasEmail && masterOn && v.emailPrefs?.[t.key] !== false;
                        return (
                          <td key={t.key} className="px-3 py-2.5 text-center">
                            <TogglePill
                              checked={on}
                              disabled={!isAct || !hasEmail || !masterOn}
                              busy={busyKey === `${v.id}:${t.key}`}
                              onClick={() => toggleType(v, t.key)}
                              label={`Toggle ${t.label} email for ${v.name}`}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
