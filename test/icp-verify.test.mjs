// Reoon verification policy — pure scheduler locks.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shouldVerify, applyResult, addDays, MAX_ATTEMPTS} from '../icpVerify.mjs';

test('shouldVerify: never-verified runs; settled statuses never re-verify', () => {
  assert.equal(shouldVerify(null, '2026-01-01'), true);
  assert.equal(shouldVerify({ status: 'DELIVERABLE' }, '2026-01-01'), false);
  assert.equal(shouldVerify({ status: 'CATCH_ALL' }, '2026-01-01'), false);
  assert.equal(shouldVerify({ status: 'UNVERIFIED' }, '2026-01-01'), false); // other → no auto-retry
});

test('shouldVerify: retry statuses gate on attempts, next-day, and daily cap', () => {
  const base = { status: 'INVALID', attempts: 1, day: '2026-01-01', todayCount: 1 };
  assert.equal(shouldVerify({ ...base, nextDay: '2026-01-03' }, '2026-01-02'), false); // not yet alternate day
  assert.equal(shouldVerify({ ...base, nextDay: '2026-01-03' }, '2026-01-03'), true); // due
  assert.equal(shouldVerify({ ...base, attempts: MAX_ATTEMPTS, nextDay: '2026-01-03' }, '2026-01-03'), false); // exhausted
  assert.equal(shouldVerify({ status: 'INVALID', attempts: 1, day: '2026-01-03', todayCount: 2, nextDay: '2026-01-03' }, '2026-01-03'), false); // max 2/day
});

test('shouldVerify: ROLE_ACCOUNT retries (not settled)', () => {
  assert.equal(shouldVerify({ status: 'ROLE_ACCOUNT', attempts: 0, day: '2026-01-01', todayCount: 1, nextDay: null }, '2026-01-01'), true);
});

test('applyResult: settled stops; invalid schedules +2 days; caps at 3 attempts', () => {
  assert.deepEqual(applyResult(null, 'DELIVERABLE', '2026-01-01'), { status: 'DELIVERABLE', day: '2026-01-01', todayCount: 1, attempts: 0, nextDay: null });
  const a = applyResult(null, 'INVALID', '2026-01-01');
  assert.deepEqual(a, { status: 'INVALID', day: '2026-01-01', todayCount: 1, attempts: 1, nextDay: '2026-01-03' });
  const b = applyResult({ ...a }, 'INVALID', '2026-01-03');
  assert.deepEqual(b, { status: 'INVALID', day: '2026-01-03', todayCount: 1, attempts: 2, nextDay: '2026-01-05' });
  const c = applyResult({ ...b }, 'INVALID', '2026-01-05');
  assert.equal(c.attempts, 3);
  assert.equal(c.nextDay, null); // gave up after 3
});

test('applyResult: increments todayCount within the same day (max 2/day observed)', () => {
  const r = applyResult({ status: 'INVALID', day: '2026-01-01', todayCount: 1, attempts: 1, nextDay: '2026-01-03' }, 'INVALID', '2026-01-01');
  assert.equal(r.todayCount, 2);
});

test('addDays crosses month boundaries', () => {
  assert.equal(addDays('2026-01-31', 2), '2026-02-02');
});

test('safe (Reoon spelling) is SETTLED — never re-verified and not scheduled', () => {
  assert.equal(shouldVerify({ status: 'safe' }, '2026-01-05'), false);
  assert.equal(shouldVerify({ status: 'catch_all' }, '2026-01-05'), false);
  const r = applyResult(null, 'safe', '2026-01-05');
  assert.equal(r.nextDay, null);
});
