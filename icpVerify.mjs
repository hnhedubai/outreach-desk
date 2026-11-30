// Reoon verification policy — pure, unit-tested. (Locked by Mubashir.)
//  • Settled (never re-verify): SAFE / DELIVERABLE (same meaning across Reoon variants), CATCH_ALL.
//  • Retry set: INVALID, INBOX_FULL, ROLE_ACCOUNT.
//  • Retry cadence: every other day (+2, +4, +6), max 2 verifications per email per day, 3 attempts total.
//  • Reoon is exempt from the daily contact budget (enforced in the store's contactCreditsToday).
export const SETTLED = new Set(['SAFE', 'DELIVERABLE', 'CATCH_ALL']);
export const RETRY = new Set(['INVALID', 'INBOX_FULL', 'ROLE_ACCOUNT']);
export const MAX_ATTEMPTS = 3;
export const MAX_PER_DAY = 2;
export const RETRY_INTERVAL_DAYS = 2;

const norm = (s) => String(s || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
export const todayISO = (d = new Date()) => d.toISOString().slice(0, 10);
export function addDays(iso, n) {
  const dt = new Date(iso + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

// Should we run Reoon for this email now? `row` is the stored verification state (or null).
export function shouldVerify(row, today = todayISO()) {
  if (!row) return true; // never verified
  const status = norm(row.status);
  if (SETTLED.has(status)) return false; // settled → stop forever
  if (!RETRY.has(status)) return false; // other/unknown → do not auto-retry (avoid surprise spend)
  if ((row.attempts || 0) >= MAX_ATTEMPTS) return false; // exhausted the 3 attempts
  if (row.day === today && (row.todayCount || 0) >= MAX_PER_DAY) return false; // daily cap
  if (row.nextDay && today < row.nextDay) return false; // not yet the next alternate day
  return true;
}

// Fold a fresh Reoon status into the stored state (what to persist after verifying today).
export function applyResult(prev, status, today = todayISO()) {
  const s = norm(status);
  const sameDay = prev && prev.day === today;
  const todayCount = sameDay ? (prev.todayCount || 0) + 1 : 1;
  const attempts = prev ? (prev.attempts || 0) : 0;
  if (SETTLED.has(s)) return { status: s, day: today, todayCount, attempts, nextDay: null };
  if (RETRY.has(s)) {
    const next = attempts + 1;
    return { status: s, day: today, todayCount, attempts: next, nextDay: next >= MAX_ATTEMPTS ? null : addDays(today, RETRY_INTERVAL_DAYS) };
  }
  return { status: s, day: today, todayCount, attempts, nextDay: null }; // other → not scheduled
}
