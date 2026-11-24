// Step 4c locks: end-to-end candidate evaluation — routing, spend/refund, budget guard, ensemble, persistence.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routeSources, gradeFor, parseLiquid, evaluate} from '../icpEvaluate.mjs';
import {createGovernor} from '../icpTools.mjs';

test('routeSources adds the region registries on top of Exa', () => {
  assert.deepEqual(routeSources({ region: '' }), ['Exa']);
  const au = routeSources({ region: 'AU' });
  assert.ok(au.includes('Exa') && au.includes('ABR') && au.includes('ASIC'), au.join(','));
});

test('gradeFor marks registries Documented and search Corroborated', () => {
  assert.equal(gradeFor('ABR', { x: 1 }), 'Documented');
  assert.equal(gradeFor('Exa', { x: 1 }), 'Corroborated');
  assert.equal(gradeFor('Exa', null), 'Inferred');
});

test('parseLiquid reads a chat verdict, passes a structured one, abstains on empty', () => {
  assert.deepEqual(parseLiquid({ choices: [{ message: { content: 'This is a fit' } }] }), { verdict: 'fit' });
  assert.deepEqual(parseLiquid({ verdict: 'no' }), { verdict: 'no' });
  assert.equal(parseLiquid({ choices: [{ message: { content: '' } }] }), null);
});

test('evaluate spends through the governor, collects evidence, and defers a fitting candidate', async () => {
  const invoke = async (name) => (name === 'Liquid' ? { choices: [{ message: { content: 'verdict: fit' } }] } : { url: 'https://x/' + name, claim: 'c' });
  const ev = [], votes = []; let finding = null;
  const res = await evaluate({ id: 'c1', region: 'AU', abn: '51824753556', name: 'A Co', domain: 'a.com' }, {
    config: { a: 70, confidenceThreshold: 70, perSourceCaps: {} },
    invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90,
    recordEvidence: (e) => ev.push(e), recordVote: (v) => votes.push(v), recordFinding: (f) => { finding = f; },
  });
  assert.equal(res.decision, 'PENDING_REVIEW');
  assert.equal(res.usedSources.length, 4); // Exa + ABR + ASIC + SAILIS (AU routing)
  assert.equal(ev.length, 4);
  assert.deepEqual(votes.map(v => v.voter).sort(), ['jev', 'liquid', 'rule']);
  assert.equal(finding.decision, 'PENDING_REVIEW');
  assert.equal(res.spent, 7); // Exa2 + ABR1 + ASIC1 + SAILIS2 + Liquid1
});

test('evaluate refunds everything when sources are unconfigured (no spend, no fabrication)', async () => {
  const invoke = async () => { throw new Error('not-configured: X'); };
  let finding = null;
  const res = await evaluate({ id: 'c2', region: 'AU', abn: '1' }, {
    config: {}, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => null, recordFinding: (f) => { finding = f; },
  });
  assert.equal(res.spent, 0);
  assert.equal(res.usedSources.length, 0);
  assert.equal(finding.decision, 'Needs-more-evidence');
});

test('evaluate respects the daily budget — stops spending once the cap is hit', async () => {
  const invoke = async (name) => ({ url: 'https://x/' + name, claim: 'c' });
  const ev = [];
  const res = await evaluate({ id: 'c3', region: 'AU', abn: '1', name: 'N', domain: 'd.com' }, {
    config: { perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 49, sourceUses: {},
    computeJev: () => null, recordEvidence: (e) => ev.push(e),
  });
  // Only 1 credit left → Exa (cost 2) is skipped; the first affordable registry still runs.
  assert.ok(!res.usedSources.includes('Exa'), 'Exa must be skipped when it cannot be afforded');
  assert.ok(res.spent <= 50, 'never exceeds the 50/day cap: ' + res.spent);
});
