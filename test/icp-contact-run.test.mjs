// Contact Finder wiring locks: provider→contact mapping, credit flow, decision-maker filter (no network).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runContactFinder, contactFinderDeps} from '../icpContactRun.mjs';

test('runContactFinder keeps decision-makers only, maps verify status, and records costs', async () => {
  const attached = [], costs = [];
  const deps = {
    discoverDirectors: async () => [{ name: 'Jane Doe', title: 'CFO' }, { name: 'Bob Builder', title: 'Engineer' }, { name: 'Sue Smith', title: 'Managing Director' }],
    findEmail: async (name) => ({ outcome: 'match', email: name.split(' ')[0].toLowerCase() + '@acme.com', credits: 4 }),
    verify: async () => ({ status: 'deliverable', safeToSend: true, credits: 1 }),
  };
  const res = await runContactFinder({ company: { domain: 'acme.com', name: 'Acme' }, deps, attach: (c) => attached.push(c), recordCost: (c) => costs.push(c) });
  assert.equal(res.attempted, 2); // the engineer is filtered out
  assert.deepEqual(attached.map(c => c.name).sort(), ['Jane Doe', 'Sue Smith'].sort());
  assert.equal(attached[0].status, 'deliverable');
  assert.equal(attached[0].emailSource, 'LimaData');
  assert.ok(costs.some(c => c.tool === 'LimaData' && c.credits === 4));
  assert.ok(costs.some(c => c.tool === 'Reoon' && c.credits === 1));
});

test('runContactFinder skips a contact whose email lookup did not match', async () => {
  const attached = [];
  const res = await runContactFinder({
    company: { domain: 'x.com' },
    deps: { discoverDirectors: async () => [{ name: 'Solo Director', title: 'Director' }], findEmail: async () => ({ outcome: 'no_result', email: '', credits: 4 }), verify: async () => ({ status: 'x', credits: 1 }) },
    attach: (c) => attached.push(c),
  });
  assert.equal(attached.length, 0);
  assert.equal(res.attempted, 1);
});

test('contactFinderDeps produces the three injectable bindings', () => {
  const d = contactFinderDeps({ env: {}, fetchFn: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  assert.equal(typeof d.discoverDirectors, 'function');
  assert.equal(typeof d.findEmail, 'function');
  assert.equal(typeof d.verify, 'function');
});

test('contactFinderDeps [fullenrich] routes findEmail to FullEnrich (fake fetch, no network)', async () => {
  const fetchFn = async (url, opts) => opts.method === 'POST'
    ? { ok: true, status: 200, json: async () => ({ enrichment_id: 'e' }) }
    : { ok: true, status: 200, json: async () => ({ status: 'FINISHED', data: [{ contact_info: { most_probable_work_email: { email: 'j@acme.com', status: 'DELIVERABLE' } } }] }) };
  const deps = contactFinderDeps({ env: { FULLENRICH_API_KEY: 'k' }, fetchFn, providers: ['fullenrich'] });
  const r = await deps.findEmail('Jane Doe', 'acme.com');
  assert.equal(r.outcome, 'match');
  assert.equal(r.email, 'j@acme.com');
  assert.equal(r.credits, 1);
});

test('contactFinderDeps with no known providers returns no_result and spends nothing', async () => {
  const deps = contactFinderDeps({ env: {}, fetchFn: async () => ({ ok: true, status: 200, json: async () => ({}) }), providers: ['nope'] });
  const r = await deps.findEmail('Jane', 'acme.com');
  assert.equal(r.outcome, 'no_result');
  assert.equal(r.credits, 0);
});

test('contactFinderDeps gates Firecrawl by the per-day cap (skip when exhausted, record when allowed)', async () => {
  let fetched = 0, recorded = 0;
  const fetchFn = async () => { fetched++; return { ok: true, status: 200, json: async () => ({ data: { extract: { people: [{ name: 'Jane Doe', title: 'CFO' }] } } }) }; };
  const env = { FIRECRAWL_API_KEY: 'k' };
  // Cap exhausted (allowed false) → no scrape, no record.
  const d1 = contactFinderDeps({ env, fetchFn, providers: [], firecrawl: { allowed: async () => false, record: async () => { recorded++; } } });
  assert.deepEqual(await d1.discoverDirectors({ name: 'Acme', domain: 'acme.com' }), []);
  assert.equal(fetched, 0); assert.equal(recorded, 0);
  // Allowed → record the attempt, then scrape.
  const d2 = contactFinderDeps({ env, fetchFn, providers: [], firecrawl: { allowed: async () => true, record: async () => { recorded++; } } });
  const r2 = await d2.discoverDirectors({ name: 'Acme', domain: 'acme.com' });
  assert.equal(recorded, 1); assert.equal(fetched, 1); assert.equal(r2[0].name, 'Jane Doe');
});

test('contactFinderDeps skips Firecrawl entirely when the key is absent (no cap accounting)', async () => {
  let fetched = 0, recorded = 0;
  const d = contactFinderDeps({ env: {}, fetchFn: async () => { fetched++; return { ok: true, status: 200, json: async () => ({}) }; }, providers: [], firecrawl: { allowed: async () => true, record: async () => { recorded++; } } });
  assert.deepEqual(await d.discoverDirectors({ name: 'Acme', domain: 'acme.com' }), []);
  assert.equal(fetched, 0); assert.equal(recorded, 0);
});

test('limadata no_result costs 0 (no phantom budget spend); a found email costs 1', async () => {
  const prevKey = process.env.LIMADATA_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.LIMADATA_API_KEY = 'test';
  const run = async (lookupResp) => {
    globalThis.fetch = async (url) => String(url).includes('/credits/balance')
      ? { ok: true, status: 200, json: async () => ({ balance: 100 }) }
      : lookupResp;
    return contactFinderDeps({ providers: ['limadata'] }).findEmail('Jane Doe', 'acme.com');
  };
  try {
    const miss = await run({ ok: false, status: 404 });
    assert.equal(miss.outcome, 'no_result');
    assert.equal(miss.credits, 0, 'no_result must NOT be recorded as spend');
    const hit = await run({ ok: true, status: 200, json: async () => ({ email: 'jane@acme.com' }) });
    assert.equal(hit.outcome, 'match');
    assert.equal(hit.credits, 1);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.LIMADATA_API_KEY; else process.env.LIMADATA_API_KEY = prevKey;
  }
});
