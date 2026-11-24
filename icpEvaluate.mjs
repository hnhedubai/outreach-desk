// ICP candidate evaluation (Step 4c). Ties the pieces together for one candidate:
//   route sources → call each through the tool registry + cost governor (cap/budget/refund)
//   → collect graded evidence → in-process JEV vote + a Liquid reasoning vote
//   → ensemble judgement → persist evidence, votes, and the finding.
// Everything external (invoke, computeJev, store recorders) is injected → unit-testable offline.
import {callTool} from './icpTools.mjs';
import {ensemble} from './icpScore.mjs';
import {REGISTRY_ROUTING, LIQUID_MODEL} from './icp.mjs';

const REGISTRY_TOOLS = new Set(['ABR', 'ASIC', 'SAILIS']);

export function routeSources(candidate = {}, config = {}) {
  const regs = config.registries || REGISTRY_ROUTING;
  const region = String(candidate.region || '').toUpperCase();
  const list = new Set(['Exa']);
  if (region) for (const key of Object.keys(regs)) {
    if (key === region || key.startsWith(region + '-') || region.startsWith(key.split('-')[0] + '-')) {
      for (const t of regs[key]) list.add(t);
    }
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
  config = {}, invoke, governor, spentToday = 0,
  sourceUses = {}, perSourceCaps = config.perSourceCaps || {},
  computeJev, buildLiquidMessages,
  recordEvidence = async () => {}, recordVote = async () => {}, recordFinding = async () => {},
} = {}) {
  const evidence = [];
  let spent = Number(spentToday) || 0;
  const usedSources = [];
  for (const tool of routeSources(candidate, config)) {
    const res = await callTool(tool, { query: candidate.name || candidate.domain, region: candidate.region }, { invoke, governor, spentToday: spent, perSourceCaps, sourceUses });
    if (!res.ok) continue; // cap / budget / not-configured → no spend, no fabricated evidence
    spent += res.credits;
    sourceUses[tool] = (sourceUses[tool] || 0) + 1;
    const grade = gradeFor(tool, res.data);
    evidence.push({ tool, grade });
    usedSources.push(tool);
    await recordEvidence({ candidateId: candidate.id, signal: tool, claim: res.data?.claim || '', source: tool, url: res.data?.url || null, grade });
  }
  const jevScore = computeJev ? await computeJev(candidate, config) : null;
  let liquidPayload = null;
  const liq = await callTool('Liquid', { messages: buildLiquidMessages ? buildLiquidMessages(candidate, config) : [] }, { invoke, governor, spentToday: spent, perSourceCaps, sourceUses });
  if (liq.ok) { spent += liq.credits; liquidPayload = parseLiquid(liq.data); }
  const result = ensemble({ candidate, config, jevScore, liquidPayload, evidence });
  for (const [voter, verdict] of Object.entries(result.votes)) {
    if (verdict) await recordVote({ candidateId: candidate.id, voter, verdict, model: voter === 'liquid' ? (config.liquid?.model || LIQUID_MODEL) : '' });
  }
  await recordFinding({ candidateId: candidate.id, confidence: result.score, decision: result.decision });
  return { ...result, spent, usedSources };
}
