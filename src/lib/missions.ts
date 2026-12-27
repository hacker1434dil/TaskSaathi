import type {
  CaptureItem,
  CaptureSourceType,
  DailyPlanItem,
  MissionStage,
  TaskItem,
  TaskMissionMeta,
} from '../types';
import { makeSafeId, toDateKey, todayDateKey } from './dates';

export const MISSION_STAGE_ORDER: MissionStage[] = [
  'captured',
  'reviewed',
  'planned',
  'in_progress',
  'completed',
];

export const MISSION_STAGE_META: Record<
  MissionStage,
  { label: string; shortLabel: string; description: string }
> = {
  captured: {
    label: 'Captured',
    shortLabel: 'Captured',
    description: 'Newly captured from voice, notes, or documents',
  },
  reviewed: {
    label: 'Reviewed',
    shortLabel: 'Reviewed',
    description: 'Confirmed with clear deadline and effort',
  },
  planned: {
    label: 'Planned',
    shortLabel: 'Planned',
    description: 'Scheduled inside a focus or study window',
  },
  in_progress: {
    label: 'In Progress',
    shortLabel: 'Active',
    description: 'Currently being worked on',
  },
  completed: {
    label: 'Completed',
    shortLabel: 'Done',
    description: 'Finished and logged',
  },
};

export const CAPTURE_SOURCE_OPTIONS: Array<{
  id: CaptureSourceType;
  label: string;
  placeholder: string;
}> = [
  {
    id: 'notes',
    label: 'Lecture Notes',
    placeholder: 'Paste rough lecture points, formulas, or exam hints from class...',
  },
  {
    id: 'syllabus',
    label: 'College Syllabus',
    placeholder: 'Paste syllabus modules, units, weightages, and exam dates...',
  },
  {
    id: 'assignment',
    label: 'Assignment Sheet',
    placeholder: 'Paste assignment prompts, rubric items, and submission deadlines...',
  },
  {
    id: 'timetable',
    label: 'Class Timetable',
    placeholder: 'Paste classes, labs, shifts, or fixed meetings with times...',
  },
  {
    id: 'project',
    label: 'Project Document',
    placeholder: 'Paste project brief, deliverables, teammate dependencies, or milestones...',
  },
  {
    id: 'voice',
    label: 'Voice Transcript',
    placeholder: 'Record speech above or paste a conversation transcript...',
  },
  {
    id: 'pdf',
    label: 'PDF Extract',
    placeholder: 'Paste extracted text from an assignment or syllabus PDF...',
  },
  {
    id: 'text',
    label: 'Written Instructions',
    placeholder: 'Paste an email, WhatsApp task list, or quick brain dump...',
  },
];

export const CAPTURE_SOURCE_LABELS: Record<CaptureSourceType, string> = {
  voice: 'Voice',
  pdf: 'PDF',
  notes: 'Lecture notes',
  syllabus: 'Syllabus',
  assignment: 'Assignment',
  timetable: 'Timetable',
  project: 'Project doc',
  text: 'Notes',
};

const STORAGE_META_PREFIX = 'tasksaathi:missionMeta:';
const STORAGE_CAPTURE_PREFIX = 'tasksaathi:captureInbox:';
const SAFE_SCOPE_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function isSafeScopeId(scopeId: string): boolean {
  return typeof scopeId === 'string' && SAFE_SCOPE_RE.test(scopeId);
}

function safeStorageGet(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Storage quota or restricted iframe — keep in-memory state working smoothly
  }
}

function safeStorageRemove(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors
  }
}

export function loadMissionMetaMap(scopeId: string): Record<string, TaskMissionMeta> {
  if (!isSafeScopeId(scopeId)) return {};
  const raw = safeStorageGet(`${STORAGE_META_PREFIX}${scopeId}`);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, TaskMissionMeta>;
  } catch {
    return {};
  }
}

export function saveMissionMetaMap(scopeId: string, map: Record<string, TaskMissionMeta>): void {
  if (!isSafeScopeId(scopeId)) return;
  safeStorageSet(`${STORAGE_META_PREFIX}${scopeId}`, JSON.stringify(map));
}

export function loadCaptureInbox(scopeId: string): CaptureItem[] {
  if (!isSafeScopeId(scopeId)) return [];
  const raw = safeStorageGet(`${STORAGE_CAPTURE_PREFIX}${scopeId}`);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CaptureItem =>
        Boolean(item) && typeof item === 'object' && typeof (item as CaptureItem).id === 'string'
    );
  } catch {
    return [];
  }
}

export function saveCaptureInbox(scopeId: string, items: CaptureItem[]): void {
  if (!isSafeScopeId(scopeId)) return;
  safeStorageSet(`${STORAGE_CAPTURE_PREFIX}${scopeId}`, JSON.stringify(items.slice(0, 60)));
}

export function clearLocalScopeData(scopeId: string): void {
  if (!isSafeScopeId(scopeId)) return;
  safeStorageRemove(`${STORAGE_META_PREFIX}${scopeId}`);
  safeStorageRemove(`${STORAGE_CAPTURE_PREFIX}${scopeId}`);
}

/**
 * Resolves the effective Mission Board stage for a task.
 * Firestore task.status === 'completed' always wins so sync stays consistent.
 */
export function resolveTaskStage(
  task: TaskItem,
  meta?: TaskMissionMeta,
  plannedTitlesLower?: Set<string>
): MissionStage {
  if (task.status === 'completed') return 'completed';
  if (meta?.stage && meta.stage !== 'completed') return meta.stage;
  if (plannedTitlesLower && plannedTitlesLower.has(task.title.trim().toLowerCase())) {
    return 'planned';
  }
  if (task.subtasks.some((s) => s.completed)) return 'in_progress';
  if (task.dueDate && task.estimatedMinutes > 0) return 'reviewed';
  return 'captured';
}

export function getNextMissionStage(stage: MissionStage): MissionStage | null {
  const idx = MISSION_STAGE_ORDER.indexOf(stage);
  if (idx < 0 || idx >= MISSION_STAGE_ORDER.length - 1) return null;
  return MISSION_STAGE_ORDER[idx + 1];
}

export function getPrevMissionStage(stage: MissionStage): MissionStage | null {
  const idx = MISSION_STAGE_ORDER.indexOf(stage);
  if (idx <= 0) return null;
  return MISSION_STAGE_ORDER[idx - 1];
}

/**
 * Derives a factual, grounded reason why a task merits attention today.
 * Uses AI-provided rationale when available; otherwise uses verifiable deadline/effort facts.
 */
export function derivePriorityReason(
  task: TaskItem,
  meta?: TaskMissionMeta,
  today = todayDateKey()
): string {
  if (meta?.aiReason && meta.aiReason.trim()) {
    return meta.aiReason.trim();
  }
  const parts: string[] = [];
  if (task.dueDate && task.dueDate < today) {
    parts.push('Past its target deadline');
  } else if (task.dueDate === today) {
    parts.push(task.dueTime ? `Due today at ${task.dueTime}` : 'Due today');
  } else if (task.dueDate) {
    const tom = new Date();
    tom.setDate(tom.getDate() + 1);
    if (task.dueDate === toDateKey(tom)) {
      parts.push('Due tomorrow');
    }
  }
  if (task.priority === 'high') {
    parts.push('Marked high priority');
  }
  if (task.subtasks.length > 0) {
    const done = task.subtasks.filter((s) => s.completed).length;
    if (done > 0 && done < task.subtasks.length) {
      parts.push(`${done}/${task.subtasks.length} steps already done`);
    }
  }
  if (parts.length > 0) return parts.join(' · ');
  return task.estimatedMinutes > 0
    ? `Fits in a ~${task.estimatedMinutes} min focus block`
    : 'Queued on your Mission Board';
}

/**
 * Deterministically ranks top N recommended active missions based on real deadlines,
 * priority, and active progress — never inventing opaque AI scores.
 */
export function rankTopMissions(
  tasks: TaskItem[],
  metaMap: Record<string, TaskMissionMeta>,
  activePlan: DailyPlanItem | null,
  count = 3,
  today = todayDateKey()
): Array<{ task: TaskItem; stage: MissionStage; reason: string }> {
  const plannedTitles = new Set<string>(
    (activePlan?.slots || [])
      .filter((s) => s.type === 'task')
      .map((s) => s.title.trim().toLowerCase())
  );

  const pending = tasks.filter((t) => t.status === 'pending');
  const priorityRank = { high: 3, medium: 2, low: 1 } as const;

  const sorted = [...pending].sort((a, b) => {
    const aOverdue = Boolean(a.dueDate && a.dueDate < today);
    const bOverdue = Boolean(b.dueDate && b.dueDate < today);
    if (aOverdue !== bOverdue) return aOverdue ? -1 : 1;

    const aToday = a.dueDate === today;
    const bToday = b.dueDate === today;
    if (aToday !== bToday) return aToday ? -1 : 1;

    const pDiff = priorityRank[b.priority] - priorityRank[a.priority];
    if (pDiff !== 0) return pDiff;

    const aDate = a.dueDate || '9999-12-31';
    const bDate = b.dueDate || '9999-12-31';
    if (aDate !== bDate) return aDate.localeCompare(bDate);

    const aStage = resolveTaskStage(a, metaMap[a.id], plannedTitles);
    const bStage = resolveTaskStage(b, metaMap[b.id], plannedTitles);
    if (aStage === 'in_progress' && bStage !== 'in_progress') return -1;
    if (bStage === 'in_progress' && aStage !== 'in_progress') return 1;
    return 0;
  });

  return sorted.slice(0, count).map((task) => ({
    task,
    stage: resolveTaskStage(task, metaMap[task.id], plannedTitles),
    reason: derivePriorityReason(task, metaMap[task.id], today),
  }));
}

/**
 * Generates a realistic 7-day workload horizon from actual task due dates.
 */
export function buildWeeklyHorizon(
  tasks: TaskItem[],
  startOffsetDays = 0,
  numDays = 7
): Array<{
  dateKey: string;
  weekday: string;
  dayNum: string;
  isToday: boolean;
  tasks: TaskItem[];
  totalMinutes: number;
  highPriorityCount: number;
}> {
  const today = todayDateKey();
  const result = [];
  for (let i = 0; i < numDays; i++) {
    const d = new Date();
    d.setDate(d.getDate() + startOffsetDays + i);
    const key = toDateKey(d);
    const dayTasks = tasks.filter((t) => t.dueDate === key && t.status === 'pending');
    result.push({
      dateKey: key,
      weekday: d.toLocaleDateString(undefined, { weekday: 'short' }),
      dayNum: String(d.getDate()),
      isToday: key === today,
      tasks: dayTasks,
      totalMinutes: dayTasks.reduce((sum, t) => sum + (t.estimatedMinutes || 0), 0),
      highPriorityCount: dayTasks.filter((t) => t.priority === 'high').length,
    });
  }
  return result;
}

/**
 * Builds clean replan input text from pending tasks to feed straight into Plan Studio.
 */
export function buildReplanPromptFromTasks(tasks: TaskItem[], today = todayDateKey()): {
  naturalLanguageInput: string;
  deadlines: string;
  priorityNotes: string;
} {
  const pending = tasks.filter((t) => t.status === 'pending');
  const prioritized = pending
    .filter((t) => !t.dueDate || t.dueDate <= today || t.priority === 'high')
    .slice(0, 10);
  const chosen = prioritized.length > 0 ? prioritized : pending.slice(0, 8);

  const lines = chosen.map((t) => {
    const mins = t.estimatedMinutes > 0 ? ` (${t.estimatedMinutes} min)` : '';
    const due = t.dueDate ? ` [due ${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}]` : '';
    return `- ${t.title}${mins}${due}`;
  });

  const deadlines = chosen
    .filter((t) => t.dueDate)
    .map((t) => `${t.title}: ${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}`)
    .join('; ');

  const highCount = chosen.filter((t) => t.priority === 'high').length;
  const priorityNotes =
    highCount > 0
      ? `Prioritize the ${highCount} high-priority task(s) first while leaving room for short breaks.`
      : 'Balance focus blocks evenly with realistic breaks.';

  return {
    naturalLanguageInput: lines.join('\n'),
    deadlines,
    priorityNotes,
  };
}

/**
 * Creates a clean plain-text recap note from real user data for Focus & Recap Studio.
 */
export function buildPlainTextRecap(params: {
  dateLabel: string;
  completedToday: TaskItem[];
  pendingToday: TaskItem[];
  focusMinutesToday: number;
  aiBriefing?: string;
}): string {
  const lines = [
    `TaskSaathi Mission Recap — ${params.dateLabel}`,
    `Focus logged today: ${params.focusMinutesToday} min`,
    `Completed today: ${params.completedToday.length} · Remaining: ${params.pendingToday.length}`,
    '',
  ];
  if (params.aiBriefing?.trim()) {
    lines.push('Briefing:', params.aiBriefing.trim(), '');
  }
  lines.push('Completed missions:');
  if (params.completedToday.length === 0) {
    lines.push('- None logged yet today');
  } else {
    for (const t of params.completedToday) {
      lines.push(`- [x] ${t.title}${t.estimatedMinutes ? ` (${t.estimatedMinutes} min)` : ''}`);
    }
  }
  lines.push('', 'Next up:');
  if (params.pendingToday.length === 0) {
    lines.push('- All scheduled missions clear');
  } else {
    for (const t of params.pendingToday.slice(0, 6)) {
      lines.push(`- [ ] ${t.title}${t.dueTime ? ` (due ${t.dueTime})` : ''}`);
    }
  }
  return lines.join('\n');
}

export function createCaptureItem(input: {
  title: string;
  sourceType: CaptureSourceType;
  sourceLabel: string;
  rawText: string;
  isDemo?: boolean;
}): CaptureItem {
  return {
    id: makeSafeId('cap'),
    title: input.title.trim().slice(0, 120) || 'Untitled capture',
    sourceType: input.sourceType,
    sourceLabel: input.sourceLabel.trim().slice(0, 120) || CAPTURE_SOURCE_LABELS[input.sourceType],
    rawText: input.rawText.trim().slice(0, 12_000),
    summary: '',
    status: 'unprocessed',
    candidates: [],
    createdAt: new Date().toISOString(),
    isDemo: Boolean(input.isDemo),
  };
}

/**
 * Sample Mission Metadata & Capture Inbox items for Demo Preview mode only.
 * Explicitly marked isDemo: true so users clearly distinguish sample data from real AI extraction.
 */
export function buildDemoMissionMeta(): Record<string, TaskMissionMeta> {
  return {};
}

export function buildDemoCaptureItems(): CaptureItem[] {
  const today = todayDateKey();
  const nextWeek = new Date();
  nextWeek.setDate(nextWeek.getDate() + 3);
  const plus3 = toDateKey(nextWeek);

  return [
    {
      id: 'demo-cap-1',
      title: 'CS301 Mid-Sem Syllabus & Deadlines',
      sourceType: 'syllabus',
      sourceLabel: 'Sample syllabus note',
      rawText:
        'Unit 3: Binary Trees, BST deletions, AVL rotations. Quiz on Friday covering traversal complexities. Lab report submission due before 5 PM today. Group presentation draft outline due tomorrow 11 AM.',
      summary: 'Sample unprocessed capture — sign in with Google and run Extract to convert with Sarvam AI.',
      status: 'unprocessed',
      candidates: [
        {
          id: 'demo-cand-1',
          title: 'Revise AVL rotations & BST deletion cases',
          description: 'Work through 3 balance-factor examples before the Unit 3 quiz.',
          priority: 'high',
          category: 'Study',
          dueDate: plus3,
          dueTime: '18:00',
          estimatedMinutes: 60,
          aiReason: 'Sample item flagged from Unit 3 syllabus quiz notice',
          subtasks: [
            'Draw LL, RR, LR, and RL rotation sketches',
            'Solve 2 deletion practice problems on paper',
          ],
          suggestedStage: 'captured',
          approved: false,
        },
        {
          id: 'demo-cand-2',
          title: 'Summarize tree traversal time complexities',
          description: 'Create a one-page cheat sheet for inorder, preorder, postorder, and level order.',
          priority: 'medium',
          category: 'Study',
          dueDate: today,
          dueTime: '20:00',
          estimatedMinutes: 30,
          aiReason: 'Sample quick revision item ahead of quiz',
          subtasks: ['Write best/average/worst cases', 'Add recursion stack depth notes'],
          suggestedStage: 'captured',
          approved: false,
        },
      ],
      createdAt: new Date().toISOString(),
      isDemo: true,
    },
    {
      id: 'demo-cap-2',
      title: 'Quick voice note after lab class',
      sourceType: 'voice',
      sourceLabel: 'Sample voice transcript',
      rawText:
        'Remember to email Prof. Sharma for project slide feedback and update bibliography formatting before tomorrow morning.',
      summary: 'Sample voice capture waiting for review before adding to Mission Board.',
      status: 'unprocessed',
      candidates: [],
      createdAt: new Date().toISOString(),
      isDemo: true,
    },
  ];
}
