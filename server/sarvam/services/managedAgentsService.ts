import {
  buildManagedAgentUrl,
  sanitizeSarvamPathId,
  SARVAM_ECOSYSTEM_ENDPOINTS,
  SARVAM_MANAGED_AGENTS_ORIGIN,
} from '../../../src/lib/sarvamConfig.ts';
import { getEnvSecret } from '../env.ts';
import { getSarvamApiKey, requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type {
  ManagedAgentConfigSummary,
  ManagedAgentScheduleInput,
  ManagedAgentSummary,
  ManagedOperatorTurnResult,
} from '../types.ts';

function readManagedEnv(): { apiKey: string; agentId: string } {
  return {
    apiKey: getSarvamApiKey(),
    agentId: getEnvSecret('SARVAM_MANAGED_AGENT_ID'),
  };
}

export function getManagedAgentsConfigSummary(): ManagedAgentConfigSummary {
  const { apiKey, agentId } = readManagedEnv();
  const missingEnvVars: string[] = [];
  if (!apiKey) missingEnvVars.push('SARVAM_API_KEY');
  if (!agentId) missingEnvVars.push('SARVAM_MANAGED_AGENT_ID');

  return {
    ready: missingEnvVars.length === 0,
    setupRequired: missingEnvVars.length > 0,
    missingEnvVars,
    apiKeyConfigured: Boolean(apiKey),
    agentIdConfigured: Boolean(agentId),
    endpointBase: SARVAM_MANAGED_AGENTS_ORIGIN,
    docsUrl: 'https://docs.sarvam.ai/managed-agents/overview',
  };
}

function requireManagedAgentId(): string {
  const { apiKey, agentId } = readManagedEnv();
  if (!apiKey || !agentId) {
    throw new SarvamApiError(
      'Managed Agents require SARVAM_API_KEY and SARVAM_MANAGED_AGENT_ID to be configured on the server.',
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

export async function createManagedAgentSession(params: {
  ownerId: string;
  title?: string;
  workflow?: string;
  environmentType?: 'sarvam_hosted' | 'none';
}): Promise<Record<string, unknown>> {
  const agentId = requireManagedAgentId();
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsConversations,
    method: 'POST',
    authMode: 'bearer_managed_agents',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agent_id: agentId,
      environment: { type: params.environmentType ?? 'sarvam_hosted' },
      metadata: {
        app: 'tasksaathi',
        owner_id: params.ownerId,
        workflow: params.workflow ?? 'mission_operator',
        title: (params.title ?? 'Mission Operator Session').slice(0, 140),
      },
    }),
    timeoutMs: 25_000,
    retryTransient: false,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function getManagedAgentSessionMessages(
  conversationId: string
): Promise<Record<string, unknown>> {
  requireManagedAgentId();
  const safeId = sanitizeSarvamPathId(conversationId, 'conversationId');
  const url = buildManagedAgentUrl(`/v1/conversations/${safeId}/messages`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'GET',
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

function parseSseOrJsonTurnPayload(rawText: string): {
  assistantText: string;
  responseId: string | null;
  status: string;
  events: Array<{ type: string; summary: string }>;
  pendingApprovals: Array<Record<string, unknown>>;
  raw: Record<string, unknown>;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      assistantText: '',
      responseId: null,
      status: 'completed',
      events: [],
      pendingApprovals: [],
      raw: {},
    };
  }

  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      let text = '';
      if (typeof json.output_text === 'string') {
        text = json.output_text;
      } else if (Array.isArray(json.output)) {
        text = json.output
          .map((item) => {
            if (!item || typeof item !== 'object') return '';
            const rec = item as Record<string, unknown>;
            if (typeof rec.text === 'string') return rec.text;
            if (Array.isArray(rec.content)) {
              return rec.content
                .map((c) => (c && typeof c === 'object' && typeof (c as Record<string, unknown>).text === 'string'
                  ? (c as Record<string, string>).text
                  : ''))
                .join('');
            }
            return '';
          })
          .filter(Boolean)
          .join('\n');
      }
      const approvals = Array.isArray(json.pending_approvals)
        ? (json.pending_approvals as Array<Record<string, unknown>>)
        : [];
      return {
        assistantText: text.trim(),
        responseId: typeof json.id === 'string' ? json.id : null,
        status: typeof json.status === 'string' ? json.status : 'completed',
        events: [],
        pendingApprovals: approvals,
        raw: json,
      };
    } catch {
      // Fall through to SSE parsing
    }
  }

  const events: Array<{ type: string; summary: string }> = [];
  const pendingApprovals: Array<Record<string, unknown>> = [];
  let textBuffer = '';
  let responseId: string | null = null;
  let status = 'completed';

  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const evt = JSON.parse(payload) as Record<string, unknown>;
      const type = typeof evt.type === 'string' ? evt.type : 'event';
      if (typeof evt.response_id === 'string') responseId = evt.response_id;
      if (typeof evt.id === 'string' && !responseId) responseId = evt.id;
      if (type.includes('delta') && typeof evt.delta === 'string') {
        textBuffer += evt.delta;
      } else if (typeof evt.text === 'string' && !textBuffer) {
        textBuffer += evt.text;
      } else if (type.includes('approval')) {
        status = 'awaiting_approval';
        pendingApprovals.push(evt);
        events.push({ type, summary: 'Held action awaiting user approval' });
      } else if (events.length < 30) {
        events.push({
          type,
          summary: typeof evt.message === 'string' ? evt.message.slice(0, 140) : type,
        });
      }
    } catch {
      // Ignore malformed SSE chunk
    }
  }

  return {
    assistantText: textBuffer.trim(),
    responseId,
    status,
    events,
    pendingApprovals,
    raw: { streamEventCount: events.length },
  };
}

/**
 * Sends a structured Mission Operator turn to `POST /v1/responses` on Sarvam Managed Agents.
 * Context is strictly scoped to the authenticated user before calling.
 */
export async function runManagedAgentTurn(params: {
  ownerId: string;
  conversationId: string;
  prompt: string;
  scopedSummary: string;
}): Promise<ManagedOperatorTurnResult> {
  const agentId = requireManagedAgentId();
  const safeConversationId = sanitizeSarvamPathId(params.conversationId, 'conversationId');

  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsResponses,
    method: 'POST',
    authMode: 'bearer_managed_agents',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agent_id: agentId,
      conversation: safeConversationId,
      stream: false,
      input: [
        {
          role: 'user',
          content: [
            params.prompt,
            '',
            '--- Authenticated TaskSaathi Snapshot (Read-Only) ---',
            params.scopedSummary,
            'Rule: Never assume permission to edit or delete tasks. Propose changes clearly for user confirmation.',
          ].join('\n'),
        },
      ],
      metadata: {
        app: 'tasksaathi',
        owner_id: params.ownerId,
      },
    }),
    timeoutMs: 45_000,
    retryTransient: false,
  });

  const rawText = await response.text();
  const parsed = parseSseOrJsonTurnPayload(rawText);
  return {
    conversationId: safeConversationId,
    ...parsed,
  };
}

export async function listManagedAgentApprovals(
  conversationId: string
): Promise<Record<string, unknown>> {
  requireManagedAgentId();
  const safeId = sanitizeSarvamPathId(conversationId, 'conversationId');
  const url = buildManagedAgentUrl(`/v1/conversations/${safeId}/approvals`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'GET',
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function resolveManagedAgentApproval(params: {
  approvalId: string;
  decision: 'approve' | 'edit' | 'deny';
  editedArguments?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  requireManagedAgentId();
  const safeApprovalId = sanitizeSarvamPathId(params.approvalId, 'approvalId');
  const url = buildManagedAgentUrl(`/v1/approvals/${safeApprovalId}`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'POST',
    authMode: 'bearer_managed_agents',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      decision: params.decision,
      ...(params.decision === 'edit' && params.editedArguments
        ? { edited_arguments: params.editedArguments }
        : {}),
    }),
    timeoutMs: 20_000,
    retryTransient: false,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function listManagedAgentSchedules(): Promise<Record<string, unknown>> {
  const agentId = requireManagedAgentId();
  const safeAgentId = sanitizeSarvamPathId(agentId, 'agentId');
  const url = buildManagedAgentUrl(`/v2/agents/${safeAgentId}/schedules`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'GET',
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function createManagedAgentSchedule(
  input: ManagedAgentScheduleInput
): Promise<Record<string, unknown>> {
  const agentId = requireManagedAgentId();
  const safeAgentId = sanitizeSarvamPathId(agentId, 'agentId');
  const url = buildManagedAgentUrl(`/v2/agents/${safeAgentId}/schedules`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'POST',
    authMode: 'bearer_managed_agents',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      schedule_spec: input.cronExpression,
      timezone: input.timezone,
      prompt_template: input.promptTemplate,
      overlap_policy: input.overlapPolicy,
      max_runtime_sec: input.maxRuntimeSec,
    }),
    timeoutMs: 20_000,
    retryTransient: false,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function triggerManagedAgentCron(cronId: string): Promise<Record<string, unknown>> {
  requireManagedAgentId();
  const safeCronId = sanitizeSarvamPathId(cronId, 'cronId');
  const url = buildManagedAgentUrl(`/v1/crons/${safeCronId}/trigger`);
  const response = await requestSarvamApi({
    productId: 'managed_agents',
    hostGroup: 'managed_agents',
    url,
    method: 'POST',
    authMode: 'bearer_managed_agents',
    timeoutMs: 20_000,
    retryTransient: false,
  });
  return (await response.json()) as Record<string, unknown>;
}
