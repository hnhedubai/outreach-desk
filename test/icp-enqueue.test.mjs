// Step 3c locks: enqueue-on-registration decision logic.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planEnqueue, promotePayload} from '../icpEnqueue.mjs';
import {criteriaHash} from '../icp.mjs';

const ws = (enabled) => ({ id: 'ws1', icpConfig: { enabled, maxCreditsPerDay: 50 } });
const proj = (t) => ({ id: 'p1', targeting: t });

test('planEnqueue ignores non-registration actions', () => {
  assert.equal(planEnqueue({ type: 'lead-add', workspace: ws(true), project: proj({ offer: 'x' }) }), null);
});

test('planEnqueue stays dormant while the agent is disabled', () => {
  assert.equal(planEnqueue({ type: 'project-add', workspace: ws(false), project: proj({ offer: 'x' }) }), null);
});

test('planEnqueue starts a run when enabled, keyed by the targeting fingerprint', () => {
  const t = { offer: 'green ammonia', ideal: 'developers', signals: [{ text: 'FID', weight: 80 }] };
  const plan = planEnqueue({ type: 'targeting', workspace: ws(true), project: proj(t) });
  assert.equal(plan.workspaceId, 'ws1');
  assert.equal(plan.projectId, 'p1');
  assert.equal(plan.criteriaHash, criteriaHash(t));
  // Same targeting → same hash (dedup-friendly); changed targeting → different hash.
  assert.equal(planEnqueue({ type: 'targeting', workspace: ws(true), project: proj(t) }).criteriaHash, plan.criteriaHash);
  assert.notEqual(planEnqueue({ type: 'targeting', workspace: ws(true), project: proj({ ...t, offer: 'e-methane' }) }).criteriaHash, plan.criteriaHash);
});

test('planEnqueue requires both workspace and project', () => {
  assert.equal(planEnqueue({ type: 'targeting', workspace: ws(true), project: undefined }), null);
  assert.equal(planEnqueue({ type: 'targeting', workspace: undefined, project: proj({}) }), null);
});

test('promotePayload maps a candidate to lead-add input without inventing fields', () => {
  const p = promotePayload({ workspace: 'ws1', project: 'p1', name: 'A Co', domain: 'a.com', region: 'AU', abn: '51824753556', acn: '600 000 000', companyNumber: 'HRB 1' });
  assert.deepEqual(p, { workspace: 'ws1', project: 'p1', name: 'A Co', domain: 'a.com', country: 'AU', abn: '51824753556', acn: '600 000 000', companyNumber: 'HRB 1' });
  // Registry IDs default to empty when the candidate has none (never invented).
  assert.equal(promotePayload({ domain: 'b.com' }).abn, '');
  // Falls back to domain for name when the company name is missing.
  assert.equal(promotePayload({ domain: 'b.com' }).name, 'b.com');
});
