import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Circle,
  Columns3,
  List,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  LIMITS,
  TASK_CATEGORIES,
  type DailyPlanItem,
  type MissionStage,
  type Subtask,
  type SupportedLanguageCode,
  type TaskItem,
  type TaskMissionMeta,
} from '../types';
import { formatDueLabel, isTaskOverdue, makeSafeId, todayDateKey } from '../lib/dates';
import { breakdownTaskWithAI } from '../lib/api';
import {
  CAPTURE_SOURCE_LABELS,
  derivePriorityReason,
  getNextMissionStage,
  getPrevMissionStage,
  MISSION_STAGE_META,
  MISSION_STAGE_ORDER,
  resolveTaskStage,
} from '../lib/missions';
import { useI18n } from '../i18n';

interface TasksViewProps {
  tasks: TaskItem[];
  dailyPlans?: DailyPlanItem[];
  missionMetaMap: Record<string, TaskMissionMeta>;
  hasMoreTasks?: boolean;
  totalTaskCount?: number | null;
  onLoadMoreTasks?: () => void;
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  onAddNew: () => void;
  onEdit: (task: TaskItem) => void;
  onDeleteRequest: (task: TaskItem) => void;
  onToggleStatus: (task: TaskItem) => Promise<void>;
  onChangeStage: (task: TaskItem, stage: MissionStage) => Promise<void>;
  onUpdateSubtasks: (task: TaskItem, subtasks: Subtask[]) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type StatusFilter = 'all' | 'pending' | 'completed' | 'overdue';
type SortOption = 'due' | 'priority' | 'recent';

export function TasksView({
  tasks,
  dailyPlans = [],
  missionMetaMap,
  hasMoreTasks = false,
  totalTaskCount = null,
  onLoadMoreTasks,
  language,
  sarvamConfigured,
  isDemoMode,
  onAddNew,
  onEdit,
  onDeleteRequest,
  onToggleStatus,
  onChangeStage,
  onUpdateSubtasks,
  onToast,
}: TasksViewProps) {
  const { t } = useI18n();
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<SortOption>('due');

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<MissionStage | null>(null);

  const [breakingTaskId, setBreakingTaskId] = useState<string | null>(null);
  const [proposedBreakdown, setProposedBreakdown] = useState<{
    taskId: string;
    steps: string[];
  } | null>(null);

  const today = todayDateKey();

  const plannedTitlesLower = useMemo(() => {
    const todayPlan = dailyPlans.find((p) => p.targetDate === today) || dailyPlans[0];
    return new Set<string>(
      (todayPlan?.slots || [])
        .filter((s) => s.type === 'task')
        .map((s) => s.title.trim().toLowerCase())
    );
  }, [dailyPlans, today]);

  const filteredTasks = useMemo(() => {
    const query = search.trim().toLowerCase();
    const priorityRank = { high: 0, medium: 1, low: 2 } as const;

    const filtered = tasks.filter((task) => {
      if (statusFilter === 'pending' && task.status !== 'pending') return false;
      if (statusFilter === 'completed' && task.status !== 'completed') return false;
      if (statusFilter === 'overdue' && !isTaskOverdue(task)) return false;
      if (categoryFilter !== 'all' && task.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;
      if (query) {
        const meta = missionMetaMap[task.id];
        const hay = `${task.title} ${task.description} ${task.notes} ${task.category} ${meta?.sourceLabel || ''} ${meta?.aiReason || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'priority') {
        return priorityRank[a.priority] - priorityRank[b.priority];
      }
      if (sortBy === 'recent') {
        return 0;
      }
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      const aDue = a.dueDate || '9999-12-31';
      const bDue = b.dueDate || '9999-12-31';
      if (aDue !== bDue) return aDue.localeCompare(bDue);
      return priorityRank[a.priority] - priorityRank[b.priority];
    });
  }, [tasks, search, statusFilter, categoryFilter, priorityFilter, sortBy, missionMetaMap]);

  const groupedByStage = useMemo(() => {
    const buckets: Record<MissionStage, TaskItem[]> = {
      captured: [],
      reviewed: [],
      planned: [],
      in_progress: [],
      completed: [],
    };
    for (const task of filteredTasks) {
      const stage = resolveTaskStage(task, missionMetaMap[task.id], plannedTitlesLower);
      buckets[stage].push(task);
    }
    return buckets;
  }, [filteredTasks, missionMetaMap, plannedTitlesLower]);

  const handleBreakdown = async (task: TaskItem) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to use Sarvam AI Task Breakdown.');
      return;
    }
    if (!sarvamConfigured) {
      onToast('error', 'Add SARVAM_API_KEY on the server to enable AI task breakdowns.');
      return;
    }
    setBreakingTaskId(task.id);
    setProposedBreakdown(null);
    try {
      const res = await breakdownTaskWithAI({
        title: task.title,
        description: task.description,
        deadline: task.dueDate ? `${task.dueDate} ${task.dueTime}`.trim() : '',
        estimatedMinutes: task.estimatedMinutes,
        language,
      });
      setProposedBreakdown({ taskId: task.id, steps: res.steps });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to break down this task.');
    } finally {
      setBreakingTaskId(null);
    }
  };

  const handleSaveBreakdown = async (task: TaskItem, steps: string[]) => {
    const existingCount = task.subtasks.length;
    const remainingCapacity = Math.max(0, LIMITS.subtasksMax - existingCount);
    if (remainingCapacity === 0) {
      onToast('error', `Maximum of ${LIMITS.subtasksMax} subtasks reached.`);
      return;
    }
    const newItems: Subtask[] = steps.slice(0, remainingCapacity).map((title) => ({
      id: makeSafeId('st'),
      title: title.slice(0, LIMITS.subtaskTitleMax),
      completed: false,
    }));
    try {
      await onUpdateSubtasks(task, [...task.subtasks, ...newItems]);
      setProposedBreakdown(null);
      onToast('success', `Added ${newItems.length} action steps.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save subtasks.');
    }
  };

  const handleDropOnStage = async (stage: MissionStage) => {
    setDragOverStage(null);
    if (!draggedTaskId) return;
    const task = tasks.find((t) => t.id === draggedTaskId);
    setDraggedTaskId(null);
    if (!task) return;
    const currentStage = resolveTaskStage(task, missionMetaMap[task.id], plannedTitlesLower);
    if (currentStage === stage) return;
    await onChangeStage(task, stage);
  };

  const hasFilters =
    Boolean(search.trim()) ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    priorityFilter !== 'all';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
            {t.stage.captured} &rarr; {t.stage.reviewed} &rarr; {t.stage.planned} &rarr; {t.stage.in_progress} &rarr; {t.stage.completed}
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
            {t.tasks.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t.tasks.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-0.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'board'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              List
            </button>
          </div>
          <button
            type="button"
            onClick={onAddNew}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            {t.tasks.addTask}
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.tasks.searchPlaceholder}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by category"
          className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-violet-600"
        >
          <option value="all">{t.common.all}</option>
          {TASK_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {t.category[c]}
            </option>
          ))}
        </select>

        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          aria-label="Filter by priority"
          className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-violet-600"
        >
          <option value="all">{t.common.all}</option>
          <option value="high">{t.priority.high}</option>
          <option value="medium">{t.priority.medium}</option>
          <option value="low">{t.priority.low}</option>
        </select>

        {viewMode === 'list' && (
          <>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="Filter by status"
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-violet-600"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending</option>
              <option value="completed">Completed</option>
              <option value="overdue">Overdue</option>
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Sort tasks"
              className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-violet-600"
            >
              <option value="due">Sort: Due date</option>
              <option value="priority">Sort: Priority</option>
              <option value="recent">Sort: Recent</option>
            </select>
          </>
        )}

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setStatusFilter('all');
              setCategoryFilter('all');
              setPriorityFilter('all');
            }}
            className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline px-1 whitespace-nowrap"
          >
            Reset
          </button>
        )}
      </div>

      {/* Board View (5 stages) */}
      {viewMode === 'board' ? (
        <div className="overflow-x-auto pb-2 -mx-2 px-2">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 min-w-0 lg:min-w-[980px] items-start">
            {MISSION_STAGE_ORDER.map((stage) => {
              const items = groupedByStage[stage];
              const isDropTarget = dragOverStage === stage;
              return (
                <section
                  key={stage}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverStage !== stage) setDragOverStage(stage);
                  }}
                  onDragLeave={() => {
                    if (dragOverStage === stage) setDragOverStage(null);
                  }}
                  onDrop={() => void handleDropOnStage(stage)}
                  className={`rounded-2xl p-3.5 transition-colors border min-h-[240px] ${
                    isDropTarget
                      ? 'bg-violet-50/70 dark:bg-violet-950/30 border-violet-400 dark:border-violet-600'
                      : 'bg-slate-100/80 dark:bg-slate-900/50 border-slate-200/80 dark:border-slate-800/80'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2 px-1 mb-3">
                    <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                      {MISSION_STAGE_META[stage].label}
                    </h2>
                    <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      {items.length}
                    </span>
                  </div>

                  {items.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500 px-1 py-6 text-center">
                      No missions here
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {items.map((task) => {
                        const meta = missionMetaMap[task.id];
                        const reason = derivePriorityReason(task, meta, today);
                        const overdue = isTaskOverdue(task);
                        const prevStage = getPrevMissionStage(stage);
                        const nextStage = getNextMissionStage(stage);
                        const doneSubtasks = task.subtasks.filter((s) => s.completed).length;

                        return (
                          <article
                            key={task.id}
                            draggable
                            onDragStart={() => setDraggedTaskId(task.id)}
                            onDragEnd={() => {
                              setDraggedTaskId(null);
                              setDragOverStage(null);
                            }}
                            className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2 cursor-grab active:cursor-grabbing ${
                              draggedTaskId === task.id ? 'opacity-50' : ''
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p
                                className={`text-sm font-medium leading-snug ${
                                  task.status === 'completed'
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                {task.title}
                              </p>
                              <button
                                type="button"
                                onClick={() => onEdit(task)}
                                aria-label={`Edit "${task.title}"`}
                                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0 p-0.5"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums leading-snug">
                              <span
                                className={
                                  overdue
                                    ? 'text-red-600 dark:text-red-400 font-semibold'
                                    : undefined
                                }
                              >
                                {formatDueLabel(task.dueDate, task.dueTime)}
                              </span>
                              {task.estimatedMinutes > 0 ? ` · ${task.estimatedMinutes}m` : ''}
                              {' · '}
                              <span
                                className={
                                  task.priority === 'high'
                                    ? 'text-violet-700 dark:text-violet-400 font-semibold'
                                    : undefined
                                }
                              >
                                {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)}
                              </span>
                            </p>

                            {task.status === 'pending' && reason && (
                              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                                {reason}
                              </p>
                            )}

                            {(meta?.sourceLabel || task.subtasks.length > 0) && (
                              <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate tabular-nums">
                                {meta?.sourceType ? `${CAPTURE_SOURCE_LABELS[meta.sourceType]}: ` : ''}
                                {meta?.sourceLabel || ''}
                                {meta?.sourceLabel && task.subtasks.length > 0 ? ' · ' : ''}
                                {task.subtasks.length > 0
                                  ? `${doneSubtasks}/${task.subtasks.length} steps`
                                  : ''}
                              </p>
                            )}

                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                disabled={!prevStage}
                                onClick={() => prevStage && void onChangeStage(task, prevStage)}
                                aria-label={prevStage ? `Move back to ${MISSION_STAGE_META[prevStage].label}` : 'At first stage'}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-25"
                              >
                                <ArrowLeft className="w-3 h-3" />
                                {prevStage ? MISSION_STAGE_META[prevStage].shortLabel : ''}
                              </button>
                              <button
                                type="button"
                                disabled={!nextStage}
                                onClick={() => nextStage && void onChangeStage(task, nextStage)}
                                aria-label={nextStage ? `Move forward to ${MISSION_STAGE_META[nextStage].label}` : 'Completed'}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-violet-700 dark:text-violet-400 hover:text-violet-900 dark:hover:text-violet-300 disabled:opacity-25"
                              >
                                {nextStage ? MISSION_STAGE_META[nextStage].shortLabel : ''}
                                {nextStage && <ArrowRight className="w-3 h-3" />}
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        /* Detailed List View (all original actions preserved) */
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-200 dark:divide-slate-800">
          {filteredTasks.length === 0 ? (
            <div className="p-12 text-center">
              <p className="font-display text-base font-semibold text-slate-800 dark:text-slate-200">
                No missions match these filters
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Try clearing filters or create a new mission.
              </p>
            </div>
          ) : (
            filteredTasks.map((task) => {
              const meta = missionMetaMap[task.id];
              const stage = resolveTaskStage(task, meta, plannedTitlesLower);
              const reason = derivePriorityReason(task, meta, today);
              const overdue = isTaskOverdue(task);
              const isBreaking = breakingTaskId === task.id;
              const showingProposal = proposedBreakdown?.taskId === task.id;

              return (
                <article key={task.id} className="p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => void onToggleStatus(task)}
                        aria-label={`Toggle "${task.title}"`}
                        className="mt-0.5 text-slate-400 hover:text-violet-700 shrink-0"
                      >
                        {task.status === 'completed' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0">
                        <h3
                          className={`text-sm font-semibold ${
                            task.status === 'completed'
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {task.title}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {MISSION_STAGE_META[stage].label}
                          {' · '}
                          {task.category}
                          {' · '}
                          {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                          {' · '}
                          <span className={overdue ? 'text-red-600 dark:text-red-400 font-semibold' : ''}>
                            {formatDueLabel(task.dueDate, task.dueTime)}
                          </span>
                          {task.estimatedMinutes > 0 ? ` · ${task.estimatedMinutes}m` : ''}
                          {meta?.sourceLabel ? ` · Source: ${meta.sourceLabel}` : ''}
                        </p>
                        {task.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                            {task.description}
                          </p>
                        )}
                        {task.status === 'pending' && reason && (
                          <p className="text-xs text-violet-700 dark:text-violet-300 mt-1">
                            Why it matters: {reason}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={stage}
                        onChange={(e) => void onChangeStage(task, e.target.value as MissionStage)}
                        aria-label={`Stage for ${task.title}`}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 outline-none focus:border-violet-600"
                      >
                        {MISSION_STAGE_ORDER.map((s) => (
                          <option key={s} value={s}>
                            {MISSION_STAGE_META[s].label}
                          </option>
                        ))}
                      </select>

                      {task.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => void handleBreakdown(task)}
                          disabled={isBreaking}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 text-xs font-medium whitespace-nowrap disabled:opacity-50"
                        >
                          {isBreaking ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          Break down
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onEdit(task)}
                        aria-label="Edit mission"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRequest(task)}
                        aria-label="Delete mission"
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Subtasks */}
                  {task.subtasks.length > 0 && (
                    <ul className="pl-8 space-y-1.5">
                      {task.subtasks.map((st) => (
                        <li key={st.id} className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={st.completed}
                            onChange={() =>
                              void onUpdateSubtasks(
                                task,
                                task.subtasks.map((item) =>
                                  item.id === st.id ? { ...item, completed: !item.completed } : item
                                )
                              )
                            }
                            className="rounded border-slate-300 text-violet-700 focus:ring-violet-600"
                          />
                          <span
                            className={
                              st.completed
                                ? 'line-through text-slate-400'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            {st.title}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {/* Proposed AI Breakdown */}
                  {showingProposal && proposedBreakdown && (
                    <div className="ml-8 p-4 rounded-xl bg-violet-50 dark:bg-violet-950/35 border border-violet-200 dark:border-violet-800 space-y-2.5">
                      <p className="text-xs font-semibold text-violet-800 dark:text-violet-300">
                        Suggested action steps ({proposedBreakdown.steps.length})
                      </p>
                      <ol className="list-decimal list-inside text-xs text-slate-700 dark:text-slate-200 space-y-1">
                        {proposedBreakdown.steps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleSaveBreakdown(task, proposedBreakdown.steps)}
                          className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
                        >
                          Add steps to mission
                        </button>
                        <button
                          type="button"
                          onClick={() => setProposedBreakdown(null)}
                          className="px-3 py-1.5 rounded-lg text-xs text-slate-600 dark:text-slate-400 hover:underline"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {hasMoreTasks && onLoadMoreTasks && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Loaded {tasks.length}
            {typeof totalTaskCount === 'number' ? ` of ${totalTaskCount}` : ''} missions.
          </span>
          <button
            type="button"
            onClick={onLoadMoreTasks}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-medium whitespace-nowrap"
          >
            Load older missions
          </button>
        </div>
      )}
    </div>
  );
}
