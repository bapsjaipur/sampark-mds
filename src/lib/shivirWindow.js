// src/lib/shivirWindow.js
// Attendance timing window & automatic/manual session selection helpers for Shivir.

function parseSessionDateTime(dateStr, timeStr) {
  if (!timeStr) return null;
  const [hh, mm] = String(timeStr).split(':').map(Number);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return null;

  const d = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(hh, mm, 0, 0);
  return d;
}

function formatShortTime(date) {
  if (!date) return '—';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatCountdown(ms) {
  const totalSecs = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m ${secs}s`;
  if (hours > 0) return `${hours}h ${mins}m ${secs}s`;
  return `${mins}m ${secs}s`;
}

/**
 * Computes the attendance window for a Shivir session.
 * - Opens `windowBeforeMins` (default 30) before `startTime`
 * - Closes `windowAfterMins` (default 0) + `session.delayMins` (default 0) after `endTime`
 */
export function getSessionWindowStatus(session, shivir, now = new Date()) {
  if (!session) {
    return { isOpen: false, state: 'none', label: 'No session', openAt: null, closeAt: null };
  }

  if (shivir?.skipAttendanceWindow) {
    return {
      isOpen: true,
      state: 'open',
      label: 'Window Skipped (Always Open)',
      openAt: null,
      closeAt: null,
    };
  }

  const beforeMins = Number(shivir?.windowBeforeMins ?? 30);
  const afterMins = Number(shivir?.windowAfterMins ?? 0);
  const delayMins = Number(session?.delayMins ?? 0);

  const startDt = parseSessionDateTime(session.date, session.startTime);
  const endDt = parseSessionDateTime(session.date, session.endTime || session.startTime);

  if (!startDt || !endDt) {
    return {
      isOpen: true,
      state: 'no_schedule',
      label: 'No fixed time (Open)',
      openAt: null,
      closeAt: null,
    };
  }

  const openAt = new Date(startDt.getTime() - beforeMins * 60 * 1000);
  const closeAt = new Date(endDt.getTime() + (afterMins + delayMins) * 60 * 1000);

  if (now < openAt) {
    const diffMs = openAt.getTime() - now.getTime();
    const countdown = formatCountdown(diffMs);
    return {
      isOpen: false,
      state: 'upcoming',
      label: `Opens at ${formatShortTime(openAt)} (${countdown} left)`,
      countdown,
      sessionStartAt: startDt,
      openAt,
      closeAt,
    };
  }

  if (now > closeAt) {
    return {
      isOpen: false,
      state: 'closed',
      label: `Closed at ${formatShortTime(closeAt)}`,
      sessionStartAt: startDt,
      openAt,
      closeAt,
    };
  }

  return {
    isOpen: true,
    state: 'open',
    label: `Open until ${formatShortTime(closeAt)}`,
    sessionStartAt: startDt,
    openAt,
    closeAt,
  };
}

/**
 * Resolves which session should be selected by default:
 * - In 'auto' mode (default): picks the session currently inside its open window,
 *   otherwise falls back to `isActive` or the first session.
 * - In 'manual' mode: picks the session with `isActive === true`, or first session.
 */
export function resolveActiveShivirSession(sessions, shivir, now = new Date()) {
  if (!Array.isArray(sessions) || sessions.length === 0) return null;

  const mode = shivir?.sessionMode || 'auto';
  if (mode === 'auto') {
    const openSession = sessions.find((s) => {
      const st = getSessionWindowStatus(s, { ...shivir, skipAttendanceWindow: false }, now);
      return st.state === 'open';
    });
    if (openSession) return openSession;
  }

  return sessions.find((s) => s.isActive) || sessions[0];
}
