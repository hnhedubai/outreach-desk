// Step 3a locks: cost governor + tool-call orchestration (cap, budget, commit/refund).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {TOOL_SPECS, createGovernor, callTool} from '../icpTools.mjs';

test('governor clamps to the 10000/day ceiling and computes remaining/canReserve', () => {
  assert.equal(createGovernor({ maxCreditsPerDay: 20000 }).maxCreditsPerDay, 10000); // hard ceiling
  const g = createGovernor({ maxCreditsPerDay: 50 });
  assert.equal(g.remaining(40), 10);
  assert.equal(g.remaining(60), 0);
  assert.equal(g.canReserve(10, 40), true);
  assert.equal(g.canReserve(11, 40), false);
  assert.equal(g.canReserve(0, 0), false);
});

test('callTool rejects unknown tools and enforces per-source cap', async () => {
  const g = createGovernor();
  assert.equal((await callTool('Nope', {}, { governor: g, invoke: async () => ({}) })).error, 'unknown');
  const capped = await callTool('LimaData', {}, { governor: g, perSourceCaps: { LimaData: 2 }, sourceUses: { LimaData: 2 }, invoke: async () => ({}) });
  assert.equal(capped.error, 'cap');
});

test('callTool rejects when budget exhausted, else commits cost', async () => {
  const g = createGovernor();
  const broke = await callTool('Exa', {}, { governor: g, spentToday: 49, invoke: async () => ({ r: 1 }) });
  assert.equal(broke.error, 'budget'); // cost 2 > 1 remaining
  const ok = await callTool('Exa', {}, { governor: g, spentToday: 0, invoke: async () => ({ r: 1 }) });
  assert.equal(ok.ok, true);
  assert.equal(ok.credits, 2);
  assert.equal(ok.evidenceType, 'signal');
  assert.equal(ok.committed, true);
});

test('callTool refunds (no charge) when the invoke throws', async () => {
  const g = createGovernor();
  const res = await callTool('SAILIS', {}, { governor: g, spentToday: 0, invoke: async () => { throw new Error('registry down'); } });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'invoke');
  assert.equal(res.credits, 0);
  assert.equal(res.committed, false);
});

test('every declared tool has a cost and evidence type', () => {
  for (const [name, spec] of Object.entries(TOOL_SPECS)) {
    assert.ok(Number.isInteger(spec.cost) && spec.cost >= 1, name);
    assert.ok(spec.evidenceType, name);
  }
});
