// Review round 5 locks: candidate discovery — query build, parse/dedup, budget-guarded seeding.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildDiscoveryQuery, parseCandidates, discover} from '../icpDiscover.mjs';
import {createGovernor} from '../icpTools.mjs';

test('buildDiscoveryQuery composes the brief and truncates', () => {
  const q = buildDiscoveryQuery({ offer: 'green ammonia offtake', ideal: 'developers', region: 'AU-SA', signals: [{ text: 'FID' }, {}] });
  assert.match(q, /green ammonia offtake/);
  assert.match(q, /AU-SA/);
  assert.match(q, /FID/);
  assert.equal(buildDiscoveryQuery({}), 'ICP target companies');
});

test('parseCandidates extracts domains, dedups, and survives bad rows', () => {
  const rows = [
    { url: 'https://www.acme.com/x', title: 'Acme Energy' },
    { url: 'https://acme.com/y', title: 'Acme dup' }, // same domain → deduped
    { url: 'not-a-url', title: 'Beta Co' },
    { url: 'https://gamma.com' }, // no title → name from domain
    {}, // skipped
  ];
  const out = parseCandidates({ results: rows });
  assert.deepEqual(out.map(c => c.domain), ['acme.com', '', 'gamma.com']);
  assert.equal(out[0].name, 'Acme Energy');
  assert.equal(out[2].name, 'gamma.com'); // falls back to domain for name
});

test('discover seeds budgeted candidates via the tool registry', async () => {
  const invoke = async () => ({ results: [{ url: 'https://a.com', title: 'A' }, { url: 'https://b.com', title: 'B' }] });
  const ins = [];
  const res = await discover({
    runId: 'r1', workspace: 'w1', project: 'p1', targeting: { region: 'AU' },
    config: { batchSize: 10 }, invoke, governor: createGovernor(), spentToday: 0,
    insertCandidate: (c) => { ins.push(c); return true; }, recordCost: () => {},
  });
  assert.equal(res.seeded, 2);
  assert.equal(res.spent, 2); // Exa cost
  assert.equal(ins.length, 2);
  assert.ok(ins[0].dedupKey && ins[0].runId === 'r1' && ins[0].region === 'AU');
});

test('discover spends nothing and seeds nothing when the budget is exhausted', async () => {
  let called = false;
  const res = await discover({
    runId: 'r1', targeting: {}, config: { batchSize: 10 },
    invoke: async () => { called = true; return {}; }, governor: createGovernor(), spentToday: 49,
    insertCandidate: () => true,
  });
  assert.equal(res.error, 'budget');
  assert.equal(res.seeded, 0);
  assert.equal(called, false); // never invoked the provider
});
