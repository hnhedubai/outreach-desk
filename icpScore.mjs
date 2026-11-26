// ICP ensemble scoring (Step 4a). Pure, injected — no network. Three independent voters feed a
// single maturating judgement:
//   • jev   — the existing TypeSafe JEV fit score, gated by the project's A threshold
//   • liquid— the LLM verdict (d1.2-ultra), abstains when unavailable so it never fabricates a vote
//   • rule  — a deterministic existence check (a verifiable AU registry identifier)
// Abstentions (null) are dropped by confidence(), so the ensemble degrades gracefully to however
// many voters actually reported. A qualified candidate still lands in PENDING_REVIEW (human
// confirms) — never auto-verified.
import {confidence} from './icp.mjs';

export function ruleVote(candidate = {}) {
  // The rule-checker verifies a deterministic registry identifier (AU ABN/ACN or a foreign company
  // number). With none to check it ABSTAINS (null) rather than vetoing — otherwise every freshly
  // discovered company (domain+name only) would be permanently blocked from ever reaching review.
  const hasRegistryId = Boolean(candidate.abn || candidate.acn || candidate.companyNumber);
  return hasRegistryId ? 'fit' : null;
}

export function jevVote(score, thresholds = {}) {
  if (score == null || Number.isNaN(Number(score))) return null; // JEV unavailable → abstain
  const a = Number(thresholds.a) || 70;
  return Number(score) >= a ? 'fit' : 'no';
}

export function liquidVote(payload) {
  // Accept a structured verdict from the model; anything unparseable abstains rather than guessing.
  const v = payload && (payload.verdict ?? payload.fit);
  if (v == null) return null;
  return (v === true || v === 'fit' || v === 'yes') ? 'fit' : 'no';
}

export function gradesFromEvidence(evidence = []) {
  return evidence.map(e => e && e.grade).filter(Boolean);
}

export function ensemble({ candidate, config = {}, jevScore, liquidPayload, evidence = [] } = {}) {
  const votes = {
    jev: jevVote(jevScore, config),
    liquid: liquidVote(liquidPayload),
    rule: ruleVote(candidate || {}),
  };
  const grades = gradesFromEvidence(evidence);
  const c = confidence({ votes, grades, threshold: Number(config.confidenceThreshold) || 70 });
  return { votes, grades, ...c };
}
