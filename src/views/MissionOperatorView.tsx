import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CalendarClock,
  Check,
  ExternalLink,
  ListChecks,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  buildAgentContextSnapshot,
  createOperatorSchedule,
  createOperatorSession,
  executeAgentTool,
  fetchAgentProposals,
  fetchManagedAgentStatus,
  fetchOperatorSchedules,
  fetchOperatorSessionDetail,
  fetchOperatorSessions,
  resolveAgentProposal,
  resolveOperatorApproval,
  runOperatorTurn,
  triggerOperatorSchedule,
} from '../lib/agentApi';
import { todayDateKey } from '../lib/dates';
import type {
  AgentProposal,
  DocumentSourceRecord,
  FocusSessionItem,
  KnowledgeChunkRecord,
  ManagedAgentStatus,
  OperatorApprovalItem,
  OperatorScheduleItem,
  OperatorSessionItem,
  TaskItem,
  UserPreferences,
} from '../types';

const OPERATOR_WORKFLOWS = [
  {
    id: 'weekly_review' as const,
    title: 'Weekly Action Plan',
    description: 'Review unfinished missions, deadlines, and working hours to prepare a 7-day plan.',
    prompt:
      'Review my pending tasks, overdue missions, and upcoming deadlines. Spot scheduling conflicts and prepare a realistic weekly action plan with clear explanations. Do not assume permission to modify anything—list every proposed change for my approval.',
  },
  {
    id: 'conflict_audit' as const,
    title: 'Conflict & Deadline Audit',
    description: 'Detect overloaded days, colliding due dates, and high-risk assignments.',
    prompt:
      'Audit my upcoming deadlines and identify overloaded days or schedule conflicts inside my working window. Explain why each item needs attention and suggest concrete adjustments for approval.',
  },
  {
    id: 'two_hour_triage' as const,
    title: '2-Hour Emergency Triage',
    description: 'Choose the highest-leverage work when today has limited time.',
    prompt:
      'I only have two hours available today. Rank my pending missions, explain what to execute first vs defer, and propose an exact time-blocked 2-hour schedule.',
  },
  {
    id: 'doc_to_week' as const,
    title: 'Document-to-Week Review',
    description: 'Align pending study tasks against deadlines and focus history.',
    prompt:
      'Inspect my current progress summary, pending study tasks, and upcoming exam/assignment deadlines. Recommend a sustainable pacing strategy with short breaks.',
  },
];

interface MissionOperatorViewProps {
  tasks: TaskItem[];
  documents: DocumentSourceRecord[];
  knowledgeChunks: KnowledgeChunkRecord[];
  focusSessions: FocusSessionItem[];
  preferences: UserPreferences;
  isDemoMode: boolean;
  onApproveProposal: (proposal: AgentProposal) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function MissionOperatorView({
  tasks,
  documents,
  knowledgeChunks,
  focusSessions,
  preferences,
  isDemoMode,
  onApproveProposal,
  onToast,
}: MissionOperatorViewProps) {
  const [status, setStatus] = useState<ManagedAgentStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [sessions, setSessions] = useState<OperatorSessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Array<{ role: string; text: string }>>([]);
  const [events, setEvents] = useState<Array<{ type: string; summary: string }>>([]);
  const [heldApprovals, setHeldApprovals] = useState<OperatorApprovalItem[]>([]);
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [schedules, setSchedules] = useState<OperatorScheduleItem[]>([]);

  const [promptInput, setPromptInput] = useState('');
  const [runningTurn, setRunningTurn] = useState(false);
  const [creatingSession, setCreatingSession] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  // Schedule form
  const [showScheduleForm, setShowScheduleForm] = useState(false);
  const [schedName, setSchedName] = useState('Weekday Morning Mission Audit');
  const [schedCron, setSchedCron] = useState('0 9 * * 1-5');
  const [schedTimezone, setSchedTimezone] = useState('Asia/Kolkata');
  const [schedOverlap, setSchedOverlap] = useState<'skip' | 'buffer_one' | 'allow'>('skip');
  const [schedPrompt, setSchedPrompt] = useState(
    'Review today’s pending missions and upcoming deadlines, flag risks, and propose a prioritized schedule.'
  );
  const [creatingSchedule, setCreatingSchedule] = useState(false);

  const contextSnapshot = useMemo(
    () =>
      buildAgentContextSnapshot({
        todayDateKey: todayDateKey(),
        preferences,
        tasks,
        documents,
        knowledgeChunks,
        focusSessions,
      }),
    [preferences, tasks, documents, knowledgeChunks, focusSessions]
  );

  const refreshAll = useCallback(async () => {
    if (isDemoMode) return;
    setLoading(true);
    setError('');
    try {
      const [st, propList] = await Promise.all([
        fetchManagedAgentStatus(),
        fetchAgentProposals().catch(() => [] as AgentProposal[]),
      ]);
      setStatus(st);
      setProposals(propList);

      if (st.ready) {
        const [sessList, schedList] = await Promise.all([
          fetchOperatorSessions(20).catch(() => [] as OperatorSessionItem[]),
          fetchOperatorSchedules().catch(() => [] as OperatorScheduleItem[]),
        ]);
        setSessions(sessList);
        setSchedules(schedList);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach Mission Operator backend.');
    } finally {
      setLoading(false);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const selectSession = useCallback(async (sessionId: string) => {
    setActiveSessionId(sessionId);
    setError('');
    try {
      const detail = await fetchOperatorSessionDetail(sessionId);
      const formatted = detail.messages.map((m) => ({
        role: typeof m.role === 'string' ? m.role : 'assistant',
        text:
          typeof m.content === 'string'
            ? m.content
            : typeof m.text === 'string'
              ? m.text
              : JSON.stringify(m.content ?? m),
      }));
      setMessages(formatted);
      setHeldApprovals(detail.approvals);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load session history.');
    }
  }, []);

  const launchWorkflow = async (
    workflow: 'weekly_review' | 'conflict_audit' | 'two_hour_triage' | 'doc_to_week',
    title: string,
    prompt: string
  ) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to run Mission Operator workflows.');
      return;
    }
    if (!status?.ready) {
      setError('Configure SARVAM_API_KEY and SARVAM_MANAGED_AGENT_ID first.');
      return;
    }

    setCreatingSession(true);
    setError('');
    try {
      const session = await createOperatorSession({ title, workflow });
      setSessions((prev) => [session, ...prev]);
      setActiveSessionId(session.id);
      setMessages([{ role: 'user', text: prompt }]);
      setEvents([]);
      setHeldApprovals([]);
      setRunningTurn(true);

      const turn = await runOperatorTurn({
        conversationId: session.id,
        prompt,
        context: contextSnapshot,
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text:
            turn.assistantText ||
            (turn.status === 'awaiting_approval'
              ? 'Workflow paused awaiting your approval in the Approvals Inbox.'
              : 'Operator turn completed.'),
        },
      ]);
      setEvents(turn.events);
      if (turn.pendingApprovals.length > 0) {
        await selectSession(session.id);
      }
      onToast('success', `Mission Operator completed "${title}".`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mission Operator workflow failed.';
      setError(msg);
      onToast('error', msg);
    } finally {
      setCreatingSession(false);
      setRunningTurn(false);
    }
  };

  const handleSendTurn = async () => {
    const text = promptInput.trim();
    if (!text || !activeSessionId || !status?.ready) return;
    setPromptInput('');
    setRunningTurn(true);
    setError('');
    setMessages((prev) => [...prev, { role: 'user', text }]);
    try {
      const turn = await runOperatorTurn({
        conversationId: activeSessionId,
        prompt: text,
        context: contextSnapshot,
      });
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: turn.assistantText || 'Completed.' },
      ]);
      setEvents(turn.events);
      if (turn.pendingApprovals.length > 0) {
        await selectSession(activeSessionId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Turn failed or timed out.';
      setError(msg);
      onToast('error', msg);
    } finally {
      setRunningTurn(false);
    }
  };

  const handleHeldApproval = async (approvalId: string, decision: 'approve' | 'deny') => {
    setResolvingId(approvalId);
    try {
      await resolveOperatorApproval({ approvalId, decision });
      setHeldApprovals((prev) =>
        prev.map((a) =>
          a.id === approvalId
            ? { ...a, status: decision === 'approve' ? 'approved' : 'denied' }
            : a
        )
      );
      onToast('success', decision === 'approve' ? 'Approval granted.' : 'Tool call denied.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not submit approval decision.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleProposalDecision = async (proposal: AgentProposal, decision: 'approve' | 'reject') => {
    setResolvingId(proposal.id);
    try {
      const updated = await resolveAgentProposal(proposal.id, decision);
      if (decision === 'approve') {
        await onApproveProposal(updated);
      }
      setProposals((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onToast(
        decision === 'approve' ? 'success' : 'info',
        decision === 'approve' ? 'Proposed change saved.' : 'Proposal rejected.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update proposal.');
    } finally {
      setResolvingId(null);
    }
  };

  const handleGenerateLocalDraftPlan = async () => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to generate a daily schedule proposal.');
      return;
    }
    setRunningTurn(true);
    setError('');
    try {
      const res = await executeAgentTool({
        toolName: 'generateDailyPlan',
        args: { goal: 'Prepare a realistic daily action plan with breaks.' },
        context: contextSnapshot,
      });
      if (res.proposal) {
        setProposals((prev) => [res.proposal!, ...prev]);
        onToast('info', 'Schedule proposal added to your Approvals Inbox.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not draft plan.');
    } finally {
      setRunningTurn(false);
    }
  };

  const handleCreateSchedule = async () => {
    setCreatingSchedule(true);
    setError('');
    try {
      await createOperatorSchedule({
        name: schedName.trim(),
        cronExpression: schedCron.trim(),
        timezone: schedTimezone.trim() || 'Asia/Kolkata',
        promptTemplate: schedPrompt.trim(),
        overlapPolicy: schedOverlap,
        maxRuntimeSec: 300,
      });
      setShowScheduleForm(false);
      onToast('success', 'Recurring Managed Agent schedule created.');
      const schedList = await fetchOperatorSchedules().catch(() => [] as OperatorScheduleItem[]);
      setSchedules(schedList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create schedule.');
    } finally {
      setCreatingSchedule(false);
    }
  };

  const pendingProposals = proposals.filter((p) => p.status === 'pending');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500/15 text-violet-700 dark:text-violet-300">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
                Mission Operator
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Multi-step planning console powered by Sarvam Managed Agents / CoWork — distinct from Talk Mode.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`rounded-md px-2.5 py-1 text-xs font-medium ${
              status?.ready
                ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
            }`}
          >
            {loading ? 'Checking...' : status?.ready ? 'CoWork Ready' : 'Setup Required'}
          </span>
          <button
            type="button"
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Honest Setup Required Banner */}
      {!loading && !isDemoMode && status && !status.ready && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-4 text-xs text-slate-900 dark:text-slate-100">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="space-y-2">
              <p className="text-sm font-semibold">Mission Operator (Managed Agents) — Setup Required</p>
              <p className="text-slate-500 dark:text-slate-400">
                This console connects exclusively through your server to <code>{status.endpointBase}</code> using <code>Authorization: Bearer</code> + <code>X-Panja-Origin: managed_agents</code>. Set these server environment variables in <strong>Settings → Secrets</strong>:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {status.missingEnvVars.map((envVar) => (
                  <code
                    key={envVar}
                    className="rounded border border-amber-500/30 bg-white dark:bg-slate-900 px-2 py-0.5 font-mono text-[11px]"
                  >
                    {envVar}
                  </code>
                ))}
              </div>
              <a
                href={status.docsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-violet-700 dark:text-violet-300 hover:underline"
              >
                Open Managed Agents Docs <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/8 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Guided Workflows */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {OPERATOR_WORKFLOWS.map((wf) => (
          <button
            key={wf.id}
            type="button"
            disabled={!status?.ready || creatingSession || runningTurn || isDemoMode}
            onClick={() => void launchWorkflow(wf.id, wf.title, wf.prompt)}
            className="flex flex-col items-start rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-left transition hover:border-violet-600 disabled:cursor-not-allowed disabled:opacity-55"
          >
            <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4 text-violet-700 dark:text-violet-300" />
              {wf.title}
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{wf.description}</p>
          </button>
        ))}
      </div>

      {/* Main 3-Column Operator Workspace */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Session History */}
        <div className="space-y-4 lg:col-span-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Session History
            </h2>
            {sessions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No Managed Agent sessions yet. Launch a workflow above once configured.
              </p>
            ) : (
              <div className="space-y-2">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void selectSession(s.id)}
                    className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                      activeSessionId === s.id
                        ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 hover:border-violet-400 dark:border-violet-600'
                    }`}
                  >
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">{s.title}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{s.status}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs space-y-2">
            <h3 className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="h-4 w-4 text-emerald-600" /> Tool Safety Policies
            </h3>
            <ul className="space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <li>• <strong>Read-only:</strong> today’s tasks, deadlines, docs, progress</li>
              <li>• <strong>Confirmation required:</strong> create tasks, reschedule, daily plans</li>
              <li>• <strong>Never allowed:</strong> direct Firestore access or cross-user reads</li>
            </ul>
            <button
              type="button"
              disabled={runningTurn || isDemoMode}
              onClick={() => void handleGenerateLocalDraftPlan()}
              className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium hover:border-violet-600 disabled:opacity-50"
            >
              <ListChecks className="h-3.5 w-3.5" /> Draft Plan for Approval
            </button>
          </div>
        </div>

        {/* Center Reasoning & Messages Console */}
        <div className="space-y-4 lg:col-span-6">
          <div className="flex min-h-[380px] flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="mb-3 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {activeSessionId ? `Session ${activeSessionId.slice(0, 12)}` : 'Operator Console'}
              </h2>
              {runningTurn && (
                <span className="inline-flex items-center gap-1.5 text-xs text-violet-700 dark:text-violet-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running step...
                </span>
              )}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto pr-1">
              {messages.length === 0 ? (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                  Pick a guided workflow above to start a multi-step Managed Agent session.
                </div>
              ) : (
                messages.map((m, idx) => (
                  <div
                    key={`${idx}-${m.role}`}
                    className={`rounded-lg px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'ml-8 bg-violet-500/15 text-slate-900 dark:text-slate-100'
                        : 'mr-6 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <p className="mb-1 text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                      {m.role}
                    </p>
                    <p className="whitespace-pre-wrap">{m.text}</p>
                  </div>
                ))
              )}

              {events.length > 0 && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 p-3">
                  <p className="mb-1.5 text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                    Execution Trace
                  </p>
                  <div className="space-y-1">
                    {events.map((evt, i) => (
                      <p key={i} className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        [{evt.type}] {evt.summary}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-3 flex gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <input
                type="text"
                disabled={!activeSessionId || !status?.ready || runningTurn}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSendTurn();
                }}
                placeholder={
                  activeSessionId
                    ? 'Ask a follow-up or refine the weekly plan...'
                    : 'Launch a workflow above first'
                }
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs focus:border-violet-600 focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                disabled={!activeSessionId || !promptInput.trim() || !status?.ready || runningTurn}
                onClick={() => void handleSendTurn()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> Send
              </button>
            </div>
          </div>
        </div>

        {/* Right: Approvals Inbox & Recurring Schedules */}
        <div className="space-y-4 lg:col-span-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <ShieldAlert className="h-3.5 w-3.5 text-amber-600" />
              Approvals Inbox ({heldApprovals.filter((a) => a.status === 'pending').length + pendingProposals.length})
            </h2>

            {heldApprovals.filter((a) => a.status === 'pending').length === 0 &&
            pendingProposals.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No pending approvals.</p>
            ) : (
              <div className="space-y-2.5">
                {pendingProposals.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-lg border border-amber-500/30 bg-amber-500/6 p-2.5 text-xs space-y-1.5"
                  >
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{p.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{p.summary}</p>
                    <div className="flex gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={resolvingId === p.id}
                        onClick={() => void handleProposalDecision(p, 'approve')}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white"
                      >
                        <Check className="h-3 w-3" /> Approve
                      </button>
                      <button
                        type="button"
                        disabled={resolvingId === p.id}
                        onClick={() => void handleProposalDecision(p, 'reject')}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-800 px-2 py-1 text-[11px]"
                      >
                        <X className="h-3 w-3" /> Reject
                      </button>
                    </div>
                  </div>
                ))}

                {heldApprovals
                  .filter((a) => a.status === 'pending')
                  .map((a) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-2.5 text-xs space-y-1.5"
                    >
                      <p className="font-mono text-[11px] font-semibold">{a.toolName}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">{a.reason}</p>
                      <pre className="max-h-24 overflow-auto rounded bg-white dark:bg-slate-900 p-1.5 text-[10px]">
                        {a.argumentsPreview}
                      </pre>
                      <div className="flex gap-1.5 pt-1">
                        <button
                          type="button"
                          disabled={resolvingId === a.id}
                          onClick={() => void handleHeldApproval(a.id, 'approve')}
                          className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={resolvingId === a.id}
                          onClick={() => void handleHeldApproval(a.id, 'deny')}
                          className="rounded border border-slate-200 dark:border-slate-800 px-2 py-1 text-[11px]"
                        >
                          Deny
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <CalendarClock className="h-3.5 w-3.5" /> Recurring Schedules
              </h2>
              <button
                type="button"
                disabled={!status?.ready}
                onClick={() => setShowScheduleForm((v) => !v)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-800 px-2 py-0.5 text-[11px] disabled:opacity-50"
              >
                <Plus className="h-3 w-3" /> New
              </button>
            </div>

            {showScheduleForm && (
              <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-2.5 text-xs">
                <input
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                  placeholder="Schedule name"
                  className="w-full rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={schedCron}
                    onChange={(e) => setSchedCron(e.target.value)}
                    placeholder="0 9 * * 1-5"
                    className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1 font-mono text-[11px]"
                  />
                  <input
                    value={schedTimezone}
                    onChange={(e) => setSchedTimezone(e.target.value)}
                    placeholder="Asia/Kolkata"
                    className="rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                  />
                </div>
                <select
                  value={schedOverlap}
                  onChange={(e) => setSchedOverlap(e.target.value as 'skip' | 'buffer_one' | 'allow')}
                  className="w-full rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                >
                  <option value="skip">Overlap: Skip</option>
                  <option value="buffer_one">Overlap: Buffer One</option>
                  <option value="allow">Overlap: Allow</option>
                </select>
                <textarea
                  value={schedPrompt}
                  onChange={(e) => setSchedPrompt(e.target.value)}
                  rows={2}
                  className="w-full rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 py-1 text-[11px]"
                />
                <button
                  type="button"
                  disabled={creatingSchedule}
                  onClick={() => void handleCreateSchedule()}
                  className="w-full rounded bg-violet-700 py-1.5 text-[11px] font-medium text-white"
                >
                  {creatingSchedule ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            )}

            {schedules.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No recurring schedules configured.</p>
            ) : (
              <div className="space-y-2">
                {schedules.map((sc) => (
                  <div
                    key={sc.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-2.5 text-xs"
                  >
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{sc.name}</p>
                    <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {sc.cronExpression} · {sc.timezone} · {sc.overlapPolicy}
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        void triggerOperatorSchedule(sc.id)
                          .then(() => onToast('success', 'Schedule triggered.'))
                          .catch(() => onToast('error', 'Failed to trigger schedule.'))
                      }
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 dark:text-violet-300 hover:underline"
                    >
                      <Play className="h-3 w-3" /> Trigger now
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
