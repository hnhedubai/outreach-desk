// Engine-core locks for the ICP Research Agent (pure functions).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultIcpConfig, validateIcpConfig, criteriaHash, accountDedupKey,
  budgetRemaining, canAfford, confidence, BATCH_SIZES, APPROVED_DEAL_TEMPLATES,
} from '../icp.mjs';

test('default config matches locked decisions', () => {
  const c = defaultIcpConfig();
  assert.equal(c.enabled, false);
  assert.equal(c.batchSize, 10);
  assert.equal(c.maxCreditsPerDay, 50);
  assert.equal(c.liquid.model, 'd1.2-ultra');
  assert.deepEqual(c.dealTemplates, APPROVED_DEAL_TEMPLATES);
});

test('validate clamps credits to <=10000 and rejects off-whitelist batch', () => {
  assert.equal(validateIcpConfig({ maxCreditsPerDay: 500 }).maxCreditsPerDay, 500);
  assert.equal(validateIcpConfig({ maxCreditsPerDay: 20000 }).maxCreditsPerDay, 10000); // ceiling
  assert.equal(validateIcpConfig({ batchSize: 7 }).batchSize, 10); // falls back to default
  assert.equal(validateIcpConfig({ batchSize: 25 }).batchSize, 25);
  assert.ok(BATCH_SIZES.includes(validateIcpConfig({ batchSize: 5 }).batchSize));
});

test('validate filters deal templates to the approved set', () => {
  const c = validateIcpConfig({ dealTemplates: ['offtake', 'bogus', 'equity'] });
  assert.deepEqual(c.dealTemplates, ['offtake', 'equity']);
  assert.deepEqual(validateIcpConfig({ dealTemplates: ['nope'] }).dealTemplates, APPROVED_DEAL_TEMPLATES);
});

test('criteriaHash is order-insensitive and stable', () => {
  const a = criteriaHash({ offer: 'X', ideal: 'Y', signals: [{ text: 's1', weight: 10 }, { text: 's2', weight: 20 }] });
  const b = criteriaHash({ offer: 'X', ideal: 'Y', signals: [{ text: 's2', weight: 20 }, { text: 's1', weight: 10 }] });
  assert.equal(a, b);
  assert.notEqual(a, criteriaHash({ offer: 'X', ideal: 'Z' }));
});

test('accountDedupKey normalizes domain + name', () => {
  assert.equal(accountDedupKey({ domain: 'www.Acme.com/path', name: 'Acme  Inc' }), accountDedupKey({ domain: 'acme.com', name: 'acme inc' }));
  assert.notEqual(accountDedupKey({ domain: 'a.com', name: 'A' }), accountDedupKey({ domain: 'b.com', name: 'A' }));
});

test('budgetRemaining counts only today and floors at 0', () => {
  const today = new Date().toISOString().slice(0, 10);
  const ledger = [{ credits: 20, ts: today + 'T10:00:00Z' }, { credits: 50, ts: '1999-01-01T00:00:00Z' }];
  assert.equal(budgetRemaining(ledger, 50, today), 30);
  assert.equal(budgetRemaining([{ credits: 999, ts: today }], 50, today), 0);
});

test('canAfford respects reserve vs remaining', () => {
  assert.equal(canAfford(10, 20), true);
  assert.equal(canAfford(25, 20), false);
  assert.equal(canAfford(0, 20), false);
});

test('confidence gates on agreement, strength and threshold', () => {
  const strong = confidence({ votes: { jev: 'fit', liquid: 'fit', rule: 'fit' }, grades: ['Documented', 'Corroborated'], threshold: 70 });
  assert.equal(strong.decision, 'PENDING_REVIEW');
  assert.ok(strong.score >= 70);
  const weak = confidence({ votes: { jev: 'fit', liquid: 'no', rule: 'fit' }, grades: ['Documented'], threshold: 70 });
  assert.equal(weak.decision, 'Rejected'); // not unanimous
  const unverified = confidence({ votes: { jev: 'fit', liquid: 'fit', rule: 'fit' }, grades: ['Inferred', 'Unverified'] });
  assert.equal(unverified.decision, 'Needs-more-evidence');
});