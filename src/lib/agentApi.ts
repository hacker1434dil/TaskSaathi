import { getAuthHeaders as getAuthHeader } from './api';
import type {
  AgentProposal,
  AgentToolResult,
  DocumentSourceRecord,
  FocusSessionItem,
  KnowledgeChunkRecord,
  ManagedAgentStatus,
  OperatorApprovalItem,
  OperatorScheduleItem,
  OperatorSessionItem,
  SafeAgentToolName,
  TaskItem,
  UserPreferences,
  VoiceAgentStatus,
} from '../types';

export interface AgentContextSnapshot {
  todayDateKey: string;
  workdayStart: string;
  workdayEnd: string;
  preferredBreakMinutes: number;
  preferredLanguage: string;
  tasks: Array<{
    id: string;
    ownerId: string;
    title: string;
    description: string;
    priority: TaskItem['priority'];
    status: TaskItem['status'];
    category: TaskItem['category'];
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
    completedDateKey: string;
  }>;
  documents: Array<{
    id: string;
    ownerId: string;
    title: string;
    docType: string;
    subject: string;
    summary: string;
    pageCount: number;
  }>;
  knowledgeChunks: Array<{
    id: string;
    ownerId: string;
    sourceId: string;
    sourceTitle: string;
    sourceKind: KnowledgeChunkRecord['sourceKind'];
    pageNumber: number;
    text: string;
  }>;
  focusSessions: Array<{
    id: string;
    ownerId: string;
    mode: FocusSessionItem['mode'];
    completedMinutes: number;
    dateKey: string;
  }>;
}

export function buildAgentContextSnapshot(params: {
  todayDateKey: string;
  preferences: UserPreferences;
  tasks: TaskItem[];
  documents?: DocumentSourceRecord[];
  knowledgeChunks?: KnowledgeChunkRecord[];
  focusSessions: FocusSessionItem[];
}): AgentContextSnapshot {
  return {
    todayDateKey: params.todayDateKey,
    workdayStart: params.preferences.workdayStart || '09:00',
    workdayEnd: params.preferences.workdayEnd || '18:00',
    preferredBreakMinutes: params.preferences.preferredBreakMinutes || 10,
    preferredLanguage: params.preferences.preferredLanguage || 'en-IN',
    tasks: params.tasks.slice(0, 200).map((t) => ({
      id: t.id,
      ownerId: t.ownerId,
      title: t.title,
      description: t.description || '',
      priority: t.priority,
      status: t.status,
      category: t.category,
      dueDate: t.dueDate || '',
      dueTime: t.dueTime || '',
      estimatedMinutes: t.estimatedMinutes || 30,
      completedDateKey: t.completedDateKey || '',
    })),
    documents: (params.documents ?? []).slice(0, 60).map((d) => ({
      id: d.id,
      ownerId: d.ownerId,
      title: d.title,
      docType: d.docType,
      subject: d.subject || '',
      summary: (d.summary || '').slice(0, 800),
      pageCount: d.pageCount || 0,
    })),
    knowledgeChunks: (params.knowledgeChunks ?? []).slice(0, 250).map((c) => ({
      id: c.id,
      ownerId: c.ownerId,
      sourceId: c.sourceId,
      sourceTitle: c.sourceTitle,
      sourceKind: c.sourceKind,
      pageNumber: c.pageNumber || 1,
      text: (c.text || '').slice(0, 1200),
    })),
    focusSessions: params.focusSessions.slice(0, 200).map((s) => ({
      id: s.id,
      ownerId: s.ownerId,
      mode: s.mode,
      completedMinutes: s.completedMinutes || 0,
      dateKey: s.dateKey || '',
    })),
  };
}

export class AgentApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = 'AGENT_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function agentFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const authHeaders = await getAuthHeader();
  const headers: Record<string, string> = {
    ...authHeaders,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 50_000);
  try {
    const res = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = {};
      }
    }
    if (!res.ok) {
      const msg =
        typeof json.message === 'string'
          ? json.message
          : typeof json.error === 'string'
            ? json.error
            : `Request failed (HTTP ${res.status})`;
      const code = typeof json.error === 'string' ? json.error : 'AGENT_ERROR';
      throw new AgentApiError(msg, res.status, code);
    }
    return json as T;
  } catch (err) {
    if (err instanceof AgentApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AgentApiError('Agent request timed out. Please retry.', 504, 'TIMEOUT');
    }
    throw new AgentApiError('Unable to reach TaskSaathi backend.', 503, 'NETWORK_ERROR');
  } finally {
    window.clearTimeout(timer);
  }
}

// ---------- Talk Mode (Voice Agents) ----------

export async function fetchVoiceAgentStatus(): Promise<VoiceAgentStatus> {
  return agentFetch<VoiceAgentStatus>('/api/agents/voice/status');
}

export async function fetchVoiceRuntimeAuthHeaders(): Promise<Record<string, string>> {
  return getAuthHeader();
}

export async function notifyVoiceAgentSessionEnded(): Promise<void> {
  try {
    await agentFetch<{ ok: boolean }>('/api/agents/voice/session/end', {
      method: 'POST',
    });
  } catch {
    // Best-effort cleanup; server leases also expire automatically after max session duration.
  }
}

// ---------- Safe Task Actions (Shared Tools & Confirmation Proposals) ----------

export async function executeAgentTool(params: {
  toolName: SafeAgentToolName;
  args?: Record<string, unknown>;
  context: AgentContextSnapshot;
}): Promise<AgentToolResult> {
  return agentFetch<AgentToolResult>('/api/agents/tools/execute', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function fetchAgentProposals(): Promise<AgentProposal[]> {
  const res = await agentFetch<{ proposals: AgentProposal[] }>('/api/agents/proposals');
  return Array.isArray(res.proposals) ? res.proposals : [];
}

export async function resolveAgentProposal(
  proposalId: string,
  decision: 'approve' | 'reject'
): Promise<AgentProposal> {
  const res = await agentFetch<{ proposal: AgentProposal }>(
    `/api/agents/proposals/${encodeURIComponent(proposalId)}/resolve`,
    {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }
  );
  return res.proposal;
}

// ---------- Mission Operator (Managed Agents / CoWork) ----------

export async function fetchManagedAgentStatus(): Promise<ManagedAgentStatus> {
  return agentFetch<ManagedAgentStatus>('/api/agents/operator/status');
}

export async function fetchOperatorSessions(limit = 20): Promise<OperatorSessionItem[]> {
  const raw = await agentFetch<{
    conversations?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
  }>(`/api/agents/operator/sessions?limit=${encodeURIComponent(String(limit))}`);
  const list = Array.isArray(raw.conversations)
    ? raw.conversations
    : Array.isArray(raw.data)
      ? raw.data
      : [];
  return list
    .map((item) => {
      const id = typeof item.id === 'string' ? item.id : '';
      const meta = (item.metadata && typeof item.metadata === 'object'
        ? item.metadata
        : {}) as Record<string, unknown>;
      return {
        id,
        title:
          typeof meta.title === 'string'
            ? meta.title
            : typeof item.title === 'string'
              ? item.title
              : 'Mission Operator Session',
        createdAt:
          typeof item.created_at === 'string'
            ? item.created_at
            : new Date().toISOString(),
        status: typeof item.status === 'string' ? item.status : 'active',
        source: 'sarvam_managed_agent' as const,
        raw: item,
      };
    })
    .filter((s) => Boolean(s.id));
}

export async function createOperatorSession(params: {
  title: string;
  workflow: 'weekly_review' | 'conflict_audit' | 'two_hour_triage' | 'doc_to_week' | 'custom';
}): Promise<OperatorSessionItem> {
  const raw = await agentFetch<Record<string, unknown>>('/api/agents/operator/sessions', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return {
    id: typeof raw.id === 'string' ? raw.id : `sess_${Date.now()}`,
    title: params.title,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
    status: typeof raw.status === 'string' ? raw.status : 'active',
    source: 'sarvam_managed_agent',
    raw,
  };
}

export async function fetchOperatorSessionDetail(conversationId: string): Promise<{
  messages: Array<Record<string, unknown>>;
  approvals: OperatorApprovalItem[];
}> {
  const raw = await agentFetch<{
    messages?: { messages?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
    approvals?: { approvals?: Array<Record<string, unknown>>; data?: Array<Record<string, unknown>> };
  }>(`/api/agents/operator/sessions/${encodeURIComponent(conversationId)}`);

  const msgs = Array.isArray(raw.messages?.messages)
    ? raw.messages.messages
    : Array.isArray(raw.messages?.data)
      ? raw.messages.data
      : [];
  const rawApprovals = Array.isArray(raw.approvals?.approvals)
    ? raw.approvals.approvals
    : Array.isArray(raw.approvals?.data)
      ? raw.approvals.data
      : [];

  const approvals: OperatorApprovalItem[] = rawApprovals
    .map((a) => ({
      id: typeof a.id === 'string' ? a.id : '',
      conversationId,
      toolName: typeof a.tool_name === 'string' ? a.tool_name : 'external_tool',
      reason:
        typeof a.reason === 'string'
          ? a.reason
          : 'Held by Managed Agent tool policy awaiting your approval.',
      status: (a.status === 'approved' || a.status === 'edited' || a.status === 'denied'
        ? a.status
        : 'pending') as OperatorApprovalItem['status'],
      argumentsPreview: JSON.stringify(a.arguments ?? a.input ?? {}, null, 2).slice(0, 600),
      raw: a,
    }))
    .filter((a) => Boolean(a.id));

  return { messages: msgs, approvals };
}

export async function runOperatorTurn(params: {
  conversationId: string;
  prompt: string;
  context: AgentContextSnapshot;
}): Promise<{
  conversationId: string;
  responseId: string | null;
  status: string;
  assistantText: string;
  events: Array<{ type: string; summary: string }>;
  pendingApprovals: Array<Record<string, unknown>>;
}> {
  return agentFetch(`/api/agents/operator/sessions/${encodeURIComponent(params.conversationId)}/turns`, {
    method: 'POST',
    body: JSON.stringify({ prompt: params.prompt, context: params.context }),
  });
}

export async function resolveOperatorApproval(params: {
  approvalId: string;
  decision: 'approve' | 'edit' | 'deny';
  editedArguments?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  return agentFetch(
    `/api/agents/operator/approvals/${encodeURIComponent(params.approvalId)}`,
    {
      method: 'POST',
      body: JSON.stringify({
        decision: params.decision,
        ...(params.decision === 'edit' && params.editedArguments
          ? { editedArguments: params.editedArguments }
          : {}),
      }),
    }
  );
}

export async function fetchOperatorSchedules(): Promise<OperatorScheduleItem[]> {
  const raw = await agentFetch<{
    schedules?: Array<Record<string, unknown>>;
    data?: Array<Record<string, unknown>>;
  }>('/api/agents/operator/schedules');
  const list = Array.isArray(raw.schedules)
    ? raw.schedules
    : Array.isArray(raw.data)
      ? raw.data
      : [];
  return list
    .map((item) => ({
      id: typeof item.id === 'string' ? item.id : '',
      name: typeof item.name === 'string' ? item.name : 'Scheduled run',
      cronExpression: typeof item.schedule_spec === 'string' ? item.schedule_spec : '0 9 * * 1-5',
      timezone: typeof item.timezone === 'string' ? item.timezone : 'Asia/Kolkata',
      promptTemplate: typeof item.prompt_template === 'string' ? item.prompt_template : '',
      overlapPolicy: (item.overlap_policy === 'buffer_one' || item.overlap_policy === 'allow'
        ? item.overlap_policy
        : 'skip') as OperatorScheduleItem['overlapPolicy'],
      maxRuntimeSec: typeof item.max_runtime_sec === 'number' ? item.max_runtime_sec : 300,
      status: typeof item.status === 'string' ? item.status : 'active',
    }))
    .filter((s) => Boolean(s.id));
}

export async function createOperatorSchedule(params: {
  name: string;
  cronExpression: string;
  timezone: string;
  promptTemplate: string;
  overlapPolicy: 'skip' | 'buffer_one' | 'allow';
  maxRuntimeSec: number;
}): Promise<Record<string, unknown>> {
  return agentFetch('/api/agents/operator/schedules', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export async function triggerOperatorSchedule(cronId: string): Promise<Record<string, unknown>> {
  return agentFetch(`/api/agents/operator/schedules/${encodeURIComponent(cronId)}/trigger`, {
    method: 'POST',
  });
}
