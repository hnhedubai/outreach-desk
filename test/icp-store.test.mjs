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
    assert.equal(run.status, 'running');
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

    await store.updateIcpRunStatus('run1', 'done');
    assert.equal((await store.getIcpRun('run1')).status, 'done');
    await store.close();
    db.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
