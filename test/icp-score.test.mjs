// Step 4a locks: ensemble voting + maturating judgement.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ruleVote, jevVote, liquidVote, gradesFromEvidence, ensemble} from '../icpScore.mjs';

test('ruleVote fits on a registry id and abstains without one', () => {
  assert.equal(ruleVote({ abn: '51824753556' }), 'fit');
  assert.equal(ruleVote({ acn: '608 919 854' }), 'fit');
  assert.equal(ruleVote({ domain: 'a.com', name: 'A' }), null); // discovered candidate: no veto
});

test('jevVote abstains when JEV is unavailable, else gates on the A threshold', () => {
  assert.equal(jevVote(null, { a: 70 }), null);
  assert.equal(jevVote(undefined, {}), null);
  assert.equal(jevVote(80, { a: 70 }), 'fit');
  assert.equal(jevVote(69, { a: 70 }), 'no');
  assert.equal(jevVote(70, {}), 'fit'); // default threshold 70
});

test('liquidVote parses a structured verdict and abstains on anything else', () => {
  assert.equal(liquidVote({ verdict: 'fit' }), 'fit');
  assert.equal(liquidVote({ fit: true }), 'fit');
  assert.equal(liquidVote({ verdict: 'no' }), 'no');
  assert.equal(liquidVote({}), null);
  assert.equal(liquidVote(undefined), null);
});

test('gradesFromEvidence keeps only real grades', () => {
  assert.deepEqual(gradesFromEvidence([{ grade: 'Documented' }, {}, { grade: 'Corroborated' }, null]), ['Documented', 'Corroborated']);
});

test('ensemble defers a unanimous, documented candidate to human review', () => {
  const r = ensemble({ candidate: { abn: '1' }, config: { a: 70, confidenceThreshold: 70 }, jevScore: 90, liquidPayload: { verdict: 'fit' }, evidence: [{ grade: 'Documented' }, { grade: 'Corroborated' }] });
  assert.equal(r.decision, 'PENDING_REVIEW');
  assert.equal(r.score, 93); // agreement 1 × mean grade weight (1 + 0.85)/2 = 0.925
  assert.deepEqual(r.votes, { jev: 'fit', liquid: 'fit', rule: 'fit' });
});

test('ensemble without evidence needs more evidence (never auto-passes)', () => {
  const r = ensemble({ candidate: { abn: '1' }, config: {}, jevScore: 90, liquidPayload: { verdict: 'fit' }, evidence: [] });
  assert.equal(r.decision, 'Needs-more-evidence');
});

test('ensemble drops abstentions and still judges on the voters that reported', () => {
  // JEV + Liquid unavailable → only the rule vote counts; one documented grade → defer to human.
  const r = ensemble({ candidate: { acn: '2' }, config: {}, jevScore: null, liquidPayload: null, evidence: [{ grade: 'Documented' }] });
  assert.equal(r.votes.jev, null);
  assert.equal(r.votes.liquid, null);
  assert.equal(r.decision, 'PENDING_REVIEW');
});
