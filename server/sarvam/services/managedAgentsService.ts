import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { ManagedAgentSummary } from '../types.ts';

function requireManagedAgentId(): string {
  const agentId = process.env.SARVAM_MANAGED_AGENT_ID?.trim() || '';
  if (!agentId) {
    throw new SarvamApiError(
      'Managed Agents require SARVAM_MANAGED_AGENT_ID to be configured on the server.',
      503,
      'MANAGED_AGENTS_SETUP_REQUIRED',
      'not_configured'
    );
  }
  return agentId;
}

/**
 * Managed Agents / CoWork programmatic REST API (`chat.sarvamclaw.sarvam.ai`).
 * Uses `Authorization: Bearer <SARVAM_API_KEY>` + `X-Panja-Origin: managed_agents`.
 */
export async function listManagedAgents(): Promise<ManagedAgentSummary[]> {
  requireManagedAgentId();
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsList,
    method: 'GET',
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    agents?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
  };
  const items = Array.isArray(data.agents)
    ? data.agents
    : Array.isArray(data.data)
      ? data.data
      : [];

  return items.map((raw) => ({
    id: typeof raw.id === 'string' ? raw.id : '',
    name: typeof raw.name === 'string' ? raw.name : 'Unnamed Agent',
    raw,
  }));
}

export async function listManagedAgentConversations(
  limit = 20
): Promise<Record<string, unknown>> {
  requireManagedAgentId();
  const boundedLimit = Math.max(1, Math.min(50, Math.floor(limit)));
  const url = `${SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsConversations}?limit=${boundedLimit}`;

  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'GET',
    allowQuery: true,
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: true,
  });

  return (await response.json()) as Record<string, unknown>;
}
