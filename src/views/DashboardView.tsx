import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  Circle,
  HeartHandshake,
  Loader2,
  Plus,
  Send,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CircularProgress } from '../components/CircularProgress';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import type {
  FocusSessionItem,
  NavTab,
  SupportedLanguageCode,
  TaskItem,
} from '../types';
import {
  formatCurrentDateLabel,
  formatDueLabel,
  formatGreeting,
  getLast7DayKeys,
  getMotivationalMessage,
  isTaskOverdue,
  todayDateKey,
} from '../lib/dates';
import { askTaskSaathiAssistant } from '../lib/api';

interface DashboardViewProps {
  userName?: string | null;
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  hasMoreRecords?: boolean;
  totalTaskCount?: number | null;
  onLoadMoreRecords?: () => void;
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  onQuickAddTask: (title: string) => Promise<void>;
  onToggleTaskStatus: (task: TaskItem) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
  onOpenCoach: () => void;
  onVoiceCapture: (audioBlob: Blob, durationSeconds?: number) => void;
  onError: (msg: string) => void;
}

export function DashboardView({
  userName,
  tasks,
  focusSessions,
  hasMoreRecords = false,
  totalTaskCount = null,
  onLoadMoreRecords,
  language,
  sarvamConfigured,
  isDemoMode,
  onQuickAddTask,
  onToggleTaskStatus,
  onNavigate,
  onOpenCoach,
  onVoiceCapture,
  onError,
}: DashboardViewProps) {
  const [quickTitle, setQuickTitle] = useState('');
  const [addingQuick, setAddingQuick] = useState(false);

  const [aiQuestion, setAiQuestion] = useState('');
  const [aiReply, setAiReply] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');

  const today = todayDateKey();

  const stats = useMemo(() => {
    const total = tasks.length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const pending = total - completed;
    const overdue = tasks.filter((t) => isTaskOverdue(t)).length;

    const todayTasks = tasks.filter(
      (t) => t.dueDate === today || (t.status === 'completed' && t.completedDateKey === today)
    );
    const todayCompleted = todayTasks.filter((t) => t.status === 'completed').length;
    const todayPercent = todayTasks.length > 0 ? Math.round((todayCompleted / todayTasks.length) * 100) : 0;

    return {
      total: typeof totalTaskCount === 'number' && hasMoreRecords ? totalTaskCount : total,
      completed,
      pending,
      overdue,
      todayTotal: todayTasks.length,
      todayCompleted,
      todayPercent,
    };
  }, [tasks, today, totalTaskCount, hasMoreRecords]);

  const priorityToday = useMemo(() => {
    const rank = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => t.status === 'pending' && (t.dueDate === today || t.priority === 'high'))
      .sort((a, b) => rank[a.priority] - rank[b.priority])
      .slice(0, 5);
  }, [tasks, today]);

  const upcomingDeadlines = useMemo(() => {
    return tasks
      .filter((t) => t.status === 'pending' && t.dueDate && t.dueDate > today)
      .sort((a, b) => `${a.dueDate} ${a.dueTime}`.localeCompare(`${b.dueDate} ${b.dueTime}`))
      .slice(0, 4);
  }, [tasks, today]);

  const weeklyData = useMemo(() => {
    const days = getLast7DayKeys();
    return days.map((d) => ({
      day: d.shortLabel,
      completed: tasks.filter((t) => t.status === 'completed' && t.completedDateKey === d.key).length,
      focus: focusSessions
        .filter((s) => s.mode === 'focus' && s.dateKey === d.key)
        .reduce((sum, s) => sum + s.completedMinutes, 0),
    }));
  }, [tasks, focusSessions]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    setAddingQuick(true);
    try {
      await onQuickAddTask(trimmed);
      setQuickTitle('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not add task right now.');
    } finally {
      setAddingQuick(false);
    }
  };

  const handleAskAI = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = aiQuestion.trim();
    if (!q) return;
    setAiLoading(true);
    setAiError('');
    try {
      const pendingLines = tasks
        .filter((t) => t.status === 'pending')
        .slice(0, 12)
        .map((t) => `- ${t.title} (${t.priority}, ${t.category}, due ${t.dueDate || 'none'} ${t.dueTime || ''})`);
      const contextSummary = [
        `Today: ${today}`,
        `Total tasks: ${stats.total}, Completed: ${stats.completed}, Pending: ${stats.pending}, Overdue: ${stats.overdue}`,
        `Today progress: ${stats.todayCompleted}/${stats.todayTotal} (${stats.todayPercent}%)`,
        pendingLines.length ? `Pending tasks:\n${pendingLines.join('\n')}` : 'No pending tasks.',
      ].join('\n');

      const res = await askTaskSaathiAssistant({ question: q, contextSummary, language });
      setAiReply(res.reply);
      setAiQuestion('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach TaskSaathi AI.');
    } finally {
      setAiLoading(false);
    }
  };

  const motivational = getMotivationalMessage(stats.todayPercent, stats.todayTotal);

  return (
    <div className="space-y-6">
      {/* Greeting & Primary Action Row */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            {formatCurrentDateLabel()}
            {isDemoMode ? ' · Sample Demo Preview' : ''}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {formatGreeting(userName)}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            {motivational}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenCoach}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium transition-colors whitespace-nowrap"
          >
            <HeartHandshake className="w-4 h-4 text-violet-700 dark:text-violet-400" />
            I&apos;m Procrastinating
          </button>
          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap"
          >
            <CalendarPlus className="w-4 h-4" />
            Plan My Day
          </button>
          <VoiceRecorderButton
            compact
            onRecordingComplete={onVoiceCapture}
            onError={onError}
            disabled={isDemoMode}
          />
        </div>
      </div>

      {/* KPI Strip + Circular Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex items-center gap-5">
          <CircularProgress value={stats.todayPercent} size={108} strokeWidth={10} indicatorColor="#6d28d9">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.todayPercent}%
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Today</span>
          </CircularProgress>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Daily progress
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
              {stats.todayCompleted} of {stats.todayTotal} scheduled tasks done today
            </p>
            <button
              type="button"
              onClick={() => onNavigate('focus')}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
            >
              Start focus session
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: 'Total tasks', value: stats.total, tone: 'text-slate-900 dark:text-white' },
            { label: hasMoreRecords ? 'Completed (loaded)' : 'Completed', value: stats.completed, tone: 'text-emerald-700 dark:text-emerald-400' },
            { label: hasMoreRecords ? 'Pending (loaded)' : 'Pending', value: stats.pending, tone: 'text-blue-700 dark:text-blue-400' },
            { label: hasMoreRecords ? 'Overdue (loaded)' : 'Overdue', value: stats.overdue, tone: stats.overdue > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white' },
          ].map((metric) => (
            <div
              key={metric.label}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col justify-between"
            >
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {metric.label}
              </span>
              <span className={`font-mono text-3xl font-bold tabular-nums mt-3 ${metric.tone}`}>
                {metric.value}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Quick Add Task Bar */}
      <form
        onSubmit={handleQuickAdd}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col sm:flex-row gap-3"
      >
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          maxLength={160}
          placeholder="Quick add a task for today (e.g., Review calculus chapter 3)..."
          aria-label="Quick add task"
          className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-transparent focus:border-violet-600 text-sm text-slate-900 dark:text-slate-100 outline-none"
        />
        <button
          type="submit"
          disabled={addingQuick || !quickTitle.trim()}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          {addingQuick ? 'Adding...' : 'Quick Add Task'}
        </button>
      </form>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Priority Tasks + Weekly Activity */}
        <div className="xl:col-span-7 space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Today&apos;s priority tasks
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
              >
                View all tasks
              </button>
            </div>

            {priorityToday.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">
                  No urgent pending tasks lined up for today.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline"
                >
                  Open My Tasks to add one
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {priorityToday.map((task) => {
                  const overdue = isTaskOverdue(task);
                  return (
                    <li key={task.id} className="py-3 flex items-start gap-3">
                      <button
                        type="button"
                        onClick={() => onToggleTaskStatus(task)}
                        aria-label={`Mark ${task.title} complete`}
                        className="mt-0.5 text-slate-400 hover:text-violet-700 dark:hover:text-violet-400 shrink-0"
                      >
                        {task.status === 'completed' ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {task.title}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                          <span
                            className={
                              task.priority === 'high'
                                ? 'text-red-600 dark:text-red-400 font-medium'
                                : task.priority === 'medium'
                                  ? 'text-amber-700 dark:text-amber-400 font-medium'
                                  : 'text-slate-600 dark:text-slate-400'
                            }
                          >
                            {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{task.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className={overdue ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
                            {overdue ? 'Overdue: ' : ''}
                            {formatDueLabel(task.dueDate, task.dueTime)}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                        {task.estimatedMinutes}m
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Weekly activity
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Tasks completed over the last 7 days
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('insights')}
                className="text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
              >
                Full insights
              </button>
            </div>
            <div className="h-52 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weeklyData} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '12px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="completed" name="Tasks completed" fill="#6d28d9" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>

        {/* Right: Ask TaskSaathi AI + Upcoming Deadlines */}
        <div className="xl:col-span-5 space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Ask TaskSaathi AI
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
              Ask how to prioritize today, estimate time, or tackle what feels heavy.
            </p>

            {!sarvamConfigured && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                AI replies require <code className="font-mono">SARVAM_API_KEY</code> in Settings &rarr; Secrets.
                Task management and timers work normally without it.
              </div>
            )}

            {isDemoMode && (
              <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
                Sign in with Google to ask live questions to TaskSaathi AI.
              </div>
            )}

            <form onSubmit={handleAskAI} className="space-y-3">
              <textarea
                rows={2}
                value={aiQuestion}
                onChange={(e) => setAiQuestion(e.target.value)}
                maxLength={800}
                placeholder="e.g., Which task should I finish first this afternoon?"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600 resize-none"
              />
              <button
                type="submit"
                disabled={aiLoading || !aiQuestion.trim() || isDemoMode}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-50"
              >
                {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {aiLoading ? 'Thinking...' : 'Ask TaskSaathi'}
              </button>
            </form>

            {aiError && (
              <p className="mt-3 text-xs text-red-600 dark:text-red-400" role="alert">
                {aiError}
              </p>
            )}

            {aiReply && (
              <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
                {aiReply}
              </div>
            )}
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Upcoming deadlines
            </h2>
            {upcomingDeadlines.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                No upcoming deadlines scheduled past today.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {upcomingDeadlines.map((task) => (
                  <li key={task.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {task.category} · {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                      </p>
                    </div>
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                      {formatDueLabel(task.dueDate, task.dueTime)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {hasMoreRecords && onLoadMoreRecords && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Showing the latest {tasks.length}
            {typeof totalTaskCount === 'number' ? ` of ${totalTaskCount}` : ''} tasks. Load older records for full totals.
          </span>
          <button
            type="button"
            onClick={onLoadMoreRecords}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-medium hover:bg-amber-100/60 dark:hover:bg-amber-900/40 whitespace-nowrap"
          >
            Load older records
          </button>
        </div>
      )}
    </div>
  );
}
