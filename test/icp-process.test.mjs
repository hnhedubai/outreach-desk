// Step 3c locks: per-candidate processing records a judgement and advances the run.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processCandidate} from '../icpProcess.mjs';

test('processCandidate with no evidence needs more evidence, and still records a finding', async () => {
  const seen = [];
  const res = await processCandidate({ id: 'c1' }, {
    config: { confidenceThreshold: 70 },
    recordFinding: (f) => { seen.push(f); },
  });
  assert.equal(res.decision, 'Needs-more-evidence');
  assert.equal(res.confidence, 0);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].candidateId, 'c1');
  assert.equal(seen[0].decision, 'Needs-more-evidence');
});

test('processCandidate defers a unanimously-fitting, documented candidate to human review', async () => {
  const res = await processCandidate({ id: 'c2' }, {
    config: { confidenceThreshold: 70 },
    votes: { jev: 'fit', liquid: 'fit', rule: 'fit' },
    grades: ['Documented', 'Documented'],
    recordFinding: () => {},
  });
  // Never auto-verified: a qualifying candidate lands in PENDING_REVIEW for the human to confirm.
  assert.equal(res.decision, 'PENDING_REVIEW');
  assert.equal(res.confidence, 100);
});

test('processCandidate rejects a split verdict', async () => {
  const res = await processCandidate({ id: 'c3' }, {
    config: { confidenceThreshold: 70 },
    votes: { jev: 'fit', liquid: 'no', rule: 'fit' },
    grades: ['Corroborated'],
    recordFinding: () => {},
  });
  assert.equal(res.decision, 'Rejected');
});
