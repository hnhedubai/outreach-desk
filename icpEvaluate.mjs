// ICP candidate evaluation (Step 4c). Ties the pieces together for one candidate:
//   route sources → call each through the tool registry + cost governor (cap/budget/refund)
//   → collect graded evidence → in-process JEV vote + a Liquid reasoning vote
//   → ensemble judgement → persist evidence, votes, and the finding.
// Everything external (invoke, computeJev, store recorders) is injected → unit-testable offline.
import {callTool} from './icpTools.mjs';
import {ensemble} from './icpScore.mjs';
import {REGISTRY_ROUTING, LIQUID_MODEL} from './icp.mjs';

const REGISTRY_TOOLS = new Set(['ABR', 'ASIC', 'SAILIS', 'OC', 'COMPANIES_HOUSE', 'SIRENE', 'GBIZINFO', 'FYLINGS', 'CIPC', 'CAC', 'BRS', 'RGD', 'BRELA']);

export function routeSources(candidate = {}, config = {}) {
  const regs = config.registries || REGISTRY_ROUTING;
  const region = String(candidate.region || '').toUpperCase();
  const list = new Set(['Exa']);
  if (region) for (const key of Object.keys(regs)) {
    // Include a registry only when the candidate's region is that scope or deeper within it
    // (e.g. region AU-SA-land ⊂ AU). Prevents a land-only registry firing for every AU candidate.
    const scope = key.toUpperCase();
    if (region === scope || region.startsWith(scope + '-')) for (const t of regs[key]) list.add(t);
  }
  return [...list];
}

export function gradeFor(tool, data) {
  if (data == null) return 'Inferred';
  return REGISTRY_TOOLS.has(tool) ? 'Documented' : 'Corroborated';
}

export function parseLiquid(data) {
  if (!data) return null;
  if (data.verdict != null || data.fit != null) return data;
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return null;
  return { verdict: /\b(fit|yes)\b/i.test(content) ? 'fit' : 'no' };
}

export async function evaluate(candidate, {
  runId = '', config = {}, invoke, governor, spentToday = 0,
  sourceUses = {}, perSourceCaps = config.perSourceCaps || {},
  computeJev, buildLiquidMessages, hasFinding,
  recordEvidence = async () => {}, recordVote = async () => {}, recordFinding = async () => {}, recordCost = async () => {},
} = {}) {
  // Crash-safe: a prior tick may have recorded evidence but failed before the finding, leaving the
  // candidate pending. Skip it so we never re-spend credits on an already-judged candidate.
  if (candidate && candidate.id && hasFinding && await hasFinding(candidate.id)) {
    return { candidateId: candidate.id, decision: 'Already-processed', score: 0, spent: spentToday, skipped: true };
  }
  const evidence = [];
  let spent = Number(spentToday) || 0;
  const usedSources = [];
  for (const tool of routeSources(candidate, config)) {
    // Fallback: once a national registry confirms an identifier, skip the aggregator sources (Fylings/OC).
    if ((tool === 'OC' || tool === 'FYLINGS') && (candidate.abn || candidate.acn || candidate.companyNumber)) continue;
    const res = await callTool(tool, { query: candidate.name || candidate.domain, region: candidate.region }, { invoke, governor, spentToday: spent, perSourceCaps, sourceUses });
    if (!res.ok) continue; // cap / budget / not-configured → no spend, no fabricated evidence
    spent += res.credits;
    sourceUses[tool] = (sourceUses[tool] || 0) + 1;
    await recordCost({ runId, tool, units: 1, credits: res.credits, committed: true }); // persist → daily cap is enforced across ticks
    // A registry hit confirms existence → carry the identifier onto the candidate so ruleVote fires.
    if (res.data && REGISTRY_TOOLS.has(tool)) {
      if (!candidate.abn && res.data.abn) candidate.abn = res.data.abn;
      if (!candidate.acn && res.data.acn) candidate.acn = res.data.acn;
      if (!candidate.companyNumber && res.data.company_number) candidate.companyNumber = res.data.company_number;
    }
    const grade = gradeFor(tool, res.data);
    evidence.push({ tool, grade });
    usedSources.push(tool);
    const claim = res.data?.claim || (res.data?.abn ? ('ABN ' + res.data.abn + (res.data.status ? ' · ' + res.data.status : '')) : '');
    await recordEvidence({ candidateId: candidate.id, signal: tool, claim, source: tool, url: res.data?.url || null, grade });
  }
  const jevScore = computeJev ? await computeJev(candidate, config) : null;
  let liquidPayload = null;
  const liq = await callTool('Liquid', { messages: buildLiquidMessages ? buildLiquidMessages(candidate, config) : [] }, { invoke, governor, spentToday: spent, perSourceCaps, sourceUses });
  if (liq.ok) { spent += liq.credits; await recordCost({ runId, tool: 'Liquid', units: 1, credits: liq.credits, committed: true }); liquidPayload = parseLiquid(liq.data); }
  const result = ensemble({ candidate, config, jevScore, liquidPayload, evidence });
  for (const [voter, verdict] of Object.entries(result.votes)) {
    if (verdict) await recordVote({ candidateId: candidate.id, voter, verdict, model: voter === 'liquid' ? (config.liquid?.model || LIQUID_MODEL) : '' });
  }
  await recordFinding({ candidateId: candidate.id, confidence: result.score, decision: result.decision });
  return { ...result, spent, usedSources };
}
