// In-process mutex — serializes an async critical section (the budget race guard).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createMutex} from '../icpLock.mjs';

test('createMutex serializes concurrent runs (no overlap) and preserves order', async () => {
  const m = createMutex();
  const events = [];
  const task = (n, ms) => m.run(async () => { events.push('start' + n); await new Promise((r) => setTimeout(r, ms)); events.push('end' + n); return n; });
  const [a, b] = await Promise.all([task(1, 20), task(2, 1)]);
  assert.deepEqual(events, ['start1', 'end1', 'start2', 'end2']);
  assert.equal(a, 1); assert.equal(b, 2);
});

test('createMutex keeps the chain healthy after a rejection and still runs later tasks', async () => {
  const m = createMutex();
  let ranSecond = false;
  await assert.rejects(() => m.run(async () => { throw new Error('boom'); }), /boom/);
  const r = await m.run(async () => { ranSecond = true; return 'ok'; });
  assert.equal(ranSecond, true);
  assert.equal(r, 'ok');
});
