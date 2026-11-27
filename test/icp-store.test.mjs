// Step 3b locks: ICP store methods against the real SQLite schema (both backends share SQL shape).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openStore} from '../db.mjs';

test('ICP run + candidate + cost store round-trips and dedups', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'icpstore-'));
  const db = new DatabaseSync(':memory:');
  try {
    const store = await openStore({ providedDb: db, dataDir: dir });
    assert.equal(store.backend, 'sqlite');
    await store.createIcpRun({ id: 'run1', workspace: 'ws1', project: 'p1', criteriaHash: 'h1' });
    const run = await store.getIcpRun('run1');
    assert.equal(run.status, 'queued');
    assert.equal(run.criteriaHash, 'h1');

    await store.insertIcpCandidate({ id: 'c1', runId: 'run1', workspace: 'ws1', domain: 'a.com', name: 'A', dedupKey: 'a.com|A' });
    await store.insertIcpCandidate({ id: 'c2', runId: 'run1', workspace: 'ws1', domain: 'a.com', name: 'A', dedupKey: 'a.com|A' }); // dup → ignored
    await store.insertIcpCandidate({ id: 'c3', runId: 'run1', workspace: 'ws1', domain: 'b.com', name: 'B', dedupKey: 'b.com|B' });
    const pending = await store.listPendingIcpCandidates('run1');
    assert.equal(pending.length, 2, 'dedup collapses the duplicate domain+name');

    assert.equal(await store.icpCreditsSpentToday(), 0);
    await store.recordIcpCost({ runId: 'run1', tool: 'Exa', units: 1, credits: 2, committed: true });
    await store.recordIcpCost({ runId: 'run1', tool: 'Jev', units: 1, credits: 1, committed: true });
    assert.equal(await store.icpCreditsSpentToday(), 3);
    assert.deepEqual(await store.icpSourceUsesToday(), { Exa: 1, Jev: 1 }, 'per-source caps count calls per day, not per tick');
    await store.recordIcpCost({ runId: 'contact', tool: 'LimaData', units: 1, credits: 4, committed: true });
    assert.equal(await store.contactCreditsToday(), 4, 'contact budget counts only run_id=contact');
    assert.equal(await store.icpCreditsSpentToday(), 3, 'the ICP cap EXCLUDES contact spend (separate budgets)');
    await store.recordContactAttempt('ACME.com', '  Jane Doe ', 'contact');
    assert.equal(await store.alreadyAttemptedToday('acme.com', 'jane doe'), true, 'attempt recorded (domain/name normalized)');
    assert.equal(await store.alreadyAttemptedToday('other.com', 'jane doe'), false, 'different domain not marked');
    await store.upsertVerification('jane@acme.com', { status: 'INVALID', day: '2026-01-01', todayCount: 1, attempts: 1, nextDay: '2026-01-03' });
    const ver = await store.getVerification('  JANE@ACME.com '); // normalized
    assert.equal(ver.status, 'INVALID');
    assert.equal(ver.attempts, 1);
    assert.equal(ver.nextDay, '2026-01-03');
    await store.upsertVerification('jane@acme.com', { status: 'DELIVERABLE', day: '2026-01-02', todayCount: 1, attempts: 1, nextDay: null, safeToSend: true });
    const ver2 = await store.getVerification('jane@acme.com');
    assert.equal(ver2.status, 'DELIVERABLE');
    assert.equal(ver2.safeToSend, true);
    assert.equal(ver2.nextDay, null);
    await store.recordIcpCost({ runId: 'contact', tool: 'Reoon', units: 1, credits: 1, committed: true });
    assert.equal(await store.contactCreditsToday(), 4, 'Reoon is exempt from the contact budget');

    // Queue reads + promotion lifecycle.
    await store.recordIcpFinding({ candidateId: 'c1', confidence: 80, decision: 'PENDING_REVIEW' });
    await store.recordIcpFinding({ candidateId: 'c3', confidence: 60, decision: 'PENDING_REVIEW' });
    let pend = await store.listPendingReviewFindings('ws1');
    assert.equal(pend.length, 2);
    assert.equal(pend[0].id, 'c1'); // confidence-ordered
    assert.equal(pend[0].confidence, 80);
    assert.equal(pend[0].domain, 'a.com');
    const cand = await store.getIcpCandidate('c1');
    assert.equal(cand.domain, 'a.com');
    const runs = await store.listIcpRuns('ws1');
    assert.ok(runs.some(r => r.id === 'run1'));
    assert.equal(runs.find(r => r.id === 'run1').creditsUsed, 3, 'credits are read from the ledger, not the never-written column');
    assert.equal((await store.getActiveIcpRun('ws1', 'p1', 'h1'))?.id, 'run1', 'a queued run is active → enqueue dedups');
    assert.equal((await store.getIcpFinding('c1'))?.decision, 'PENDING_REVIEW');
    await store.dismissIcpFinding('c3');
    pend = await store.listPendingReviewFindings('ws1');
    assert.equal(pend.length, 1, 'dismissed findings leave the queue');
    assert.equal(pend[0].id, 'c1');
    await store.markIcpFindingPromoted('c1');
    assert.equal((await store.listPendingReviewFindings('ws1')).length, 0, 'promoted findings leave the queue');

    await store.updateIcpRunStatus('run1', 'done');
    assert.equal((await store.getIcpRun('run1')).status, 'done');
    await store.close();
    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
