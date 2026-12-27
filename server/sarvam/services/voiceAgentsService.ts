import {
  buildVoiceAgentRuntimeUrl,
  buildVoiceAgentsUrl,
  SARVAM_APPS_ORIGIN,
  validateSarvamVoiceWsUrl,
} from '../../../src/lib/sarvamConfig.ts';
import { getSarvamApiKey, requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { VoiceAgentHealthSummary, VoiceAgentSessionConfigResponse } from '../types.ts';

function readVoiceAgentsEnv(): {
  apiKey: string;
  orgId: string;
  workspaceId: string;
  agentId: string;
} {
  return {
    apiKey: getSarvamApiKey(),
    orgId: process.env.SARVAM_VOICE_ORG_ID?.trim() || '',
    workspaceId: process.env.SARVAM_VOICE_WORKSPACE_ID?.trim() || '',
    agentId: process.env.SARVAM_VOICE_AGENT_ID?.trim() || '',
  };
}

export function getVoiceAgentsConfigSummary(): VoiceAgentHealthSummary {
  const { apiKey, orgId, workspaceId, agentId } = readVoiceAgentsEnv();
  const missingEnvVars: string[] = [];
  if (!apiKey) missingEnvVars.push('SARVAM_API_KEY');
  if (!orgId) missingEnvVars.push('SARVAM_VOICE_ORG_ID');
  if (!workspaceId) missingEnvVars.push('SARVAM_VOICE_WORKSPACE_ID');
  if (!agentId) missingEnvVars.push('SARVAM_VOICE_AGENT_ID');

  return {
    orgConfigured: Boolean(orgId),
    workspaceConfigured: Boolean(workspaceId),
    agentIdConfigured: Boolean(agentId),
    apiKeyConfigured: Boolean(apiKey),
    ready: missingEnvVars.length === 0,
    missingEnvVars,
    endpointBase: SARVAM_APPS_ORIGIN,
  };
}

/**
 * Returns non-secret runtime configuration for `@sarvam/voice-agents-sdk/browser`.
 * NEVER returns `SARVAM_API_KEY`. When any required secret/ID is missing, returns
 * `setupRequired: true` honestly.
 */
export function getVoiceAgentSessionConfig(): VoiceAgentSessionConfigResponse {
  const env = readVoiceAgentsEnv();
  const summary = getVoiceAgentsConfigSummary();
  const missing = summary.missingEnvVars ?? [];
  const ready = missing.length === 0;

  return {
    ready,
    setupRequired: !ready,
    missingEnvVars: missing,
    runtimeProxyBaseUrl: '/api/agents/voice/runtime/',
    orgId: ready ? env.orgId : null,
    workspaceId: ready ? env.workspaceId : null,
    appId: ready ? env.agentId : null,
    embedPackage: '@sarvam/voice-agents-embed',
    embedDocsUrl: 'https://docs.sarvam.ai/voice-agents/deploy/deploy-with-code',
  };
}

function requireVoiceIds(): { orgId: string; workspaceId: string; agentId: string } {
  const { apiKey, orgId, workspaceId, agentId } = readVoiceAgentsEnv();
  if (!apiKey || !orgId || !workspaceId || !agentId) {
    throw new SarvamApiError(
      'Voice Agents require SARVAM_API_KEY, SARVAM_VOICE_ORG_ID, SARVAM_VOICE_WORKSPACE_ID, and SARVAM_VOICE_AGENT_ID on the server.',
      503,
      'VOICE_AGENTS_SETUP_REQUIRED',
      'not_configured'
    );
  }
  return { orgId, workspaceId, agentId };
}

/**
 * Server-side proxy for `@sarvam/voice-agents-sdk`'s signed WebSocket URL request.
 * Enforces that requested org/workspace/app strictly match the server's configured IDs
 * so callers cannot probe arbitrary Sarvam tenants, and validates that the returned
 * WebSocket URL is `wss://` on a trusted Sarvam domain.
 */
export async function requestVoiceAgentSignedWsUrl(params: {
  orgId: string;
  workspaceId: string;
  appId: string;
  interactionType?: 'call' | 'text';
  version?: number;
}): Promise<{ url: string; reference_id: string }> {
  const configured = requireVoiceIds();

  if (
    params.orgId !== configured.orgId ||
    params.workspaceId !== configured.workspaceId ||
    params.appId !== configured.agentId
  ) {
    throw new SarvamApiError(
      'Requested Voice Agent identifier does not match the configured server agent.',
      403,
      'VOICE_AGENT_ID_MISMATCH',
      'auth_failed'
    );
  }

  const upstreamUrl = buildVoiceAgentRuntimeUrl(
    configured.orgId,
    configured.workspaceId,
    configured.agentId,
    {
      interactionType: params.interactionType,
      version: params.version,
    }
  );

  const response = await requestSarvamApi({
    productId: 'voice_agents',
    hostGroup: 'apps',
    url: upstreamUrl,
    method: 'GET',
    authMode: 'x_api_key',
    allowQuery: Boolean(params.interactionType || params.version),
    timeoutMs: 15_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    url?: unknown;
    reference_id?: unknown;
  };

  if (typeof data?.url !== 'string' || typeof data?.reference_id !== 'string' || !data.reference_id.trim()) {
    throw new SarvamApiError(
      'Voice Agent runtime returned an incomplete signed URL response.',
      502,
      'INVALID_VOICE_SESSION_RESPONSE',
      'invalid_response'
    );
  }

  const safeWsUrl = validateSarvamVoiceWsUrl(data.url).href;
  return {
    url: safeWsUrl,
    reference_id: data.reference_id,
  };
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
