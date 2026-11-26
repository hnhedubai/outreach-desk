// ICP candidate discovery (review round 5). The engine drained a queue that nothing ever filled —
// this seeds it. One budget-guarded Exa search turns the project's ICP brief into candidate
// companies, dedup-keyed, inserted into icp_candidates. Pure pieces are exported + unit-tested;
// the network call goes through the tool registry so an unconfigured/over-budget Exa spends nothing.
import {callTool} from './icpTools.mjs';
import {accountDedupKey} from './icp.mjs';

export function buildDiscoveryQuery(targeting = {}) {
  const parts = [targeting.offer, targeting.ideal, targeting.region,
    ...(targeting.signals || []).map(s => s && s.text)]
    .filter(Boolean).map(s => String(s).trim()).filter(Boolean);
  return (parts.join(' ').slice(0, 400)) || 'ICP target companies';
}

export function parseCandidates(payload) {
  const rows = Array.isArray(payload) ? payload : (payload?.results || payload?.hits || []);
  const out = []; const seen = new Set();
  for (const r of rows) {
    const url = r.url || r.link || '';
    let domain = '';
    try { domain = new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { domain = ''; }
    const name = String(r.title || r.name || domain || '').trim();
    if (!domain && !name) continue;
    const key = domain || name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ domain, name });
  }
  return out;
}

export async function discover({
  runId = '', workspace, project, targeting = {}, config = {},
  invoke, governor, spentToday = 0, insertCandidate = async () => true, recordCost = async () => {},
} = {}) {
  const cap = Math.min(Math.max(1, Number(config.batchSize) || 10), 25);
  const res = await callTool('Exa', { query: buildDiscoveryQuery(targeting), numResults: cap * 2 }, { invoke, governor, spentToday });
  if (!res.ok) return { seeded: 0, spent: spentToday, error: res.error };
  await recordCost({ runId, tool: 'Exa', units: 1, credits: res.credits, committed: true });
  const spent = spentToday + res.credits;
  let seeded = 0;
  for (const c of parseCandidates(res.data).slice(0, cap)) {
    const id = runId + ':' + (c.domain || c.name);
    if (await insertCandidate({ id, runId, workspace, project, domain: c.domain, name: c.name, region: targeting.region || '', dedupKey: accountDedupKey(c) })) seeded++;
  }
  return { seeded, spent };
}
