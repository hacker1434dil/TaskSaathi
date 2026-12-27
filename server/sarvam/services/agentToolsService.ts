import crypto from 'node:crypto';
import { z } from 'zod';
import { SarvamApiError } from '../httpClient.ts';
import { fileStateStore } from '../stateStore.ts';
import type {
  AgentProposalKind,
  AgentProposalRecord,
  AgentToolExecutionResult,
  SafeAgentToolName,
} from '../types.ts';
import { generateMissionPlanFromIntelligence } from './documentIntelligenceService.ts';

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const CATEGORIES = ['Study', 'Work', 'Personal', 'Health', 'Other'] as const;
const PRIORITIES = ['high', 'medium', 'low'] as const;

const ScopedTaskSchema = z.object({
  id: z.string().min(1).max(160),
  ownerId: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(1500).optional().default(''),
  priority: z.enum(PRIORITIES).optional().default('medium'),
  status: z.enum(['pending', 'completed']).optional().default('pending'),
  category: z.enum(CATEGORIES).optional().default('Other'),
  dueDate: z.string().max(20).optional().default(''),
  dueTime: z.string().max(10).optional().default(''),
  estimatedMinutes: z.number().int().min(5).max(480).optional().default(30),
  completedDateKey: z.string().max(20).optional().default(''),
});

const ScopedChunkSchema = z.object({
  id: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(160).optional(),
  sourceId: z.string().min(1).max(200),
  sourceTitle: z.string().min(1).max(240),
  sourceKind: z.enum(['document', 'task', 'note', 'mission_summary']).optional().default('document'),
  pageNumber: z.number().int().min(0).max(5000).optional().default(1),
  text: z.string().min(1).max(4000),
});

const ScopedFocusSessionSchema = z.object({
  id: z.string().min(1).max(160),
  ownerId: z.string().min(1).max(160).optional(),
  mode: z.enum(['focus', 'short_break', 'long_break']).optional().default('focus'),
  completedMinutes: z.number().min(0).max(480).optional().default(0),
  dateKey: z.string().max(20).optional().default(''),
});

const ScopedDocSourceSchema = z.object({
  id: z.string().min(1).max(200),
  ownerId: z.string().min(1).max(160).optional(),
  title: z.string().min(1).max(240),
  docType: z.string().max(60).optional().default('other'),
  subject: z.string().max(160).optional().default(''),
  summary: z.string().max(1200).optional().default(''),
  pageCount: z.number().int().min(0).max(5000).optional().default(0),
});

export const AgentWorkspaceContextSchema = z.object({
  todayDateKey: z.string().regex(DATE_KEY_RE).optional(),
  workdayStart: z.string().regex(TIME_RE).optional().default('09:00'),
  workdayEnd: z.string().regex(TIME_RE).optional().default('18:00'),
  preferredBreakMinutes: z.number().int().min(5).max(45).optional().default(10),
  preferredLanguage: z.string().max(20).optional().default('en-IN'),
  tasks: z.array(ScopedTaskSchema).max(250).optional().default([]),
  documents: z.array(ScopedDocSourceSchema).max(80).optional().default([]),
  knowledgeChunks: z.array(ScopedChunkSchema).max(400).optional().default([]),
  focusSessions: z.array(ScopedFocusSessionSchema).max(250).optional().default([]),
});

export type AgentWorkspaceContext = z.infer<typeof AgentWorkspaceContextSchema>;

export const SAFE_AGENT_TOOL_NAMES: ReadonlyArray<SafeAgentToolName> = Object.freeze([
  'getTodayTasks',
  'getUpcomingDeadlines',
  'searchUserDocuments',
  'generateDailyPlan',
  'createTaskDraft',
  'proposeScheduleChange',
  'getProgressSummary',
]);

// Restart-safe persisted proposal store per authenticated UID (TTL 30 minutes).
// Proposals NEVER mutate Firestore directly; the authenticated client executes
// approved proposals via Firestore SDK under firestore.rules.
// Note: Survives single-instance process restarts; multi-instance Cloud Run scaling
// requires a shared store (Redis or IAM-backed Firestore on Blaze tier).
const PROPOSALS_STORE_NAME = 'agent-proposals';
const PROPOSAL_TTL_MS = 30 * 60 * 1000;
const MAX_PROPOSALS_PER_USER = 50;
const proposalStore = new Map<string, AgentProposalRecord>();

function hydrateProposalStore(): void {
  proposalStore.clear();
  const saved = fileStateStore.readJson<AgentProposalRecord[]>(PROPOSALS_STORE_NAME);
  if (!Array.isArray(saved)) return;
  const nowMs = Date.now();
  for (const record of saved) {
    if (
      record &&
      typeof record.id === 'string' &&
      typeof record.ownerId === 'string' &&
      typeof record.expiresAt === 'string' &&
      Date.parse(record.expiresAt) > nowMs
    ) {
      proposalStore.set(record.id, record);
    }
  }
}

function persistProposalStore(): void {
  fileStateStore.writeJson<AgentProposalRecord[]>(
    PROPOSALS_STORE_NAME,
    Array.from(proposalStore.values())
  );
}

hydrateProposalStore();

function pruneExpiredProposals(nowMs = Date.now()): void {
  let removed = false;
  for (const [id, record] of proposalStore.entries()) {
    if (Date.parse(record.expiresAt) <= nowMs) {
      record.status = 'expired';
      proposalStore.delete(id);
      removed = true;
    }
  }
  if (removed) persistProposalStore();
}

function storeProposal(params: {
  ownerId: string;
  kind: AgentProposalKind;
  title: string;
  summary: string;
  payload: Record<string, unknown>;
}): AgentProposalRecord {
  pruneExpiredProposals();

  const userProposals = Array.from(proposalStore.values()).filter(
    (p) => p.ownerId === params.ownerId
  );
  if (userProposals.length >= MAX_PROPOSALS_PER_USER) {
    userProposals
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
      .slice(0, userProposals.length - MAX_PROPOSALS_PER_USER + 1)
      .forEach((oldest) => proposalStore.delete(oldest.id));
  }

  const now = Date.now();
  const record: AgentProposalRecord = {
    id: `prop_${crypto.randomBytes(12).toString('hex')}`,
    ownerId: params.ownerId,
    kind: params.kind,
    status: 'pending',
    title: params.title.slice(0, 200),
    summary: params.summary.slice(0, 600),
    requiresConfirmation: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PROPOSAL_TTL_MS).toISOString(),
    payload: params.payload,
  };
  proposalStore.set(record.id, record);
  persistProposalStore();
  return record;
}

export function listUserProposals(authenticatedUid: string): AgentProposalRecord[] {
  pruneExpiredProposals();
  return Array.from(proposalStore.values())
    .filter((p) => p.ownerId === authenticatedUid)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function resolveUserProposal(params: {
  authenticatedUid: string;
  proposalId: string;
  decision: 'approve' | 'reject';
}): AgentProposalRecord {
  pruneExpiredProposals();
  const existing = proposalStore.get(params.proposalId);
  if (!existing) {
    throw new SarvamApiError('Proposal not found or expired.', 404, 'PROPOSAL_NOT_FOUND', 'invalid_request');
  }
  if (existing.ownerId !== params.authenticatedUid) {
    throw new SarvamApiError('Access denied for this proposal.', 403, 'FORBIDDEN_OWNER', 'auth_failed');
  }
  if (existing.status !== 'pending') {
    throw new SarvamApiError(
      `Proposal has already been ${existing.status}.`,
      409,
      'PROPOSAL_ALREADY_RESOLVED',
      'invalid_request'
    );
  }
  existing.status = params.decision === 'approve' ? 'approved' : 'rejected';
  existing.resolvedAt = new Date().toISOString();
  persistProposalStore();
  return { ...existing };
}

export function reloadProposalStoreFromDisk(): void {
  hydrateProposalStore();
}

export function resetProposalStoreForTests(): void {
  proposalStore.clear();
  fileStateStore.delete(PROPOSALS_STORE_NAME);
}

/**
 * Explicitly blocks any AI-supplied or client-supplied `ownerId` mismatch.
 * The authenticated UID from Firebase token verification is always authoritative.
 */
function assertNoOwnerSpoofing(
  authenticatedUid: string,
  args: Record<string, unknown>
): void {
  if (!authenticatedUid || typeof authenticatedUid !== 'string') {
    throw new SarvamApiError('Authenticated user ID is required.', 401, 'AUTH_REQUIRED', 'auth_failed');
  }
  const suppliedOwner = args.ownerId ?? args.owner_id ?? args.uid ?? args.userId;
  if (typeof suppliedOwner === 'string' && suppliedOwner.trim() !== '' && suppliedOwner.trim() !== authenticatedUid) {
    throw new SarvamApiError(
      'Cross-user ownerId override is strictly forbidden.',
      403,
      'OWNER_MISMATCH',
      'auth_failed'
    );
  }
}

function getTodayDateKey(fallback?: string): string {
  if (fallback && DATE_KEY_RE.test(fallback)) return fallback;
  return new Date().toISOString().slice(0, 10);
}

function filterOwned<T extends { ownerId?: string }>(items: T[], uid: string): T[] {
  // Accept items without ownerId (already client-scoped) OR items strictly matching uid.
  // Any item bearing a foreign ownerId is silently excluded.
  return items.filter((item) => !item.ownerId || item.ownerId === uid);
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatMinutes(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(total)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u0d7f]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function daysBetweenDateKeys(fromKey: string, toKey: string): number {
  const from = Date.parse(`${fromKey}T00:00:00Z`);
  const to = Date.parse(`${toKey}T00:00:00Z`);
  return Math.round((to - from) / (24 * 60 * 60 * 1000));
}

const CreateTaskDraftArgsSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().default(''),
  category: z.enum(CATEGORIES).optional().default('Study'),
  priority: z.enum(PRIORITIES).optional().default('medium'),
  dueDate: z.string().regex(DATE_KEY_RE).or(z.literal('')).optional().default(''),
  dueTime: z.string().regex(TIME_RE).or(z.literal('')).optional().default(''),
  estimatedMinutes: z.number().int().min(5).max(480).optional().default(30),
  reason: z.string().trim().max(400).optional().default('Suggested by TaskSaathi assistant'),
});

const ProposeScheduleChangeArgsSchema = z.object({
  taskId: z.string().trim().min(1).max(160).optional(),
  taskTitle: z.string().trim().min(2).max(160),
  proposedDueDate: z.string().regex(DATE_KEY_RE),
  proposedDueTime: z.string().regex(TIME_RE).or(z.literal('')).optional().default(''),
  proposedEstimatedMinutes: z.number().int().min(5).max(480).optional(),
  reason: z.string().trim().max(400).optional().default('Optimized to reduce schedule conflict'),
});

const GenerateDailyPlanArgsSchema = z.object({
  goal: z.string().trim().max(600).optional().default('Organize my highest-priority tasks realistically for today.'),
  availableMinutes: z.number().int().min(30).max(960).optional(),
  targetDate: z.string().regex(DATE_KEY_RE).optional(),
});

const SearchDocsArgsSchema = z.object({
  query: z.string().trim().min(2).max(400),
  topK: z.number().int().min(1).max(10).optional().default(5),
});

const UpcomingDeadlinesArgsSchema = z.object({
  daysAhead: z.number().int().min(1).max(90).optional().default(14),
});

/**
 * Safe, authenticated tool executor shared by Talk Mode (Voice Agents) and
 * Mission Operator (Managed Agents).
 *
 * Security invariants:
 * - `authenticatedUid` ALWAYS comes from verified Firebase ID token (`req.user.uid`).
 * - Any foreign `ownerId` inside `rawArgs` triggers HTTP 403 immediately.
 * - Foreign records inside `rawContext` are excluded before any tool runs.
 * - Mutating tools (`createTaskDraft`, `proposeScheduleChange`) NEVER write to Firestore;
 *   they ALWAYS return `requiresConfirmation: true` and a single-use proposal record.
 */
export async function executeSafeAgentTool(params: {
  authenticatedUid: string;
  toolName: SafeAgentToolName;
  rawArgs?: Record<string, unknown>;
  rawContext?: unknown;
}): Promise<AgentToolExecutionResult> {
  const args = (params.rawArgs && typeof params.rawArgs === 'object' ? params.rawArgs : {}) as Record<
    string,
    unknown
  >;
  assertNoOwnerSpoofing(params.authenticatedUid, args);

  const parsedContext = AgentWorkspaceContextSchema.safeParse(params.rawContext ?? {});
  if (!parsedContext.success) {
    throw new SarvamApiError(
      'Invalid workspace context provided to tool.',
      400,
      'INVALID_CONTEXT',
      'invalid_request'
    );
  }

  const ctx = parsedContext.data;
  const uid = params.authenticatedUid;
  const todayKey = getTodayDateKey(ctx.todayDateKey);

  const ownedTasks = filterOwned(ctx.tasks, uid);
  const ownedDocs = filterOwned(ctx.documents, uid);
  const ownedChunks = filterOwned(ctx.knowledgeChunks, uid);
  const ownedSessions = filterOwned(ctx.focusSessions, uid);

  switch (params.toolName) {
    case 'getTodayTasks': {
      const pendingToday = ownedTasks
        .filter((t) => t.status === 'pending')
        .filter((t) => !t.dueDate || t.dueDate <= todayKey)
        .sort((a, b) => {
          const prioRank = { high: 0, medium: 1, low: 2 };
          return prioRank[a.priority] - prioRank[b.priority];
        });
      const overdue = pendingToday.filter((t) => t.dueDate && t.dueDate < todayKey);
      const totalMinutes = pendingToday.reduce((sum, t) => sum + (t.estimatedMinutes || 30), 0);

      return {
        tool: 'getTodayTasks',
        ok: true,
        ownerId: uid,
        requiresConfirmation: false,
        summary: `Found ${pendingToday.length} pending mission(s) for ${todayKey} (${overdue.length} overdue, ~${totalMinutes} min total).`,
        data: {
          todayDateKey: todayKey,
          count: pendingToday.length,
          overdueCount: overdue.length,
          totalEstimatedMinutes: totalMinutes,
          tasks: pendingToday.slice(0, 25).map((t) => ({
            id: t.id,
            title: t.title,
            priority: t.priority,
            category: t.category,
            dueDate: t.dueDate,
            dueTime: t.dueTime,
            estimatedMinutes: t.estimatedMinutes,
            isOverdue: Boolean(t.dueDate && t.dueDate < todayKey),
          })),
        },
      };
    }

    case 'getUpcomingDeadlines': {
      const parsed = UpcomingDeadlinesArgsSchema.safeParse(args);
      const daysAhead = parsed.success ? parsed.data.daysAhead : 14;
      const upcoming = ownedTasks
        .filter((t) => t.status === 'pending' && DATE_KEY_RE.test(t.dueDate))
        .map((t) => ({ ...t, daysLeft: daysBetweenDateKeys(todayKey, t.dueDate) }))
        .filter((t) => t.daysLeft <= daysAhead)
        .sort((a, b) => a.daysLeft - b.daysLeft || a.dueTime.localeCompare(b.dueTime));

      return {
        tool: 'getUpcomingDeadlines',
        ok: true,
        ownerId: uid,
        requiresConfirmation: false,
        summary: `${upcoming.length} upcoming or overdue deadline(s) in the next ${daysAhead} days.`,
        data: {
          todayDateKey: todayKey,
          daysAhead,
          deadlines: upcoming.slice(0, 30).map((d) => ({
            id: d.id,
            title: d.title,
            priority: d.priority,
            category: d.category,
            dueDate: d.dueDate,
            dueTime: d.dueTime,
            daysLeft: d.daysLeft,
            overdue: d.daysLeft < 0,
          })),
        },
      };
    }

    case 'searchUserDocuments': {
      const parsed = SearchDocsArgsSchema.safeParse(args);
      if (!parsed.success) {
        throw new SarvamApiError('Please provide a valid search query.', 400, 'INVALID_QUERY', 'invalid_request');
      }
      const queryTokens = tokenize(parsed.data.query);
      const scored = ownedChunks
        .map((chunk) => {
          const hay = `${chunk.sourceTitle} ${chunk.text}`.toLowerCase();
          let hits = 0;
          for (const token of queryTokens) {
            if (hay.includes(token)) hits += 1;
          }
          const score = queryTokens.length > 0 ? Number((hits / queryTokens.length).toFixed(3)) : 0;
          return { chunk, score };
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, parsed.data.topK);

      const docMatches = ownedDocs
        .filter((d) => {
          const hay = `${d.title} ${d.subject} ${d.summary}`.toLowerCase();
          return queryTokens.some((token) => hay.includes(token));
        })
        .slice(0, 5);

      return {
        tool: 'searchUserDocuments',
        ok: true,
        ownerId: uid,
        requiresConfirmation: false,
        summary: `Found ${scored.length} matching passage(s) across ${ownedDocs.length} approved document(s) in your private library.`,
        data: {
          query: parsed.data.query,
          matches: scored.map((m) => ({
            id: m.chunk.id,
            sourceId: m.chunk.sourceId,
            sourceTitle: m.chunk.sourceTitle,
            pageNumber: m.chunk.pageNumber,
            score: m.score,
            excerpt: m.chunk.text.slice(0, 320),
          })),
          documents: docMatches.map((d) => ({
            id: d.id,
            title: d.title,
            subject: d.subject,
            docType: d.docType,
            pageCount: d.pageCount,
          })),
        },
      };
    }

    case 'generateDailyPlan': {
      const parsed = GenerateDailyPlanArgsSchema.safeParse(args);
      const targetDate = parsed.success && parsed.data.targetDate ? parsed.data.targetDate : todayKey;
      const workdayStart = ctx.workdayStart || '09:00';
      let workdayEnd = ctx.workdayEnd || '18:00';
      if (parsed.success && parsed.data.availableMinutes) {
        const startMin = parseMinutes(workdayStart);
        workdayEnd = formatMinutes(Math.min(23 * 60 + 30, startMin + parsed.data.availableMinutes));
      }

      const pendingTasks = ownedTasks
        .filter((t) => t.status === 'pending')
        .slice(0, 15)
        .map((t) => ({
          title: t.title,
          priority: t.priority,
          dueDate: t.dueDate,
          estimatedMinutes: t.estimatedMinutes,
          requiredAction: t.description || t.title,
        }));

      const allowedLanguages = new Set([
        'en-IN', 'hi-IN', 'bn-IN', 'gu-IN', 'kn-IN', 'ml-IN',
        'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN',
      ]);
      const lang = allowedLanguages.has(ctx.preferredLanguage)
        ? (ctx.preferredLanguage as 'en-IN')
        : 'en-IN';

      const plan = await generateMissionPlanFromIntelligence({
        targetDate,
        availableStart: workdayStart,
        availableEnd: workdayEnd,
        breakMinutes: ctx.preferredBreakMinutes || 10,
        language: lang,
        approvedTasks: pendingTasks.length > 0
          ? pendingTasks
          : [{
              title: parsed.success ? parsed.data.goal : 'Plan my day',
              priority: 'medium',
              dueDate: targetDate,
              estimatedMinutes: 30,
              requiredAction: parsed.success ? parsed.data.goal : 'Organize priorities for today',
            }],
        semanticContext: ownedChunks.slice(0, 6).map((c) => ({
          sourceTitle: c.sourceTitle,
          pageNumber: c.pageNumber,
          text: c.text.slice(0, 260),
        })),
      });

      const proposal = storeProposal({
        ownerId: uid,
        kind: 'schedule_change',
        title: plan.planTitle,
        summary: `Proposed ${plan.dailySlots.length} schedule blocks (${plan.totalScheduledMinutes} min within ${plan.availableStart}–${plan.availableEnd}). Review before applying.`,
        payload: {
          planTitle: plan.planTitle,
          summary: plan.summary,
          targetDate: plan.targetDate,
          availableStart: plan.availableStart,
          availableEnd: plan.availableEnd,
          slots: plan.dailySlots,
        },
      });

      return {
        tool: 'generateDailyPlan',
        ok: true,
        ownerId: uid,
        requiresConfirmation: true,
        summary: `Drafted "${plan.planTitle}" with ${plan.dailySlots.length} time-blocked slots. Confirm to save it to Plan Studio.`,
        data: { plan },
        proposal,
      };
    }

    case 'createTaskDraft': {
      const parsed = CreateTaskDraftArgsSchema.safeParse(args);
      if (!parsed.success) {
        throw new SarvamApiError('Invalid task draft details.', 400, 'INVALID_TASK_DRAFT', 'invalid_request');
      }
      const draft = parsed.data;
      const proposal = storeProposal({
        ownerId: uid,
        kind: 'create_task',
        title: draft.title,
        summary: `Create ${draft.priority} priority ${draft.category} mission${
          draft.dueDate ? ` due ${draft.dueDate}` : ''
        } (${draft.estimatedMinutes} min).`,
        payload: {
          title: draft.title,
          description: draft.description,
          category: draft.category,
          priority: draft.priority,
          dueDate: draft.dueDate,
          dueTime: draft.dueTime,
          estimatedMinutes: draft.estimatedMinutes,
          reason: draft.reason,
        },
      });

      return {
        tool: 'createTaskDraft',
        ok: true,
        ownerId: uid,
        requiresConfirmation: true,
        summary: `Drafted task "${draft.title}". Waiting for your explicit approval before saving.`,
        data: { draft },
        proposal,
      };
    }

    case 'proposeScheduleChange': {
      const parsed = ProposeScheduleChangeArgsSchema.safeParse(args);
      if (!parsed.success) {
        throw new SarvamApiError(
          'Invalid schedule change proposal.',
          400,
          'INVALID_SCHEDULE_PROPOSAL',
          'invalid_request'
        );
      }
      const change = parsed.data;
      const matchedTask = change.taskId
        ? ownedTasks.find((t) => t.id === change.taskId)
        : ownedTasks.find((t) => t.title.toLowerCase() === change.taskTitle.toLowerCase());

      if (change.taskId && !matchedTask) {
        throw new SarvamApiError(
          'Referenced task was not found in your account.',
          404,
          'TASK_NOT_FOUND',
          'invalid_request'
        );
      }

      const dayConflicts = ownedTasks
        .filter(
          (t) =>
            t.status === 'pending' &&
            t.dueDate === change.proposedDueDate &&
            (!matchedTask || t.id !== matchedTask.id)
        )
        .map((t) => ({
          id: t.id,
          title: t.title,
          dueTime: t.dueTime,
          estimatedMinutes: t.estimatedMinutes,
        }));

      const proposedDuration =
        change.proposedEstimatedMinutes ?? matchedTask?.estimatedMinutes ?? 30;
      const timeOverlapConflicts = change.proposedDueTime
        ? dayConflicts.filter((t) => {
            if (!t.dueTime) return false;
            const proposedStart = parseMinutes(change.proposedDueTime);
            const proposedEnd = proposedStart + proposedDuration;
            const existingStart = parseMinutes(t.dueTime);
            const existingEnd = existingStart + (t.estimatedMinutes || 30);
            return proposedStart < existingEnd && existingStart < proposedEnd;
          })
        : [];

      const conflicts = timeOverlapConflicts.length > 0 ? timeOverlapConflicts : dayConflicts;

      const proposal = storeProposal({
        ownerId: uid,
        kind: 'schedule_change',
        title: `Reschedule: ${matchedTask?.title ?? change.taskTitle}`,
        summary: `Move to ${change.proposedDueDate}${
          change.proposedDueTime ? ` at ${change.proposedDueTime}` : ''
        }${
          timeOverlapConflicts.length > 0
            ? ` (${timeOverlapConflicts.length} direct time overlap conflict(s))`
            : dayConflicts.length > 0
              ? ` (${dayConflicts.length} other task(s) on that day, no direct time overlap)`
              : ' (no date conflicts)'
        }.`,
        payload: {
          taskId: matchedTask?.id ?? null,
          taskTitle: matchedTask?.title ?? change.taskTitle,
          previousDueDate: matchedTask?.dueDate ?? '',
          previousDueTime: matchedTask?.dueTime ?? '',
          proposedDueDate: change.proposedDueDate,
          proposedDueTime: change.proposedDueTime,
          proposedEstimatedMinutes: proposedDuration,
          reason: change.reason,
          conflicts,
          timeOverlapConflicts,
        },
      });

      return {
        tool: 'proposeScheduleChange',
        ok: true,
        ownerId: uid,
        requiresConfirmation: true,
        summary: `Prepared schedule update for "${matchedTask?.title ?? change.taskTitle}". Please confirm before applying.`,
        data: {
          conflicts,
          timeOverlapConflicts,
          matchedTaskId: matchedTask?.id ?? null,
        },
        proposal,
      };
    }

    case 'getProgressSummary': {
      const completed = ownedTasks.filter((t) => t.status === 'completed');
      const pending = ownedTasks.filter((t) => t.status === 'pending');
      const overdue = pending.filter((t) => t.dueDate && t.dueDate < todayKey);
      const focusMinutes = Math.round(
        ownedSessions
          .filter((s) => s.mode === 'focus')
          .reduce((sum, s) => sum + (s.completedMinutes || 0), 0)
      );
      const completedToday = completed.filter((t) => t.completedDateKey === todayKey).length;
      const completionRate =
        ownedTasks.length > 0 ? Math.round((completed.length / ownedTasks.length) * 100) : 0;

      return {
        tool: 'getProgressSummary',
        ok: true,
        ownerId: uid,
        requiresConfirmation: false,
        summary: `${completed.length}/${ownedTasks.length} missions completed (${completionRate}%), ${overdue.length} overdue, ${focusMinutes} focus min logged.`,
        data: {
          todayDateKey: todayKey,
          totalTasks: ownedTasks.length,
          completedTasks: completed.length,
          completedToday,
          pendingTasks: pending.length,
          overdueTasks: overdue.length,
          completionRatePercent: completionRate,
          totalFocusMinutes: focusMinutes,
          approvedDocumentsCount: ownedDocs.length,
        },
      };
    }
  }
}
