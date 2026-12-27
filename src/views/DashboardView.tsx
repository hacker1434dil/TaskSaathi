import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  FileUp,
  Inbox,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import { CircularProgress } from '../components/CircularProgress';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import { TranslateControl } from '../components/TranslateControl';
import { useI18n } from '../i18n';
import type {
  CaptureItem,
  DailyPlanItem,
  FocusSessionItem,
  MissionBriefingResponse,
  NavTab,
  SupportedLanguageCode,
  TaskItem,
  TaskMissionMeta,
} from '../types';
import {
  formatCurrentDateLabel,
  formatDueLabel,
  formatGreeting,
  formatTimeLabel,
  isTaskOverdue,
  todayDateKey,
} from '../lib/dates';
import {
  CAPTURE_SOURCE_LABELS,
  MISSION_STAGE_META,
  rankTopMissions,
  resolveTaskStage,
} from '../lib/missions';
import { askTaskSaathiAssistant, generateMissionBriefing } from '../lib/api';

interface DashboardViewProps {
  userName: string;
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  dailyPlans: DailyPlanItem[];
  captures: CaptureItem[];
  missionMetaMap: Record<string, TaskMissionMeta>;
  cachedBriefing: MissionBriefingResponse | null;
  onUpdateBriefing: (briefing: MissionBriefingResponse) => void;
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
  onIntelligentReplan: () => void;
  onVoiceCapture: (blob: Blob, durationSeconds?: number) => void;
  onError: (msg: string) => void;
}

export function DashboardView({
  userName,
  tasks,
  focusSessions,
  dailyPlans,
  captures,
  missionMetaMap,
  cachedBriefing,
  onUpdateBriefing,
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
  onIntelligentReplan,
  onVoiceCapture,
  onError,
}: DashboardViewProps) {
  const { t } = useI18n();
  const [quickTitle, setQuickTitle] = useState('');
  const [addingQuick, setAddingQuick] = useState(false);

  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState('');

  const [question, setQuestion] = useState('');
  const [assistantReply, setAssistantReply] = useState('');
  const [assistantLoading, setAssistantLoading] = useState(false);
  const [assistantError, setAssistantError] = useState('');

  const today = todayDateKey();

  const stats = useMemo(() => {
    const dueToday = tasks.filter((t) => t.dueDate === today);
    const completedToday = tasks.filter(
      (t) => t.status === 'completed' && t.completedDateKey === today
    );
    const pendingAll = tasks.filter((t) => t.status === 'pending');
    const overdue = tasks.filter((t) => isTaskOverdue(t));
    const focusMinutesToday = focusSessions
      .filter((s) => s.mode === 'focus' && s.dateKey === today)
      .reduce((sum, s) => sum + s.completedMinutes, 0);

    const todayGoalCount = dueToday.length + completedToday.filter((t) => t.dueDate !== today).length;
    const completedForGoal = dueToday.filter((t) => t.status === 'completed').length + completedToday.filter((t) => t.dueDate !== today).length;
    const percentComplete =
      todayGoalCount > 0 ? Math.min(100, Math.round((completedForGoal / todayGoalCount) * 100)) : 0;

    const upcomingDeadlines = pendingAll
      .filter((t) => Boolean(t.dueDate))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59'))
      .slice(0, 5);

    const unprocessedCaptures = captures.filter((c) => c.status === 'unprocessed');

    return {
      dueTodayCount: dueToday.filter((t) => t.status === 'pending').length,
      completedTodayCount: completedToday.length,
      pendingCount: pendingAll.length,
      overdueCount: overdue.length,
      focusMinutesToday,
      percentComplete,
      upcomingDeadlines,
      unprocessedCaptures,
    };
  }, [tasks, focusSessions, captures, today]);

  const activePlan = useMemo(() => {
    const todayPlan = dailyPlans.find((p) => p.targetDate === today && p.accepted);
    if (todayPlan) return todayPlan;
    const anyToday = dailyPlans.find((p) => p.targetDate === today);
    if (anyToday) return anyToday;
    return dailyPlans[0] || null;
  }, [dailyPlans, today]);

  const topThreeMissions = useMemo(() => {
    if (cachedBriefing?.topThree?.length) {
      const resolved = cachedBriefing.topThree
        .map((item) => {
          const found = tasks.find((t) => t.id === item.taskId && t.status === 'pending');
          if (!found) return null;
          return {
            task: found,
            stage: resolveTaskStage(found, missionMetaMap[found.id]),
            reason: item.reason,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (resolved.length > 0) return resolved;
    }
    return rankTopMissions(tasks, missionMetaMap, activePlan, 3, today);
  }, [cachedBriefing, tasks, missionMetaMap, activePlan, today]);

  const timelineItems = useMemo(() => {
    if (activePlan && activePlan.slots.length > 0) {
      return activePlan.slots.slice(0, 6).map((slot) => ({
        id: slot.id,
        time: `${slot.scheduledStart}–${slot.scheduledEnd}`,
        title: slot.title,
        meta: slot.type === 'break' ? 'Recharge break' : `${slot.estimatedMinutes} min focus`,
        isBreak: slot.type === 'break',
      }));
    }
    return tasks
      .filter((t) => t.status === 'pending' && t.dueDate === today)
      .sort((a, b) => (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59'))
      .slice(0, 5)
      .map((t) => ({
        id: t.id,
        time: t.dueTime ? formatTimeLabel(t.dueTime) : 'Flexible',
        title: t.title,
        meta: `${t.estimatedMinutes || 30} min · ${t.category}`,
        isBreak: false,
      }));
  }, [activePlan, tasks, today]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTitle.trim()) return;
    setAddingQuick(true);
    try {
      await onQuickAddTask(quickTitle.trim());
      setQuickTitle('');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to add task.');
    } finally {
      setAddingQuick(false);
    }
  };

  const handleGenerateBriefing = async () => {
    if (isDemoMode) {
      onError('Sign in with Google to generate a live Sarvam AI mission briefing.');
      return;
    }
    if (!sarvamConfigured) {
      setBriefingError('Add SARVAM_API_KEY on the server to enable AI briefings.');
      return;
    }
    setBriefingLoading(true);
    setBriefingError('');
    try {
      const payload = {
        todayDate: today,
        language,
        unprocessedCapturesCount: stats.unprocessedCaptures.length,
        focusMinutesToday: stats.focusMinutesToday,
        planSummary: activePlan?.summary?.slice(0, 400) || '',
        tasks: tasks.slice(0, 40).map((t) => ({
          id: t.id,
          title: t.title,
          priority: t.priority,
          status: t.status,
          stage: resolveTaskStage(t, missionMetaMap[t.id]),
          dueDate: t.dueDate,
          dueTime: t.dueTime,
          estimatedMinutes: t.estimatedMinutes,
        })),
      };
      const res = await generateMissionBriefing(payload);
      onUpdateBriefing(res);
    } catch (err) {
      setBriefingError(err instanceof Error ? err.message : 'Could not generate briefing right now.');
    } finally {
      setBriefingLoading(false);
    }
  };

  const handleAskAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    if (isDemoMode) {
      setAssistantError('Sign in with Google to chat with TaskSaathi AI.');
      return;
    }
    setAssistantLoading(true);
    setAssistantError('');
    try {
      const topTitles = topThreeMissions
        .map((m) => `${m.task.title} (${m.task.priority}, due ${m.task.dueDate || 'none'})`)
        .join('; ');
      const contextSummary = [
        `Today: ${today}`,
        `Due today remaining: ${stats.dueTodayCount}`,
        `Completed today: ${stats.completedTodayCount}`,
        `Overdue: ${stats.overdueCount}`,
        `Unprocessed captures: ${stats.unprocessedCaptures.length}`,
        `Focus minutes today: ${stats.focusMinutesToday}`,
        topTitles ? `Top priorities: ${topTitles}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const res = await askTaskSaathiAssistant({
        question: question.trim(),
        contextSummary,
        language,
      });
      setAssistantReply(res.reply);
      setQuestion('');
    } catch (err) {
      setAssistantError(err instanceof Error ? err.message : 'Unable to reach TaskSaathi AI.');
    } finally {
      setAssistantLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Command Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
            {t.dashboard.title} &middot; {formatCurrentDateLabel()}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
            {formatGreeting(userName)}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {t.dashboard.subtitle}
          </p>
        </div>

        {/* Fast Action Strip */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <VoiceRecorderButton
            compact
            onRecordingComplete={onVoiceCapture}
            onError={onError}
          />
          <button
            type="button"
            onClick={() => onNavigate('capture')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            {t.nav.capture}
          </button>
          <button
            type="button"
            onClick={onIntelligentReplan}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {t.dashboard.replanAction}
          </button>
        </div>
      </div>

      {/* Mission Overview Hero Row (Single dark navy focal card + clean progress) */}
      <section className="rounded-2xl bg-[#0B1224] text-white p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6 border border-slate-800/80">
        <div className="space-y-3 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-violet-300">
            <Sparkles className="w-3.5 h-3.5" />
            <span>
              {cachedBriefing ? 'AI Mission Briefing' : 'Daily Mission Overview'}
            </span>
            <span className="text-slate-500">&middot;</span>
            <span className="text-slate-300 tabular-nums">
              {stats.dueTodayCount} active today &middot; {stats.overdueCount} overdue &middot;{' '}
              {stats.unprocessedCaptures.length} in inbox
            </span>
          </div>

          <h2 className="font-display text-xl sm:text-2xl font-semibold leading-snug text-white">
            {cachedBriefing
              ? cachedBriefing.headline
              : stats.dueTodayCount > 0
                ? `${stats.dueTodayCount} mission${stats.dueTodayCount === 1 ? '' : 's'} queued for today.`
                : 'Your slate is clear — capture or plan your next mission.'}
          </h2>

          <p className="text-sm text-slate-300 leading-relaxed">
            {cachedBriefing
              ? cachedBriefing.briefing
              : stats.unprocessedCaptures.length > 0
                ? `You have ${stats.unprocessedCaptures.length} unprocessed capture${stats.unprocessedCaptures.length === 1 ? '' : 's'} waiting in Capture Inbox and ${stats.focusMinutesToday} minutes of focus logged today.`
                : `You have logged ${stats.focusMinutesToday} minutes of deep focus today and completed ${stats.completedTodayCount} mission${stats.completedTodayCount === 1 ? '' : 's'}.`}
          </p>

          {cachedBriefing?.briefing && (
            <div className="bg-white/95 dark:bg-slate-900 rounded-xl px-3 py-1.5 text-slate-900 dark:text-slate-100 inline-block max-w-full">
              <TranslateControl
                text={`${cachedBriefing.headline}\n${cachedBriefing.briefing}`}
                isDemoMode={isDemoMode}
                label={t.common.translate}
              />
            </div>
          )}

          {cachedBriefing?.focusTip && (
            <p className="text-xs text-blue-300">
              Start here: {cachedBriefing.focusTip}
            </p>
          )}

          {briefingError && (
            <p className="text-xs text-amber-300" role="alert">
              {briefingError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => void handleGenerateBriefing()}
              disabled={briefingLoading || isDemoMode || !sarvamConfigured}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {briefingLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {cachedBriefing ? 'Refresh AI Briefing' : 'Generate AI Briefing'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('focus')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium whitespace-nowrap"
            >
              Open Focus &amp; Recap
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            {!sarvamConfigured && !isDemoMode && (
              <span className="text-[11px] text-slate-400">
                Requires SARVAM_API_KEY on server
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-6 shrink-0">
          <CircularProgress
            value={stats.percentComplete}
            size={112}
            strokeWidth={9}
            trackClass="stroke-slate-800"
            indicatorColor="#8B5CF6"
          >
            <span className="font-mono text-2xl font-bold text-white tabular-nums">
              {stats.percentComplete}%
            </span>
            <span className="text-[10px] text-slate-400">today</span>
          </CircularProgress>
          <div className="space-y-2 text-xs text-slate-300 tabular-nums">
            <div>
              <span className="font-mono text-base font-bold text-white block">
                {stats.completedTodayCount}
              </span>
              done today
            </div>
            <div>
              <span className="font-mono text-base font-bold text-blue-300 block">
                {stats.focusMinutesToday}m
              </span>
              focus logged
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Top 3 Priorities + Dynamic Timeline */}
        <div className="xl:col-span-7 space-y-6">
          {/* Top 3 Recommended Priorities */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Top three recommended priorities
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {cachedBriefing?.topThree?.length
                    ? 'Selected by Sarvam AI from your active missions.'
                    : 'Ordered by real deadline urgency, priority, and active progress.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0"
              >
                Mission Board
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {topThreeMissions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                No pending missions yet. Add one below or import from Capture Inbox.
              </p>
            ) : (
              <ol className="divide-y divide-slate-100 dark:divide-slate-800">
                {topThreeMissions.map(({ task, stage, reason }, idx) => (
                  <li key={task.id} className="py-3.5 first:pt-1 last:pb-1 flex items-start gap-3">
                    <span className="font-mono text-xs font-bold text-violet-700 dark:text-violet-400 pt-1 w-5 shrink-0 tabular-nums">
                      0{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onToggleTaskStatus(task)}
                      aria-label={`Mark "${task.title}" complete`}
                      className="mt-0.5 text-slate-400 hover:text-violet-700 dark:hover:text-violet-400 shrink-0"
                    >
                      {task.status === 'completed' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                      ) : (
                        <Circle className="w-5 h-5" />
                      )}
                    </button>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {MISSION_STAGE_META[stage].shortLabel}
                        {' · '}
                        {formatDueLabel(task.dueDate, task.dueTime)}
                        {task.estimatedMinutes > 0 ? ` · ${task.estimatedMinutes}m` : ''}
                      </p>
                      <p className="text-xs text-violet-700 dark:text-violet-300 mt-1">
                        {reason}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {/* Quick inline capture */}
            <form onSubmit={handleQuickAdd} className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex gap-2">
              <input
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                maxLength={160}
                placeholder="Quick add a mission for today..."
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
              <button
                type="submit"
                disabled={addingQuick || !quickTitle.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-violet-700 hover:bg-slate-800 dark:hover:bg-violet-600 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </form>
          </section>

          {/* Dynamic Daily Mission Timeline */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Daily mission timeline
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {activePlan
                    ? activePlan.planTitle
                    : 'Scheduled from your tasks due today — open Plan Studio to optimize blocks.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('planner')}
                className="inline-flex items-center gap-1 text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap shrink-0"
              >
                Plan Studio
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {timelineItems.length === 0 ? (
              <div className="py-6 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  No timed blocks for today yet.
                </p>
                <button
                  type="button"
                  onClick={onIntelligentReplan}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Build today&apos;s plan from active missions
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {timelineItems.map((item) => (
                  <div key={item.id} className="flex items-start gap-4">
                    <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums w-28 shrink-0 pt-0.5">
                      {item.time}
                    </span>
                    <div className="flex flex-col items-center shrink-0 pt-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          item.isBreak ? 'bg-slate-300 dark:bg-slate-600' : 'bg-violet-600 dark:bg-violet-400'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1 pb-3 border-b border-slate-100 dark:border-slate-800 last:border-b-0">
                      <p
                        className={`text-sm ${
                          item.isBreak
                            ? 'text-slate-500 dark:text-slate-400 italic'
                            : 'font-medium text-slate-900 dark:text-slate-100'
                        }`}
                      >
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                        {item.meta}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Capture Inbox Preview + Upcoming Deadlines + Contextual Assistant */}
        <div className="xl:col-span-5 space-y-6">
          {/* Unprocessed Capture Inbox */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <Inbox className="w-4 h-4 text-violet-700 dark:text-violet-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Unprocessed captures
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('capture')}
                className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
              >
                Open inbox
              </button>
            </div>

            {stats.unprocessedCaptures.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                All captured notes and voice memos have been reviewed.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {stats.unprocessedCaptures.slice(0, 3).map((cap) => (
                  <li key={cap.id} className="py-2.5 first:pt-1 last:pb-1">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {cap.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                      {CAPTURE_SOURCE_LABELS[cap.sourceType]} &middot; {cap.sourceLabel}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Upcoming Deadlines */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                  Upcoming deadlines
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
              >
                All missions
              </button>
            </div>

            {stats.upcomingDeadlines.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-3">
                No upcoming deadlines scheduled.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {stats.upcomingDeadlines.map((task) => {
                  const overdue = isTaskOverdue(task);
                  return (
                    <li key={task.id} className="py-2.5 first:pt-1 last:pb-1 flex items-center justify-between gap-3">
                      <span className="text-sm text-slate-800 dark:text-slate-200 truncate">
                        {task.title}
                      </span>
                      <span
                        className={`font-mono text-xs tabular-nums whitespace-nowrap shrink-0 ${
                          overdue
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {formatDueLabel(task.dueDate, task.dueTime)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Contextual AI Assistant */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Contextual Saathi assistant
              </h2>
              <button
                type="button"
                onClick={onOpenCoach}
                className="text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap"
              >
                Stuck? Coach
              </button>
            </div>

            <form onSubmit={handleAskAssistant} className="flex gap-2">
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                maxLength={500}
                placeholder="Ask what to tackle next..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
              <button
                type="submit"
                disabled={assistantLoading || !question.trim()}
                aria-label="Send question"
                className="px-3.5 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white disabled:opacity-50"
              >
                {assistantLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </form>

            {assistantError && (
              <p className="text-xs text-red-600 dark:text-red-400" role="alert">
                {assistantError}
              </p>
            )}
            {assistantReply && (
              <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                {assistantReply}
              </p>
            )}
          </section>
        </div>
      </div>

      {hasMoreRecords && onLoadMoreRecords && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Showing metrics from {tasks.length}
            {typeof totalTaskCount === 'number' ? `/${totalTaskCount}` : ''} loaded tasks.
          </span>
          <button
            type="button"
            onClick={onLoadMoreRecords}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 font-medium whitespace-nowrap"
          >
            Load older records
          </button>
        </div>
      )}
    </div>
  );
}
