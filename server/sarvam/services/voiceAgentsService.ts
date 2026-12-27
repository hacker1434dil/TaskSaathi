import {
  buildVoiceAgentRuntimeUrl,
  buildVoiceAgentsUrl,
  SARVAM_APPS_ORIGIN,
  validateSarvamVoiceWsUrl,
} from '../../../src/lib/sarvamConfig.ts';
import { getDeploymentModeAssessment } from '../deploymentMode.ts';
import { getEnvSecret } from '../env.ts';
import { getSarvamApiKey, requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { VoiceAgentHealthSummary, VoiceAgentSessionConfigResponse } from '../types.ts';

export const VOICE_AGENTS_SECURITY_ADVISORY = 'GHSA-w5fc-gj3h-26rx' as const;
export const VOICE_SESSION_MAX_DURATION_SEC = 300;
export const VOICE_ALLOWED_SAMPLE_RATES = [16000] as const;

interface ActiveVoiceSessionLease {
  startedAtMs: number;
  expiresAtMs: number;
}

const activeVoiceSessionsByUid = new Map<string, ActiveVoiceSessionLease>();

function pruneExpiredVoiceLeases(now = Date.now()): void {
  for (const [uid, lease] of activeVoiceSessionsByUid.entries()) {
    if (lease.expiresAtMs <= now) {
      activeVoiceSessionsByUid.delete(uid);
    }
  }
}

export function releaseVoiceAgentSessionLease(ownerUid: string): void {
  if (!ownerUid) return;
  activeVoiceSessionsByUid.delete(ownerUid);
}

export function resetVoiceAgentSessionLeasesForTests(): void {
  activeVoiceSessionsByUid.clear();
}

export function getActiveVoiceSessionCount(): number {
  pruneExpiredVoiceLeases();
  return activeVoiceSessionsByUid.size;
}

export interface VoiceAgentsFeatureStatus {
  enabled: boolean;
  disabledReason: string | null;
  explicitOverride: 'true' | 'false' | null;
}

/**
 * Evaluates the `VOICE_AGENTS_ENABLED` kill-switch / feature flag.
 *
 * Security policy (GHSA-w5fc-gj3h-26rx — HIGH severity, no upstream fix in `speaker@0.5.5`):
 * - `VOICE_AGENTS_ENABLED=false` always disables live Voice Agents.
 * - Unset in `production` mode defaults to **disabled** until an upstream vendor fix
 *   or verified replacement is available.
 * - Unset in `demo` mode allows controlled browser-only testing (where the Node.js native
 *   `speaker` addon is never loaded) once required server env vars are configured.
 * - `VOICE_AGENTS_ENABLED=true` explicitly opts in (including production override at operator risk).
 */
export function getVoiceAgentsFeatureStatus(): VoiceAgentsFeatureStatus {
  const raw = process.env.VOICE_AGENTS_ENABLED?.trim().toLowerCase() ?? '';
  if (raw === 'false' || raw === '0' || raw === 'off' || raw === 'disabled') {
    return {
      enabled: false,
      explicitOverride: 'false',
      disabledReason: `Live Voice Agents disabled by VOICE_AGENTS_ENABLED=false (mitigating ${VOICE_AGENTS_SECURITY_ADVISORY} while no upstream patch exists). Safe Task Actions and all other Sarvam integrations remain available.`,
    };
  }
  if (raw === 'true' || raw === '1' || raw === 'on' || raw === 'enabled') {
    return {
      enabled: true,
      explicitOverride: 'true',
      disabledReason: null,
    };
  }

  const deployment = getDeploymentModeAssessment();
  if (deployment.mode === 'production') {
    return {
      enabled: false,
      explicitOverride: null,
      disabledReason: `Live Voice Agents are disabled by default in production mode due to unresolved upstream advisory ${VOICE_AGENTS_SECURITY_ADVISORY} (transitive optional dependency speaker@0.5.5 has no fix available). Safe Task Actions and all other Sarvam integrations remain available.`,
    };
  }

  return {
    enabled: true,
    explicitOverride: null,
    disabledReason: null,
  };
}

function readVoiceAgentsEnv(): {
  apiKey: string;
  orgId: string;
  workspaceId: string;
  agentId: string;
} {
  return {
    apiKey: getSarvamApiKey(),
    orgId: getEnvSecret('SARVAM_VOICE_ORG_ID'),
    workspaceId: getEnvSecret('SARVAM_VOICE_WORKSPACE_ID'),
    agentId: getEnvSecret('SARVAM_VOICE_AGENT_ID'),
  };
}

export function getVoiceAgentsConfigSummary(): VoiceAgentHealthSummary {
  const { apiKey, orgId, workspaceId, agentId } = readVoiceAgentsEnv();
  const feature = getVoiceAgentsFeatureStatus();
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
    ready: feature.enabled && missingEnvVars.length === 0,
    missingEnvVars,
    endpointBase: SARVAM_APPS_ORIGIN,
  };
}

/**
 * Returns non-secret runtime configuration for `@sarvam/voice-agents-sdk/browser`.
 * NEVER returns `SARVAM_API_KEY`. When disabled or any required secret/ID is missing,
 * returns honest status without exposing tenant IDs.
 */
export function getVoiceAgentSessionConfig(): VoiceAgentSessionConfigResponse {
  const env = readVoiceAgentsEnv();
  const feature = getVoiceAgentsFeatureStatus();
  const summary = getVoiceAgentsConfigSummary();
  const missing = summary.missingEnvVars ?? [];
  const configured = missing.length === 0;
  const ready = feature.enabled && configured;

  return {
    ready,
    setupRequired: !configured,
    featureEnabled: feature.enabled,
    featureDisabledReason: feature.disabledReason,
    securityAdvisory: VOICE_AGENTS_SECURITY_ADVISORY,
    maxSessionDurationSec: VOICE_SESSION_MAX_DURATION_SEC,
    allowedSampleRates: [...VOICE_ALLOWED_SAMPLE_RATES],
    missingEnvVars: missing,
    runtimeProxyBaseUrl: '/api/agents/voice/runtime/',
    orgId: ready ? env.orgId : null,
    workspaceId: ready ? env.workspaceId : null,
    appId: ready ? env.agentId : null,
    embedPackage: '@sarvam/voice-agents-embed',
    embedDocsUrl: 'https://docs.sarvam.ai/voice-agents/deploy/deploy-with-code',
  };
}

function requireVoiceFeatureEnabled(): void {
  const feature = getVoiceAgentsFeatureStatus();
  if (!feature.enabled) {
    throw new SarvamApiError(
      feature.disabledReason ||
        `Live Voice Agents are disabled (${VOICE_AGENTS_SECURITY_ADVISORY}).`,
      503,
      'VOICE_AGENTS_DISABLED',
      'not_configured'
    );
  }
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
 * Enforces the feature flag kill-switch, configured tenant IDs, per-UID single
 * active session limit (preventing unnecessary parallel sessions), and validates
 * that the returned WebSocket URL is `wss://` on a trusted Sarvam domain.
 */
export async function requestVoiceAgentSignedWsUrl(params: {
  orgId: string;
  workspaceId: string;
  appId: string;
  ownerUid?: string;
  interactionType?: 'call' | 'text';
  version?: number;
}): Promise<{ url: string; reference_id: string }> {
  requireVoiceFeatureEnabled();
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

  const leaseOwner = params.ownerUid?.trim() || '';
  if (leaseOwner) {
    const now = Date.now();
    pruneExpiredVoiceLeases(now);
    const existing = activeVoiceSessionsByUid.get(leaseOwner);
    if (existing && existing.expiresAtMs > now) {
      throw new SarvamApiError(
        'An active Voice Agent session is already open for this account. End the current call before starting another.',
        429,
        'VOICE_SESSION_ALREADY_ACTIVE',
        'rate_limited'
      );
    }
    // Reserve lease before upstream call to prevent concurrent race conditions.
    activeVoiceSessionsByUid.set(leaseOwner, {
      startedAtMs: now,
      expiresAtMs: now + VOICE_SESSION_MAX_DURATION_SEC * 1000,
    });
  }

  try {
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
  } catch (err) {
    if (leaseOwner) {
      activeVoiceSessionsByUid.delete(leaseOwner);
    }
    throw err;
  }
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
