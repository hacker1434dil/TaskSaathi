import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  GitFork,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { TASK_CATEGORIES, type SupportedLanguageCode, type TaskCategory, type TaskItem } from '../types';
import { formatDueLabel, getTimestampMillis, isTaskOverdue, makeSafeId, todayDateKey } from '../lib/dates';
import { breakdownTaskWithAI } from '../lib/api';

type TaskFilterTab = 'pending' | 'today' | 'upcoming' | 'overdue' | 'completed' | 'all';
type SortOption = 'dueDate' | 'priority' | 'created';

interface TasksViewProps {
  tasks: TaskItem[];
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
  onUpdateSubtasks: (task: TaskItem, subtasks: TaskItem['subtasks']) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

export function TasksView({
  tasks,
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
  onUpdateSubtasks,
  onToast,
}: TasksViewProps) {
  const [tab, setTab] = useState<TaskFilterTab>('pending');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<TaskCategory | 'All'>('All');
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  const [sortBy, setSortBy] = useState<SortOption>('dueDate');
  const [breakingDownId, setBreakingDownId] = useState<string | null>(null);

  const today = todayDateKey();

  const filteredTasks = useMemo(() => {
    const queryLower = search.trim().toLowerCase();
    const list = tasks.filter((task) => {
      if (tab === 'pending' && task.status !== 'pending') return false;
      if (tab === 'completed' && task.status !== 'completed') return false;
      if (tab === 'today' && task.dueDate !== today) return false;
      if (tab === 'upcoming' && !(task.status === 'pending' && task.dueDate > today)) return false;
      if (tab === 'overdue' && !isTaskOverdue(task)) return false;

      if (categoryFilter !== 'All' && task.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && task.priority !== priorityFilter) return false;

      if (queryLower) {
        const hay = `${task.title} ${task.description} ${task.notes} ${task.category}`.toLowerCase();
        if (!hay.includes(queryLower)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'priority') {
        return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      }
      if (sortBy === 'dueDate') {
        const da = a.dueDate ? `${a.dueDate} ${a.dueTime || '23:59'}` : '9999-12-31 23:59';
        const db = b.dueDate ? `${b.dueDate} ${b.dueTime || '23:59'}` : '9999-12-31 23:59';
        return da.localeCompare(db);
      }
      const timeDiff = getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt);
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
  }, [tasks, tab, search, categoryFilter, priorityFilter, sortBy, today]);

  const handleBreakdown = async (task: TaskItem) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to use AI task breakdown with Sarvam 105B.');
      return;
    }
    if (task.subtasks.length >= 25) {
      onToast('info', 'This task already has the maximum of 25 subtasks.');
      return;
    }
    setBreakingDownId(task.id);
    try {
      const res = await breakdownTaskWithAI({
        title: task.title,
        description: task.description,
        deadline: [task.dueDate, task.dueTime].filter(Boolean).join(' '),
        estimatedMinutes: task.estimatedMinutes,
        language,
      });
      const existingTitles = new Set(task.subtasks.map((s) => s.title.toLowerCase()));
      const newSteps = res.steps
        .filter((step) => !existingTitles.has(step.toLowerCase()))
        .map((step) => ({
          id: makeSafeId('ai'),
          title: step,
          completed: false,
        }));
      const merged = [...task.subtasks, ...newSteps].slice(0, 25);
      await onUpdateSubtasks(task, merged);
      onToast('success', `Added ${newSteps.length} actionable steps to "${task.title}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not break down task right now.');
    } finally {
      setBreakingDownId(null);
    }
  };

  const tabs: Array<{ id: TaskFilterTab; label: string }> = [
    { id: 'pending', label: 'Pending' },
    { id: 'today', label: 'Today' },
    { id: 'upcoming', label: 'Upcoming' },
    { id: 'overdue', label: 'Overdue' },
    { id: 'completed', label: 'Completed' },
    { id: 'all', label: 'All' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            My Tasks
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
            {filteredTasks.length} shown · {tasks.filter((t) => t.status === 'pending').length} pending total
          </p>
        </div>
        <button
          type="button"
          onClick={onAddNew}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Add Task
        </button>
      </div>

      {!sarvamConfigured && (
        <div className="px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          Full task management works offline/without AI. To use <strong>Break Down with AI</strong>, add{' '}
          <code className="font-mono">SARVAM_API_KEY</code> in Settings &rarr; Secrets.
        </div>
      )}

      {/* Filter Segmented Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-xl overflow-x-auto">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Search & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks, notes, categories..."
            aria-label="Search tasks"
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as TaskCategory | 'All')}
          aria-label="Filter by category"
          className="sm:col-span-2 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
        >
          <option value="All">All categories</option>
          {TASK_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'all' | 'high' | 'medium' | 'low')}
          aria-label="Filter by priority"
          className="sm:col-span-2 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
        >
          <option value="all">All priorities</option>
          <option value="high">High priority</option>
          <option value="medium">Medium priority</option>
          <option value="low">Low priority</option>
        </select>
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortOption)}
          aria-label="Sort tasks"
          className="sm:col-span-3 px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
        >
          <option value="dueDate">Sort by due date</option>
          <option value="priority">Sort by priority</option>
          <option value="created">Sort by recently added</option>
        </select>
      </div>

      {/* Task List */}
      {filteredTasks.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center">
          <p className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
            No tasks match this view
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
            {tasks.length === 0
              ? 'Add your first task to start organizing your day with clarity.'
              : 'Try adjusting your filters or create a new task.'}
          </p>
          <button
            type="button"
            onClick={onAddNew}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium"
          >
            <Plus className="w-4 h-4" />
            Create Task
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTasks.map((task) => {
            const overdue = isTaskOverdue(task);
            const doneSubtasks = task.subtasks.filter((s) => s.completed).length;
            const subtaskPct = task.subtasks.length > 0 ? Math.round((doneSubtasks / task.subtasks.length) * 100) : 0;

            return (
              <article
                key={task.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 transition-colors"
              >
                <div className="flex items-start gap-3.5">
                  <button
                    type="button"
                    onClick={() => onToggleStatus(task)}
                    aria-label={task.status === 'completed' ? `Restore ${task.title}` : `Complete ${task.title}`}
                    className="mt-0.5 text-slate-400 hover:text-violet-700 dark:hover:text-violet-400 shrink-0"
                  >
                    {task.status === 'completed' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Circle className="w-5 h-5" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3
                          className={`text-base font-semibold leading-snug ${
                            task.status === 'completed'
                              ? 'line-through text-slate-400 dark:text-slate-500'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {task.title}
                          {task.isDemo && (
                            <span className="ml-2 text-xs font-normal text-slate-400">(Sample)</span>
                          )}
                        </h3>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          <span
                            className={
                              task.priority === 'high'
                                ? 'text-red-600 dark:text-red-400 font-semibold'
                                : task.priority === 'medium'
                                  ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400 font-medium'
                            }
                          >
                            {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{task.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className={`tabular-nums ${overdue ? 'text-red-600 dark:text-red-400 font-semibold' : ''}`}>
                            {overdue ? 'Overdue: ' : ''}
                            {formatDueLabel(task.dueDate, task.dueTime)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{task.estimatedMinutes} min</span>
                          {task.reminderTime && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Reminder{' '}
                                {task.reminderStatus === 'delivered'
                                  ? 'delivered'
                                  : task.reminderStatus === 'scheduled' && task.status === 'pending'
                                    ? 'scheduled'
                                    : 'paused'}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleBreakdown(task)}
                          disabled={breakingDownId === task.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/50 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                        >
                          {breakingDownId === task.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <GitFork className="w-3.5 h-3.5" />
                          )}
                          Break Down with AI
                        </button>
                        {task.status === 'completed' && (
                          <button
                            type="button"
                            onClick={() => onToggleStatus(task)}
                            aria-label="Restore task"
                            title="Restore task"
                            className="p-2 rounded-lg text-slate-500 hover:text-violet-700 dark:hover:text-violet-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onEdit(task)}
                          aria-label="Edit task"
                          title="Edit task"
                          className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRequest(task)}
                          aria-label="Delete task"
                          title="Delete task"
                          className="p-2 rounded-lg text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {task.description && (
                      <p className="text-sm text-slate-600 dark:text-slate-400 mt-2.5 leading-relaxed">
                        {task.description}
                      </p>
                    )}

                    {task.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 italic">
                        Note: {task.notes}
                      </p>
                    )}

                    {task.subtasks.length > 0 && (
                      <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800">
                        <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
                          <span className="font-medium">Action steps</span>
                          <span className="font-mono tabular-nums">
                            {doneSubtasks}/{task.subtasks.length} ({subtaskPct}%)
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mb-3">
                          <div
                            className="h-full bg-violet-700 dark:bg-violet-500 transition-[width] duration-300"
                            style={{ width: `${subtaskPct}%` }}
                          />
                        </div>
                        <ul className="space-y-1.5">
                          {task.subtasks.map((st) => (
                            <li key={st.id} className="flex items-center gap-2.5 text-sm">
                              <input
                                type="checkbox"
                                checked={st.completed}
                                onChange={() =>
                                  onUpdateSubtasks(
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
                                    ? 'line-through text-slate-400 dark:text-slate-500'
                                    : 'text-slate-700 dark:text-slate-300'
                                }
                              >
                                {st.title}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {hasMoreTasks && onLoadMoreTasks && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Showing {tasks.length}
            {typeof totalTaskCount === 'number' ? ` of ${totalTaskCount}` : ''} tasks. Older tasks are available.
          </span>
          <button
            type="button"
            onClick={onLoadMoreTasks}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
          >
            Load older tasks
          </button>
        </div>
      )}
    </div>
  );
}
