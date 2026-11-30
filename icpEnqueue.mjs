// ICP enqueue-on-registration (Step 3c). Pure decision: which actions start a run, and its
// criteria fingerprint. The route performs the store write + QStash publish; keeping the
// decision here makes it unit-testable and keeps server.mjs thin.
import {criteriaHash} from './icp.mjs';

const REGISTRATION_TYPES = new Set(['project-add', 'targeting']);

// Returns {workspaceId, projectId, criteriaHash, config} when a run should start, else null.
// A run starts only on a registration action, when the workspace has the ICP agent enabled,
// and when the project has a targeting block to work from.
export function planEnqueue({ type, workspace, project } = {}) {
  if (!REGISTRATION_TYPES.has(type)) return null;
  if (!project || !workspace) return null;
  if (!workspace.icpConfig || workspace.icpConfig.enabled !== true) return null;
  const targeting = project.targeting || {};
  return {
    workspaceId: workspace.id,
    projectId: project.id,
    criteriaHash: criteriaHash(targeting),
    config: workspace.icpConfig,
  };
}

// Map an ICP candidate to the lead-add input the model expects. A promoted finding becomes a real
// lead carrying the identity facts we gathered; nothing is invented beyond what the candidate has.
export function promotePayload(candidate = {}) {
  return {
    workspace: candidate.workspace,
    project: candidate.project,
    name: candidate.name || candidate.domain || '',
    domain: candidate.domain || '',
    country: candidate.region || '',
    abn: candidate.abn || '',
    acn: candidate.acn || '',
    companyNumber: candidate.companyNumber || '',
  };
}
