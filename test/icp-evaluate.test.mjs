// Step 4c locks: end-to-end candidate evaluation — routing, spend/refund, budget guard, ensemble, persistence.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {routeSources, gradeFor, parseLiquid, evaluate} from '../icpEvaluate.mjs';
import {createGovernor} from '../icpTools.mjs';

test('routeSources adds the region registries on top of Exa', () => {
  assert.deepEqual(routeSources({ region: '' }), ['Exa']);
  const au = routeSources({ region: 'AU' });
  assert.deepEqual(au, ['Exa', 'ABR', 'ASIC']); // generic AU: national registries only, NOT the SA-land registry
  assert.deepEqual(routeSources({ region: 'AU-SA-LAND' }), ['Exa', 'ABR', 'ASIC', 'SAILIS']); // SA land: national + SAILIS
  assert.deepEqual(routeSources({ region: 'US' }), ['Exa', 'OC']); // US/CA route to OpenCorporates
  assert.ok(routeSources({ region: 'GB' }).includes('OC') && routeSources({ region: 'FR' }).includes('OC'));
  assert.deepEqual(routeSources({ region: 'GB' }), ['Exa', 'COMPANIES_HOUSE', 'OC']); // national first, OC fallback
  assert.deepEqual(routeSources({ region: 'FR' }), ['Exa', 'SIRENE', 'OC']);
  assert.deepEqual(routeSources({ region: 'JP' }), ['Exa', 'GBIZINFO', 'OC']);
  assert.deepEqual(routeSources({ region: 'ZA' }), ['Exa', 'CIPC', 'FYLINGS', 'OC']); // national first, then aggregators
  assert.deepEqual(routeSources({ region: 'NG' }), ['Exa', 'CAC', 'FYLINGS', 'OC']);
  assert.deepEqual(routeSources({ region: 'KE' }), ['Exa', 'BRS', 'FYLINGS', 'OC']);
  assert.deepEqual(routeSources({ region: 'GH' }), ['Exa', 'RGD', 'FYLINGS', 'OC']);
  assert.deepEqual(routeSources({ region: 'TZ' }), ['Exa', 'BRELA', 'FYLINGS', 'OC']);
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
  const ev = [], votes = [], costs = []; let finding = null;
  const res = await evaluate({ id: 'c1', region: 'AU', abn: '51824753556', name: 'A Co', domain: 'a.com' }, {
    runId: 'run1', config: { a: 70, confidenceThreshold: 70, perSourceCaps: {} },
    invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90,
    recordEvidence: (e) => ev.push(e), recordVote: (v) => votes.push(v), recordFinding: (f) => { finding = f; }, recordCost: (c) => costs.push(c),
  });
  assert.equal(res.decision, 'PENDING_REVIEW');
  assert.equal(res.usedSources.length, 3); // Exa + ABR + ASIC (generic AU; SAILIS is land-only)
  assert.equal(ev.length, 3);
  assert.deepEqual(votes.map(v => v.voter).sort(), ['jev', 'liquid', 'rule']);
  assert.equal(finding.decision, 'PENDING_REVIEW');
  assert.equal(res.spent, 5); // Exa2 + ABR1 + ASIC1 + Liquid1
  // Every committed call is persisted to the ledger so the daily cap holds across ticks.
  assert.equal(costs.length, 4);
  assert.equal(costs.reduce((a, c) => a + c.credits, 0), 5);
  assert.ok(costs.every(c => c.runId === 'run1' && c.committed === true));
});

test('evaluate skips a candidate that already has a finding (no re-spend on retry)', async () => {
  let spent = 0;
  const res = await evaluate({ id: 'cX' }, {
    invoke: async () => { spent++; return {}; }, governor: createGovernor(), spentToday: 3,
    hasFinding: async () => true, recordEvidence: () => { throw new Error('should not run'); },
  });
  assert.equal(res.skipped, true);
  assert.equal(res.decision, 'Already-processed');
  assert.equal(res.spent, 3); // untouched
  assert.equal(spent, 0); // no tool invoked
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
  assert.ok(!res.usedSources.includes('Exa'), 'Exa must be skipped when it cannot be afforded');
  assert.ok(res.spent <= 50, 'never exceeds the 50/day cap: ' + res.spent);
});

test('evaluate promotes a registry ABN onto the candidate so the rule vote fires', async () => {
  const invoke = async (name) => {
    if (name === 'ABR') return { abn: '51824753556', name: 'Apple Inc', state: 'NSW', status: 'Active', found: true };
    if (name === 'ASIC') throw new Error('not-configured: ASIC_API_KEY');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'c9', region: 'AU', name: 'Apple Inc', domain: 'apple.com' }; // no abn to start
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.abn, '51824753556'); // carried from the ABR evidence
  assert.equal(res.votes.rule, 'fit');
  assert.equal(res.decision, 'PENDING_REVIEW');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate promotes an OpenCorporates company number for a US candidate', async () => {
  const invoke = async (name) => {
    if (name === 'OC') return { company_number: '1234-5678', name: 'Acme LLC', status: 'Active', jurisdiction: 'us-de', found: true };
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'c10', region: 'US', name: 'Acme LLC', domain: 'acme.com' }; // no id to start
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '1234-5678'); // carried from OC evidence
  assert.equal(res.votes.rule, 'fit');
  assert.equal(res.decision, 'PENDING_REVIEW');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs the national registry first and skips the OC fallback when it confirms', async () => {
  const invoke = async (name) => {
    if (name === 'COMPANIES_HOUSE') return { company_number: '01234567', name: 'Acme Ltd', status: 'active', found: true };
    if (name === 'OC') throw new Error('should-not-run'); // must be skipped once CH confirmed the id
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cGB', region: 'GB', name: 'Acme Ltd', domain: 'acme.co.uk' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '01234567');
  assert.ok(res.usedSources.includes('COMPANIES_HOUSE'));
  assert.ok(!res.usedSources.includes('OC'), 'OC fallback skipped when national registry confirmed');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate falls back to OC when the national registry is unconfigured', async () => {
  const invoke = async (name) => {
    if (name === 'SIRENE') throw new Error('not-configured: SIRENE_API_KEY');
    if (name === 'OC') return { company_number: '999999999', name: 'Acme SARL', found: true };
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' };
  };
  const cand = { id: 'cFR', region: 'FR', name: 'Acme SARL', domain: 'acme.fr' };
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: () => {},
  });
  assert.ok(res.usedSources.includes('OC'), 'OC runs when SIRENE is unavailable');
  assert.equal(cand.companyNumber, '999999999');
  assert.equal(res.decision, 'PENDING_REVIEW');
});

test('evaluate runs gBizINFO for a Japan candidate and skips the OC fallback', async () => {
  const invoke = async (name) => {
    if (name === 'GBIZINFO') return { company_number: '123456789012', name: 'Acme KK', status: '0', found: true };
    if (name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cJP', region: 'JP', name: 'Acme KK', domain: 'acme.co.jp' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '123456789012');
  assert.ok(res.usedSources.includes('GBIZINFO') && !res.usedSources.includes('OC'));
  assert.equal(res.votes.rule, 'fit');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs Fylings for an African candidate and skips the OC fallback', async () => {
  const invoke = async (name) => {
    if (name === 'FYLINGS') return { company_number: '208767', name: 'Dangote Cement PLC', status: 'active', jurisdiction: 'ng', found: true };
    if (name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cNG', region: 'NG', name: 'Dangote Cement', domain: 'dangotecement.com' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '208767');
  assert.ok(res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'));
  assert.equal(res.votes.rule, 'fit');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs CIPC first for a South Africa candidate and skips both aggregators on confirm', async () => {
  const invoke = async (name) => {
    if (name === 'CIPC') return { company_number: '2019/482113/07', name: 'Karoo Freight (Pty) Ltd', status: 'In Business', found: true };
    if (name === 'FYLINGS' || name === 'OC') throw new Error('should-not-run'); // must skip once CIPC confirms
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cZA', region: 'ZA', name: 'Karoo Freight', domain: 'karoofreight.co.za' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '2019/482113/07');
  assert.ok(res.usedSources.includes('CIPC'));
  assert.ok(!res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'), 'both aggregators skipped');
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs CAC first for a Nigeria candidate and skips both aggregators on confirm', async () => {
  const invoke = async (name) => {
    if (name === 'CAC') return { company_number: '200004', name: 'Nomo MFB', status: 'Active', found: true };
    if (name === 'FYLINGS' || name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cNG2', region: 'NG', name: 'Nomo MFB', domain: 'nomobank.com' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, '200004');
  assert.ok(res.usedSources.includes('CAC') && !res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'));
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs BRS first for a Kenya candidate and skips both aggregators on confirm', async () => {
  const invoke = async (name) => {
    if (name === 'BRS') return { company_number: 'CPR-12345', name: 'Safaricom PLC', status: 'Active', found: true };
    if (name === 'FYLINGS' || name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cKE', region: 'KE', name: 'Safaricom', domain: 'safaricom.co.ke' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, 'CPR-12345');
  assert.ok(res.usedSources.includes('BRS') && !res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'));
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs RGD first for a Ghana candidate and skips both aggregators on confirm', async () => {
  const invoke = async (name) => {
    if (name === 'RGD') return { company_number: 'CS-12345', name: 'MTN Ghana', status: 'Active', found: true };
    if (name === 'FYLINGS' || name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cGH', region: 'GH', name: 'MTN Ghana', domain: 'mtn.com.gh' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, 'CS-12345');
  assert.ok(res.usedSources.includes('RGD') && !res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'));
  assert.equal(finding.decision, 'PENDING_REVIEW');
});

test('evaluate runs BRELA first for a Tanzania candidate and skips both aggregators on confirm', async () => {
  const invoke = async (name) => {
    if (name === 'BRELA') return { company_number: 'BRELA-112233', name: 'CRDB Bank', status: 'Active', found: true };
    if (name === 'FYLINGS' || name === 'OC') throw new Error('should-not-run');
    if (name === 'Liquid') return { choices: [{ message: { content: 'fit' } }] };
    return { url: 'https://x/' + name, claim: 'c' }; // Exa
  };
  const cand = { id: 'cTZ', region: 'TZ', name: 'CRDB Bank', domain: 'crdb.co.tz' };
  let finding = null;
  const res = await evaluate(cand, {
    config: { confidenceThreshold: 70, perSourceCaps: {} }, invoke, governor: createGovernor(), spentToday: 0, sourceUses: {},
    computeJev: () => 90, recordFinding: (f) => { finding = f; },
  });
  assert.equal(cand.companyNumber, 'BRELA-112233');
  assert.ok(res.usedSources.includes('BRELA') && !res.usedSources.includes('FYLINGS') && !res.usedSources.includes('OC'));
  assert.equal(finding.decision, 'PENDING_REVIEW');
});
