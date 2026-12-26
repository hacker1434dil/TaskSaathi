import { buildVoiceAgentsUrl, SARVAM_APPS_ORIGIN } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { VoiceAgentHealthSummary } from '../types.ts';

function readVoiceAgentsEnv(): {
  orgId: string;
  workspaceId: string;
  agentId: string;
} {
  return {
    orgId: process.env.SARVAM_VOICE_ORG_ID?.trim() || '',
    workspaceId: process.env.SARVAM_VOICE_WORKSPACE_ID?.trim() || '',
    agentId: process.env.SARVAM_VOICE_AGENT_ID?.trim() || '',
  };
}

export function getVoiceAgentsConfigSummary(): VoiceAgentHealthSummary {
  const { orgId, workspaceId, agentId } = readVoiceAgentsEnv();
  return {
    orgConfigured: Boolean(orgId),
    workspaceConfigured: Boolean(workspaceId),
    agentIdConfigured: Boolean(agentId),
    endpointBase: SARVAM_APPS_ORIGIN,
  };
}

function requireVoiceIds(): { orgId: string; workspaceId: string } {
  const { orgId, workspaceId } = readVoiceAgentsEnv();
  if (!orgId || !workspaceId) {
    throw new SarvamApiError(
      'Voice Agents require SARVAM_VOICE_ORG_ID and SARVAM_VOICE_WORKSPACE_ID.',
      503,
      'VOICE_AGENTS_SETUP_REQUIRED',
      'not_configured'
    );
  }
  return { orgId, workspaceId };
}

/**
 * Lists Voice Agent apps/deployments on `apps.sarvam.ai` under the configured org & workspace.
 */
export async function listVoiceAgentDeployments(): Promise<Record<string, unknown>> {
  const { orgId, workspaceId } = requireVoiceIds();
  const url = buildVoiceAgentsUrl('app-authoring', orgId, workspaceId, 'apps');
  const response = await requestSarvamApi({
    productId: 'voice_agents',
    hostGroup: 'apps',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

/**
 * Reads Voice Agent analytics summary for the configured org & workspace.
 */
export async function getVoiceAgentAnalytics(): Promise<Record<string, unknown>> {
  const { orgId, workspaceId } = requireVoiceIds();
  const url = buildVoiceAgentsUrl('analytics', orgId, workspaceId, 'summary');
  const response = await requestSarvamApi({
    productId: 'voice_agents',
    hostGroup: 'apps',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}
