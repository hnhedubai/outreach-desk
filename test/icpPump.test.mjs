// Step 2 locks: QStash signature verify, budgeted slice planning, publish, and the worker tick.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {verifyQStashSignature, planSlice, publishTick, runWorkerTick} from '../icpPump.mjs';

const sign = (key, raw) => 't=123,v1=sha256=' + createHmac('sha256', key).update(raw, 'utf8').digest('hex');

test('verifyQStashSignature accepts a valid key and rejects bad ones', () => {
  const raw = JSON.stringify({runId:'r1'});
  assert.equal(verifyQStashSignature(raw, sign('k1', raw), ['k0','k1']), true);
  assert.equal(verifyQStashSignature(raw, sign('nope', raw), ['k1']), false);
  assert.equal(verifyQStashSignature(raw, 'garbage', ['k1']), false);
  assert.equal(verifyQStashSignature(raw, sign('k1', raw), []), false);
});

test('planSlice bounds by batchSize and remaining budget', () => {
  const pending = Array.from({length: 30}, (_, i) => i);
  assert.equal(planSlice(pending, {budgetRemaining: 50, batchSize: 10}).toProcess.length, 10);
  assert.equal(planSlice(pending, {budgetRemaining: 3, batchSize: 10}).toProcess.length, 3); // budget wins
  const small = planSlice([1,2], {budgetRemaining: 50, batchSize: 10});
  assert.equal(small.done, true);
  assert.equal(planSlice([], {budgetRemaining: 0}).done, true);
});

test('publishTick posts an immediate message to the worker endpoint', async () => {
  let seen;
  const fetchFn = async (url, opts) => { seen = {url, opts}; return {ok:true, json: async () => ({messageId:'m1'})}; };
  const out = await publishTick('r7', 'https://app.example', {fetchFn, token:'tok', url:'https://q'});
  assert.equal(out.messageId, 'm1');
  assert.equal(seen.opts.headers.Authorization, 'Bearer tok');
  assert.ok(seen.url.startsWith('https://q/v2/publish/'));
  assert.ok(decodeURIComponent(seen.url.split('/publish/')[1]).endsWith('/api/icp/worker'));
});

test('runWorkerTick drains a slice, records cost, and self-reschedules while unfinished', async () => {
  const processed = [];
  let cost = 0, status = null, rescheduled = 0;
  const cfg = {batchSize: 2, maxCreditsPerDay: 50};
  const res = await runWorkerTick({
    loadRun: async () => ({id:'r1', status:'running', budgetRemaining: 10}),
    loadPending: async () => ['a','b','c','d','e'],
    processOne: async x => processed.push(x),
    recordCost: async n => { cost += n; },
    setStatus: async s => { status = s; },
    config: cfg,
    publish: async () => { rescheduled++; },
    baseUrl: 'https://app.example',
  });
  assert.deepEqual(processed, ['a','b']);
  assert.equal(cost, 2);
  assert.equal(status, 'running');
  assert.equal(rescheduled, 1);
  assert.equal(res.done, false);
});

test('runWorkerTick marks done and does not reschedule when queue empties', async () => {
  let rescheduled = 0, status = null;
  const res = await runWorkerTick({
    loadRun: async () => ({id:'r1', status:'running', budgetRemaining: 10}),
    loadPending: async () => ['a'],
    processOne: async () => {},
    recordCost: async () => {},
    setStatus: async s => { status = s; },
    config: {batchSize: 10, maxCreditsPerDay: 50},
    publish: async () => { rescheduled++; },
  });
  assert.equal(status, 'done');
  assert.equal(rescheduled, 0);
  assert.equal(res.done, true);
});

test('runWorkerTick isolates a failing candidate and keeps draining the rest', async () => {
  let rescheduled = 0, status = null;
  const processed = [];
  const res = await runWorkerTick({
    loadRun: async () => ({id:'r1', status:'running', budgetRemaining: 10}),
    loadPending: async () => ['a','b','c','d'],
    processOne: async x => { if (x === 'a') throw new Error('boom'); processed.push(x); },
    recordCost: async () => {},
    setStatus: async s => { status = s; },
    config: {batchSize: 3, maxCreditsPerDay: 50},
    publish: async () => { rescheduled++; },
  });
  assert.equal(res.failures, 1);
  assert.equal(res.processed, 2); // b,c succeeded; a failed but did not abort the batch
  assert.equal(status, 'running');
  assert.equal(rescheduled, 1); // progress was made → continue
});

test('runWorkerTick halts (no hot-loop) when a whole slice fails and nothing was processed', async () => {
  let rescheduled = 0, status = null;
  const res = await runWorkerTick({
    loadRun: async () => ({id:'r1', status:'running', budgetRemaining: 10}),
    loadPending: async () => ['a','b'],
    processOne: async () => { throw new Error('deterministic failure'); },
    recordCost: async () => {},
    setStatus: async s => { status = s; },
    config: {batchSize: 10, maxCreditsPerDay: 50},
    publish: async () => { rescheduled++; },
  });
  assert.equal(res.processed, 0);
  assert.equal(res.failures, 2);
  assert.equal(status, 'error');
  assert.equal(rescheduled, 0, 'must not reschedule when no progress — prevents an infinite retry loop');
});
