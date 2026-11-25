// ICP pump + worker (Step 2). Event-driven via QStash — no cron. Pure control logic with
// injected deps so it is unit-testable; the app wires loadRun/processOne/etc. to the store.
import {createHmac} from 'node:crypto';

const QSTASH_BASE = () => process.env.QSTASH_URL || 'https://qstash.upstash.io';

// Verify a QStash message signature against current/next signing keys (HMAC-SHA256 over raw body).
export function verifyQStashSignature(raw, header, keys) {
  const v1 = /v1=sha256=([0-9a-f]+)/i.exec(header || '');
  if (!v1 || !keys || keys.length === 0) return false;
  const given = v1[1];
  return keys.some(k => createHmac('sha256', String(k)).update(String(raw ?? ''), 'utf8').digest('hex') === given);
}

// Decide how much of the pending queue to process this tick, bounded by budget + batch size.
export function planSlice(pending = [], { budgetRemaining = 0, batchSize = 10 } = {}) {
  const affordable = Math.max(0, Math.floor(Number(budgetRemaining) || 0));
  const cap = Math.min(Math.max(1, Number(batchSize) || 1), affordable);
  const toProcess = pending.slice(0, cap);
  const remainingCount = Math.max(0, pending.length - toProcess.length);
  return { toProcess, remainingCount, done: remainingCount === 0 };
}

// Publish an immediate QStash message that hits /api/icp/worker with {runId}.
export async function publishTick(runId, baseUrl, { fetchFn = fetch, token = process.env.QSTASH_TOKEN, url } = {}) {
  if (!token) throw Object.assign(new Error('QSTASH_TOKEN is not set; cannot pump the ICP run.'), { status: 503 });
  const dest = (url || QSTASH_BASE()) + '/v2/publish/' + encodeURIComponent(String(baseUrl || '').replace(/\/+$/, '') + '/api/icp/worker');
  const res = await fetchFn(dest, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ runId }) });
  if (!res || !res.ok) throw Object.assign(new Error('QStash publish failed: ' + (res && res.status)), { status: 502 });
  return await res.json().catch(() => ({}));
}

// One worker tick: load run, drain a budgeted slice, record cost, self-reschedule if unfinished.
// A single candidate's failure must not abort the batch or strand the run, and a slice that makes
// no progress must NOT reschedule (a deterministic error would otherwise retry forever, since
// failures spend no budget and budgetLeft would never shrink).
export async function runWorkerTick({ loadRun, loadPending, processOne, recordCost, setStatus, config = {}, publish = publishTick, baseUrl }) {
  const run = await loadRun();
  if (!run || run.status === 'done') return { processed: 0, failures: 0, done: true, status: 'done' };
  const pending = await loadPending();
  const slice = planSlice(pending, { budgetRemaining: run.budgetRemaining ?? config.maxCreditsPerDay ?? 0, batchSize: config.batchSize ?? 10 });
  let processed = 0, failures = 0;
  for (const item of slice.toProcess) {
    try { await processOne(item); await recordCost(1); processed++; }
    catch { failures++; }
  }
  const budgetLeft = (run.budgetRemaining ?? 0) - processed;
  // Only truly done when the queue is empty AND nothing failed — a failed candidate has no
  // finding, so it stays pending in the DB and must not be silently marked complete.
  const trulyDone = slice.done && failures === 0;
  const status = trulyDone ? 'done' : (budgetLeft <= 0 ? 'paused' : (processed === 0 && failures > 0 ? 'error' : 'running'));
  await setStatus?.(status);
  if (!trulyDone && budgetLeft > 0 && processed > 0) await publish(run.id, baseUrl);
  return { processed, failures, done: trulyDone, budgetLeft, status };
}
