// ICP per-candidate processing (Step 3c skeleton). Records a judgement so a run advances and
// terminates. Step 4 fills the empty `votes`/`grades` by calling routed registries + Exa through
// the tool registry (icpTools.callTool) and the ensemble confidence (icp.mjs). Kept dependency-
// injected so it is unit-testable and never blocks on live API keys.
import {confidence} from './icp.mjs';

export async function processCandidate(candidate, { config, recordFinding, votes = {}, grades = [] } = {}) {
  const threshold = Number(config?.confidenceThreshold) || 70;
  const { score, decision } = confidence({ votes, grades, threshold });
  await recordFinding?.({ candidateId: candidate.id, confidence: score, decision });
  return { candidateId: candidate.id, decision, confidence: score };
}
