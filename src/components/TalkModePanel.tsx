import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react';
import {
  buildAgentContextSnapshot,
  executeAgentTool,
  fetchAgentProposals,
  fetchVoiceAgentStatus,
  fetchVoiceRuntimeAuthHeaders,
  notifyVoiceAgentSessionEnded,
  resolveAgentProposal,
} from '../lib/agentApi';
import {
  buildValidatedVoiceSessionConfig,
  isVoiceAgentsLiveEnabled,
  loadVoiceAgentSdk,
  VOICE_AGENTS_SECURITY_ADVISORY,
  VOICE_MAX_TRANSCRIPT_TURNS,
  VOICE_SESSION_CONNECT_TIMEOUT_SEC,
  VOICE_SESSION_MAX_DURATION_MS,
  type ServerEventBase,
  type ServerTextChunkMsg,
  type ServerTextMsgType,
  type ServerTranscriptMsg,
} from '../lib/voiceAgentSdk';
import { todayDateKey } from '../lib/dates';
import type {
  AgentProposal,
  AgentTranscriptEntry,
  DocumentSourceRecord,
  FocusSessionItem,
  KnowledgeChunkRecord,
  SafeAgentToolName,
  SupportedLanguageCode,
  TaskItem,
  UserPreferences,
  VoiceAgentStatus,
} from '../types';

type ActiveVoiceAgentInstance = InstanceType<
  Awaited<ReturnType<typeof loadVoiceAgentSdk>>['ConversationAgent']
>;

const QUICK_PROMPTS = [
  'Help me organize tomorrow.',
  'I uploaded my syllabus. What should I study first?',
  'I have only two hours available today. Reorganize my missions.',
  'Explain my upcoming deadlines.',
  'Read my daily plan aloud.',
];

const READ_TOOLS: Array<{ name: SafeAgentToolName; label: string }> = [
  { name: 'getTodayTasks', label: "Today's Tasks" },
  { name: 'getUpcomingDeadlines', label: 'Deadlines' },
  { name: 'getProgressSummary', label: 'Progress' },
  { name: 'generateDailyPlan', label: 'Draft Plan' },
];

interface TalkModePanelProps {
  tasks: TaskItem[];
  documents: DocumentSourceRecord[];
  knowledgeChunks: KnowledgeChunkRecord[];
  focusSessions: FocusSessionItem[];
  preferences: UserPreferences;
  language: SupportedLanguageCode;
  isDemoMode: boolean;
  onApproveProposal: (proposal: AgentProposal) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type ConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error' | 'disconnected';

interface SessionLogItem {
  id: string;
  startedAt: string;
  language: SupportedLanguageCode;
  turns: number;
  status: string;
}

export function TalkModePanel({
  tasks,
  documents,
  knowledgeChunks,
  focusSessions,
  preferences,
  language,
  isDemoMode,
  onApproveProposal,
  onToast,
}: TalkModePanelProps) {
  const [statusLoading, setStatusLoading] = useState(false);
  const [agentStatus, setAgentStatus] = useState<VoiceAgentStatus | null>(null);
  const [statusError, setStatusError] = useState('');

  const [connState, setConnState] = useState<ConnectionState>('idle');
  const [connError, setConnError] = useState('');
  const [muted, setMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [interactionId, setInteractionId] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<AgentTranscriptEntry[]>([]);
  const [sessions, setSessions] = useState<SessionLogItem[]>([]);
  const [proposals, setProposals] = useState<AgentProposal[]>([]);
  const [toolBusy, setToolBusy] = useState<SafeAgentToolName | null>(null);
  const [docSearchQuery, setDocSearchQuery] = useState('');
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const agentRef = useRef<ActiveVoiceAgentInstance | null>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const isStartingRef = useRef(false);
  const maxDurationTimerRef = useRef<number | null>(null);
  const sessionTurnsRef = useRef(0);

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

  const appendEntry = useCallback((entry: Omit<AgentTranscriptEntry, 'id' | 'timestamp'>) => {
    setTranscript((prev) => [
      ...prev.slice(-80),
      {
        ...entry,
        id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
  }, []);

  const loadStatusAndProposals = useCallback(async () => {
    if (isDemoMode) return;
    setStatusLoading(true);
    setStatusError('');
    try {
      const [st, propList] = await Promise.all([
        fetchVoiceAgentStatus(),
        fetchAgentProposals().catch(() => [] as AgentProposal[]),
      ]);
      setAgentStatus(st);
      setProposals(propList);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to check Voice Agent configuration.');
    } finally {
      setStatusLoading(false);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void loadStatusAndProposals();
  }, [loadStatusAndProposals]);

  const clearMaxDurationTimer = useCallback(() => {
    if (maxDurationTimerRef.current !== null) {
      window.clearTimeout(maxDurationTimerRef.current);
      maxDurationTimerRef.current = null;
    }
  }, []);

  const stopSession = useCallback(
    async (reason = 'Ended by user') => {
      clearMaxDurationTimer();
      const current = agentRef.current;
      const hadActiveSession = Boolean(current || activeSessionIdRef.current);
      agentRef.current = null;
      if (current) {
        try {
          await current.stop();
        } catch {
          // Ignore teardown errors
        }
      }
      if (hadActiveSession && !isDemoMode) {
        void notifyVoiceAgentSessionEnded();
      }
      sessionTurnsRef.current = 0;
      setAudioLevel(0);
      setMuted(false);
      setConnState('disconnected');
      if (activeSessionIdRef.current) {
        const id = activeSessionIdRef.current;
        activeSessionIdRef.current = null;
        setSessions((prev) =>
          prev.map((s) => (s.id === id ? { ...s, status: reason } : s))
        );
      }
    },
    [clearMaxDurationTimer, isDemoMode]
  );

  useEffect(() => {
    return () => {
      clearMaxDurationTimer();
      const current = agentRef.current;
      agentRef.current = null;
      if (current) {
        void current.stop().catch(() => {});
        if (!isDemoMode) {
          void notifyVoiceAgentSessionEnded();
        }
      }
    };
  }, [clearMaxDurationTimer, isDemoMode]);

  const startLiveVoiceSession = useCallback(async () => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to start a live Voice Agent session.');
      return;
    }
    if (isStartingRef.current || agentRef.current) {
      onToast('info', 'A live voice session is already starting or active.');
      return;
    }
    if (!agentStatus?.featureEnabled) {
      setConnError(
        agentStatus?.featureDisabledReason ||
          `Live Voice Agents are disabled (${VOICE_AGENTS_SECURITY_ADVISORY}).`
      );
      return;
    }
    if (!isVoiceAgentsLiveEnabled(agentStatus) || !agentStatus.orgId || !agentStatus.workspaceId || !agentStatus.appId) {
      setConnError('Voice Agent setup is required on the server before connecting.');
      return;
    }

    isStartingRef.current = true;
    sessionTurnsRef.current = 0;
    setConnError('');
    setConnState('connecting');
    const newSessionId = `live_${Date.now()}`;
    activeSessionIdRef.current = newSessionId;
    setSessions((prev) => [
      {
        id: newSessionId,
        startedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        language,
        turns: 0,
        status: 'Connecting',
      },
      ...prev.slice(0, 9),
    ]);

    try {
      const authHeaders = await fetchVoiceRuntimeAuthHeaders();
      const sdk = await loadVoiceAgentSdk();
      const pendingCount = tasks.filter((t) => t.status === 'pending').length;
      const overdueCount = tasks.filter(
        (t) => t.status === 'pending' && t.dueDate && t.dueDate < todayDateKey()
      ).length;

      const validated = buildValidatedVoiceSessionConfig({
        userIdentifier: preferences.ownerId || 'tasksaathi_user',
        orgId: agentStatus.orgId,
        workspaceId: agentStatus.workspaceId,
        appId: agentStatus.appId,
        language,
        sampleRate: 16000,
        runtimeProxyBaseUrl: agentStatus.runtimeProxyBaseUrl,
        interactionType: sdk.InteractionType.CALL,
        agentVariables: {
          preferred_language: language,
          pending_tasks_count: String(pendingCount),
          overdue_tasks_count: String(overdueCount),
          approved_documents_count: String(documents.length),
          workday_window: `${preferences.workdayStart}-${preferences.workdayEnd}`,
        },
      });

      const audioInterface = new sdk.BrowserAudioInterface();
      const agent = new sdk.ConversationAgent({
        // Real SARVAM_API_KEY never enters the browser; our Express route attaches it server-side.
        apiKey: 'server-proxied',
        baseUrl: validated.runtimeProxyBaseUrl,
        customHeaders: authHeaders,
        platform: 'browser',
        audioInterface,
        config: validated.config,
        audioLevelCallback: (level) => {
          const val = typeof level === 'number' ? level : 0;
          setAudioLevel(Math.max(0, Math.min(1, val)));
        },
        transcriptCallback: async (msg: ServerTranscriptMsg) => {
          const role = msg.role === 'user' ? 'user' : 'agent';
          const text = typeof msg.content === 'string' ? msg.content : '';
          if (!text.trim()) return;
          sessionTurnsRef.current += 1;
          appendEntry({ role, text: text.trim().slice(0, 2000) });
          setSessions((prev) =>
            prev.map((s) =>
              s.id === newSessionId ? { ...s, turns: sessionTurnsRef.current } : s
            )
          );
          if (sessionTurnsRef.current >= VOICE_MAX_TRANSCRIPT_TURNS) {
            appendEntry({
              role: 'system',
              text: `Reached session turn limit (${VOICE_MAX_TRANSCRIPT_TURNS}). Ending live call safely.`,
            });
            void stopSession('Turn limit reached');
          }
        },
        textCallback: async (msg: ServerTextChunkMsg | ServerTextMsgType) => {
          const text = 'text' in msg && typeof msg.text === 'string' ? msg.text : '';
          if (text.trim()) {
            appendEntry({ role: 'agent', text: text.trim().slice(0, 2000) });
          }
        },
        eventCallback: async (event: ServerEventBase) => {
          if (event.type === 'server.action.interaction_end') {
            clearMaxDurationTimer();
            agentRef.current = null;
            activeSessionIdRef.current = null;
            void notifyVoiceAgentSessionEnded();
            setConnState('disconnected');
            appendEntry({ role: 'system', text: 'Live voice session ended.' });
          }
        },
        startCallback: async () => {
          appendEntry({
            role: 'system',
            text: `Connecting live voice session (${language}) via lazy-loaded voice runtime...`,
          });
        },
        endCallback: async () => {
          clearMaxDurationTimer();
          void notifyVoiceAgentSessionEnded();
          setConnState('disconnected');
        },
      });

      agentRef.current = agent;
      await agent.start();
      const connected = await agent.waitForConnect(VOICE_SESSION_CONNECT_TIMEOUT_SEC);
      if (!connected) {
        await agent.stop().catch(() => {});
        agentRef.current = null;
        activeSessionIdRef.current = null;
        void notifyVoiceAgentSessionEnded();
        setConnState('error');
        setConnError(
          `Connection timed out after ${VOICE_SESSION_CONNECT_TIMEOUT_SEC} seconds. Check that the deployed Voice Agent has a committed version and microphone access is allowed.`
        );
        setSessions((prev) =>
          prev.map((s) => (s.id === newSessionId ? { ...s, status: 'Timed out' } : s))
        );
        return;
      }

      const maxDurationMs =
        agentStatus.maxSessionDurationSec && agentStatus.maxSessionDurationSec > 0
          ? Math.min(agentStatus.maxSessionDurationSec * 1000, VOICE_SESSION_MAX_DURATION_MS)
          : VOICE_SESSION_MAX_DURATION_MS;
      clearMaxDurationTimer();
      maxDurationTimerRef.current = window.setTimeout(() => {
        appendEntry({
          role: 'system',
          text: `Maximum live voice duration (${Math.round(maxDurationMs / 60000)} min) reached. Ending call automatically.`,
        });
        void stopSession('Max duration reached');
      }, maxDurationMs);

      setInteractionId(agent.getInteractionId() ?? null);
      setConnState('connected');
      setSessions((prev) =>
        prev.map((s) => (s.id === newSessionId ? { ...s, status: 'Active' } : s))
      );
      onToast('success', 'Connected to live Talk to Saathi voice agent.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to start live voice agent session.';
      clearMaxDurationTimer();
      setConnState('error');
      setConnError(msg);
      if (agentRef.current) {
        await agentRef.current.stop().catch(() => {});
        agentRef.current = null;
      }
      activeSessionIdRef.current = null;
      void notifyVoiceAgentSessionEnded();
      setSessions((prev) =>
        prev.map((s) => (s.id === newSessionId ? { ...s, status: 'Error' } : s))
      );
    } finally {
      isStartingRef.current = false;
    }
  }, [agentStatus, appendEntry, clearMaxDurationTimer, documents.length, isDemoMode, language, onToast, preferences.ownerId, preferences.workdayEnd, preferences.workdayStart, stopSession, tasks]);

  const toggleMute = () => {
    const current = agentRef.current;
    if (!current || !current.isConnected()) return;
    if (muted) {
      current.unmute();
      setMuted(false);
    } else {
      current.mute();
      setMuted(true);
    }
  };

  const runSafeTool = useCallback(
    async (toolName: SafeAgentToolName, args: Record<string, unknown> = {}) => {
      if (isDemoMode) {
        onToast('info', 'Sign in with Google to run authenticated assistant tools.');
        return;
      }
      setToolBusy(toolName);
      setConnError('');
      try {
        const res = await executeAgentTool({
          toolName,
          args,
          context: contextSnapshot,
        });
        appendEntry({
          role: 'tool',
          toolName,
          text: res.summary,
          proposal: res.proposal,
        });
        if (res.proposal) {
          setProposals((prev) => [res.proposal!, ...prev.filter((p) => p.id !== res.proposal!.id)]);
          onToast('info', 'Action drafted — review and confirm below before saving.');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Tool execution failed.';
        setConnError(msg);
        onToast('error', msg);
      } finally {
        setToolBusy(null);
      }
    },
    [appendEntry, contextSnapshot, isDemoMode, onToast]
  );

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
        decision === 'approve' ? 'Proposal confirmed and applied.' : 'Proposal dismissed.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update proposal.');
    } finally {
      setResolvingId(null);
    }
  };

  const pendingProposals = proposals.filter((p) => p.status === 'pending');

  return (
    <div className="space-y-5">
      {/* Mode Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-300">
                <Mic className="h-4 w-4" />
              </span>
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Talk Mode — Live Voice Agent
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real-time two-way conversation powered by <code>@sarvam/voice-agents-sdk/browser</code>. API credentials stay strictly server-side.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                agentStatus && !agentStatus.featureEnabled
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  : agentStatus?.ready
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/12 text-amber-800 dark:text-amber-300'
              }`}
            >
              {statusLoading
                ? 'Checking...'
                : agentStatus && !agentStatus.featureEnabled
                  ? 'Disabled (Safe Mode)'
                  : agentStatus?.ready
                    ? 'Agent Ready'
                    : 'Setup Required'}
            </span>
            <button
              type="button"
              onClick={() => void loadStatusAndProposals()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? 'animate-spin' : ''}`} />
              Recheck
            </button>
          </div>
        </div>

        {/* Honest Disabled-by-Feature-Flag Card */}
        {!statusLoading && !isDemoMode && agentStatus && !agentStatus.featureEnabled && (
          <div className="mt-4 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 p-4 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-slate-600 dark:text-slate-300" />
              <div className="space-y-1.5">
                <p className="font-semibold">
                  Live Voice Agents Disabled ({agentStatus.securityAdvisory || VOICE_AGENTS_SECURITY_ADVISORY})
                </p>
                <p className="text-slate-600 dark:text-slate-300">
                  {agentStatus.featureDisabledReason}
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  The voice SDK is lazy-loaded and never imported while disabled. All 7 authenticated Safe Task Actions below and all other Sarvam features continue working normally.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Honest Setup Required Card */}
        {!statusLoading && !isDemoMode && agentStatus && agentStatus.featureEnabled && !agentStatus.ready && (
          <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/8 p-4 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-2">
                <p className="font-semibold">Live Voice Agent — Setup Required</p>
                <p className="text-slate-500 dark:text-slate-400">
                  To activate real-time speech-to-speech calls in Talk Mode, add these server environment variables in <strong>Settings → Secrets</strong> (never with a <code>VITE_</code> prefix) and restart the server:
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {agentStatus.missingEnvVars.map((envName) => (
                    <code
                      key={envName}
                      className="rounded border border-amber-500/30 bg-white dark:bg-slate-900 px-2 py-0.5 font-mono text-[11px]"
                    >
                      {envName}
                    </code>
                  ))}
                </div>
                <p className="text-slate-500 dark:text-slate-400">
                  Deploy and commit a version of your agent inside the Sarvam dashboard, or embed the optional widget (<code>{agentStatus.embedPackage}</code>). You can still test the 7 authenticated Safe Task Actions below right now.
                </p>
                <a
                  href={agentStatus.embedDocsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-violet-700 dark:text-violet-300 hover:underline"
                >
                  Open Voice Agents Deploy Docs <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
        )}

        {statusError && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/8 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {statusError}
          </div>
        )}

        {/* Live Session Controls */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {connState !== 'connected' && connState !== 'connecting' ? (
            <button
              type="button"
              disabled={!isVoiceAgentsLiveEnabled(agentStatus) || isDemoMode}
              onClick={() => void startLiveVoiceSession()}
              className="inline-flex items-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mic className="h-4 w-4" />
              {connState === 'error' || connState === 'disconnected'
                ? 'Reconnect Live Voice'
                : 'Start Live Voice Call'}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm font-medium"
              >
                {muted ? <MicOff className="h-4 w-4 text-amber-600" /> : <Mic className="h-4 w-4 text-emerald-600" />}
                {muted ? 'Unmute Mic' : 'Mute Mic'}
              </button>
              <button
                type="button"
                onClick={() => void stopSession('Ended by user')}
                className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                <PhoneOff className="h-4 w-4" />
                End Call
              </button>
            </>
          )}

          {connState === 'connecting' && (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Negotiating signed WebSocket...
            </span>
          )}
          {connState === 'connected' && (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              <span>Live · {language}</span>
              <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                <div
                  className="h-full bg-emerald-500 transition-all duration-75"
                  style={{ width: `${Math.round(audioLevel * 100)}%` }}
                />
              </div>
              {interactionId && <span className="font-mono text-[10px] opacity-70">{interactionId.slice(0, 12)}</span>}
            </div>
          )}
        </div>

        {connError && (
          <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/8 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            {connError}
          </div>
        )}
      </div>

      {/* Conversation Starter Prompts + Safe Task Actions */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <Wrench className="h-3.5 w-3.5" /> Safe Task Actions (Verified Auth · Confirmation Required)
              </h3>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" /> Owner-isolated
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {READ_TOOLS.map((tool) => (
                <button
                  key={tool.name}
                  type="button"
                  disabled={toolBusy !== null || isDemoMode}
                  onClick={() =>
                    void runSafeTool(
                      tool.name,
                      tool.name === 'generateDailyPlan'
                        ? { goal: 'Organize my pending tasks realistically for today.' }
                        : {}
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium hover:border-violet-600 disabled:opacity-50"
                >
                  {toolBusy === tool.name && <Loader2 className="h-3 w-3 animate-spin" />}
                  {tool.label}
                </button>
              ))}
              <button
                type="button"
                disabled={toolBusy !== null || isDemoMode}
                onClick={() =>
                  void runSafeTool('createTaskDraft', {
                    title: 'Revise key upcoming exam topic',
                    category: 'Study',
                    priority: 'high',
                    dueDate: todayDateKey(),
                    estimatedMinutes: 45,
                    reason: 'Drafted from Talk Mode quick action',
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/40 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-600/20 disabled:opacity-50"
              >
                {toolBusy === 'createTaskDraft' && <Loader2 className="h-3 w-3 animate-spin" />}
                Draft Task (Needs Confirm)
              </button>
            </div>

            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={docSearchQuery}
                onChange={(e) => setDocSearchQuery(e.target.value)}
                placeholder="Search your approved syllabus or notes..."
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs focus:border-violet-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={toolBusy !== null || docSearchQuery.trim().length < 2 || isDemoMode}
                onClick={() => void runSafeTool('searchUserDocuments', { query: docSearchQuery.trim() })}
                className="rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
              >
                Search Docs
              </button>
            </div>

            <div className="mt-3 border-t border-slate-200 dark:border-slate-800 pt-3">
              <p className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">Try saying:</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      appendEntry({ role: 'user', text: prompt });
                      if (prompt.includes('syllabus')) {
                        void runSafeTool('searchUserDocuments', { query: 'syllabus' });
                      } else if (prompt.includes('two hours')) {
                        void runSafeTool('generateDailyPlan', {
                          goal: 'I have only two hours available today. Reorganize my missions.',
                          availableMinutes: 120,
                        });
                      } else if (prompt.includes('deadlines')) {
                        void runSafeTool('getUpcomingDeadlines', { daysAhead: 14 });
                      } else if (prompt.includes('tomorrow')) {
                        void runSafeTool('getTodayTasks');
                      } else {
                        void runSafeTool('getProgressSummary');
                      }
                    }}
                    className="rounded-md bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:text-slate-100"
                  >
                    “{prompt}”
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Pending Confirmation Proposals */}
          {pendingProposals.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/6 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                <Sparkles className="h-4 w-4" />
                Pending Confirmations ({pendingProposals.length}) — Nothing is saved until you approve
              </div>
              {pendingProposals.map((prop) => (
                <div
                  key={prop.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{prop.title}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{prop.summary}</p>
                      <span className="mt-1 inline-block rounded bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {prop.kind}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={resolvingId === prop.id}
                        onClick={() => void handleProposalDecision(prop, 'approve')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {resolvingId === prop.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Check className="h-3 w-3" />
                        )}
                        Approve & Save
                      </button>
                      <button
                        type="button"
                        disabled={resolvingId === prop.id}
                        onClick={() => void handleProposalDecision(prop, 'reject')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-50 dark:bg-slate-800 disabled:opacity-50"
                      >
                        <X className="h-3 w-3" /> Reject
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Live Transcript */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Live Conversation Transcript
              </h3>
              {transcript.length > 0 && (
                <button
                  type="button"
                  onClick={() => setTranscript([])}
                  className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:text-slate-100"
                >
                  Clear
                </button>
              )}
            </div>
            {transcript.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Start a live call (once Voice Agent secrets are configured) or trigger a Safe Task Action above.
              </p>
            ) : (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {transcript.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg px-3 py-2 text-xs ${
                      item.role === 'user'
                        ? 'ml-8 bg-violet-500/15 text-slate-900 dark:text-slate-100'
                        : item.role === 'tool'
                          ? 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                          : item.role === 'system'
                            ? 'text-center text-[11px] text-slate-500 dark:text-slate-400'
                            : 'mr-8 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {item.role !== 'system' && (
                      <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                        <span>{item.role === 'tool' ? `Tool: ${item.toolName}` : item.role}</span>
                        <span>{item.timestamp}</span>
                      </div>
                    )}
                    <p className="whitespace-pre-wrap">{item.text}</p>
                    {item.proposal && (
                      <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        <CheckCircle2 className="h-3 w-3" /> Confirmation card created above
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Sidebar: Session History & Mode Note */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Voice Session History
            </h3>
            {sessions.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No live calls started in this tab yet.</p>
            ) : (
              <div className="space-y-2">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between font-medium">
                      <span>{s.startedAt}</span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">{s.language}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{s.turns} turns</span>
                      <span>{s.status}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-500 dark:text-slate-400 space-y-2">
            <p className="font-semibold text-slate-900 dark:text-slate-100">Talk Mode vs Mission Operator</p>
            <p>
              <strong>Talk Mode</strong> is for quick, natural spoken conversations and instant task checks.
            </p>
            <p>
              For deep multi-step planning, weekly conflict audits, held tool approvals, and scheduled reviews, switch to <strong>Mission Operator</strong> in the sidebar.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
