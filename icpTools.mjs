// ICP tool registry + cost governor (Step 3a). Pure, dependency-injected → unit-tested.
// Real per-tool fetchers are supplied via `invoke` at the wiring layer (Step 3c), so the
// orchestration (cap + budget + reserve/commit/refund) is testable without live API keys.

export const TOOL_SPECS = {
  ABR:       { cost: 1, evidenceType: 'existence',       region: 'AU' },
  ASIC:      { cost: 1, evidenceType: 'officers',        region: 'AU' },
  SAILIS:    { cost: 2, evidenceType: 'land',            region: 'AU-SA' },
  OC:        { cost: 1, evidenceType: 'existence' },
  COMPANIES_HOUSE: { cost: 1, evidenceType: 'existence', region: 'GB' },
  SIRENE:    { cost: 1, evidenceType: 'existence', region: 'FR' },
  GBIZINFO:  { cost: 1, evidenceType: 'existence', region: 'JP' },
  FYLINGS:   { cost: 1, evidenceType: 'existence' },
  CIPC:      { cost: 1, evidenceType: 'existence', region: 'ZA' },
  CAC:       { cost: 1, evidenceType: 'existence', region: 'NG' },
  BRS:       { cost: 1, evidenceType: 'existence', region: 'KE' },
  RGD:       { cost: 1, evidenceType: 'existence', region: 'GH' },
  BRELA:     { cost: 1, evidenceType: 'existence', region: 'TZ' },
  Exa:       { cost: 2, evidenceType: 'signal' },
  Perplexity:{ cost: 1, evidenceType: 'synthesis' },
  LimaData:  { cost: 4, evidenceType: 'contact' },
  Reoon:     { cost: 1, evidenceType: 'deliverability' },
  Jev:       { cost: 1, evidenceType: 'fit' },
  Liquid:    { cost: 1, evidenceType: 'fit' },
};

export function createGovernor({ maxCreditsPerDay = 50 } = {}) {
  const cap = Math.max(1, Math.min(10000, Number(maxCreditsPerDay) || 50));
  return {
    maxCreditsPerDay: cap,
    remaining: spentToday => Math.max(0, cap - (Number(spentToday) || 0)),
    canReserve: (amount, spentToday) => Number(amount) > 0 && Number(amount) <= Math.max(0, cap - (Number(spentToday) || 0)),
  };
}

// Orchestrated tool call: unknown → reject; per-source cap → reject; budget → reject;
// on invoke success → commit cost; on invoke failure → refund (no charge).
export async function callTool(name, input, { invoke, governor, spentToday = 0, perSourceCaps = {}, sourceUses = {} } = {}) {
  const spec = TOOL_SPECS[name];
  if (!spec) return { ok: false, error: 'unknown', reason: 'Unknown tool: ' + name };
  const cap = perSourceCaps[name];
  if (cap != null && (sourceUses[name] || 0) >= cap) return { ok: false, error: 'cap', reason: 'per-source cap reached for ' + name };
  if (!governor || governor.canReserve(spec.cost, spentToday) !== true) return { ok: false, error: 'budget', reason: 'daily credit budget exhausted' };
  if (typeof invoke !== 'function') return { ok: false, error: 'no-invoke', reason: 'no invoker wired for ' + name };
  try {
    const data = await invoke(name, input);
    return { ok: true, data, credits: spec.cost, evidenceType: spec.evidenceType, committed: true };
  } catch (e) {
    return { ok: false, error: 'invoke', reason: (e && e.message) || 'invoke failed', credits: 0, committed: false };
  }
}
