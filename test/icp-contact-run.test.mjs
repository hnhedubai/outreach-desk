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
