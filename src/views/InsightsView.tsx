import { useMemo, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  FocusSessionItem,
  SupportedLanguageCode,
  TaskItem,
  TaskMissionMeta,
} from '../types';
import { calculateStreakDays, getLast7DayKeys, isTaskOverdue, todayDateKey } from '../lib/dates';
import { MISSION_STAGE_META, MISSION_STAGE_ORDER, resolveTaskStage } from '../lib/missions';
import { generateWeeklySummary } from '../lib/api';
import { useI18n } from '../i18n';
import { TranslateControl } from '../components/TranslateControl';

interface InsightsViewProps {
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  missionMetaMap?: Record<string, TaskMissionMeta>;
  hasMoreRecords?: boolean;
  totalTaskCount?: number | null;
  totalSessionCount?: number | null;
  onLoadMoreRecords?: () => void;
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
}

export function InsightsView({
  tasks,
  focusSessions,
  missionMetaMap = {},
  hasMoreRecords = false,
  totalTaskCount = null,
  totalSessionCount = null,
  onLoadMoreRecords,
  language,
  sarvamConfigured,
  isDemoMode,
}: InsightsViewProps) {
  const { t } = useI18n();
  const [aiSummary, setAiSummary] = useState('');
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  const metrics = useMemo(() => {
    const today = todayDateKey();
    const days = getLast7DayKeys();

    const completedToday = tasks.filter((t) => t.status === 'completed' && t.completedDateKey === today).length;
    const completedTotal = tasks.filter((t) => t.status === 'completed').length;
    const pendingTotal = tasks.filter((t) => t.status === 'pending').length;
    const overdueTotal = tasks.filter((t) => isTaskOverdue(t)).length;

    const dailyBreakdown = days.map((d) => {
      const completed = tasks.filter((t) => t.status === 'completed' && t.completedDateKey === d.key).length;
      const focusMinutes = focusSessions
        .filter((s) => s.mode === 'focus' && s.dateKey === d.key)
        .reduce((sum, s) => sum + s.completedMinutes, 0);
      return {
        key: d.key,
        day: d.shortLabel,
        fullLabel: d.fullLabel,
        completed,
        focusMinutes,
      };
    });

    const completedThisWeek = dailyBreakdown.reduce((sum, d) => sum + d.completed, 0);
    const focusMinutesThisWeek = dailyBreakdown.reduce((sum, d) => sum + d.focusMinutes, 0);
    const streakDays = calculateStreakDays(tasks, focusSessions);

    const bestDay = dailyBreakdown.reduce(
      (best, cur) => (cur.completed + cur.focusMinutes / 30 > best.score ? { label: cur.fullLabel, score: cur.completed + cur.focusMinutes / 30 } : best),
      { label: 'No activity yet', score: 0 }
    );

    return {
      completedToday,
      completedTotal,
      pendingTotal,
      overdueTotal,
      completedThisWeek,
      focusMinutesThisWeek,
      streakDays,
      mostProductiveDay: bestDay.score > 0 ? bestDay.label : 'No activity yet',
      dailyBreakdown,
    };
  }, [tasks, focusSessions]);

  const statusPieData = [
    { name: 'Completed', value: metrics.completedTotal, color: '#059669' },
    { name: 'Pending', value: metrics.pendingTotal, color: '#6d28d9' },
  ].filter((d) => d.value > 0);

  const stageCounts = useMemo(() => {
    const counts = {
      captured: 0,
      reviewed: 0,
      planned: 0,
      in_progress: 0,
      completed: 0,
    };
    for (const task of tasks) {
      const stage = resolveTaskStage(task, missionMetaMap[task.id]);
      counts[stage] += 1;
    }
    return counts;
  }, [tasks, missionMetaMap]);

  const handleGenerateSummary = async () => {
    setLoadingSummary(true);
    setSummaryError('');
    try {
      const res = await generateWeeklySummary({
        metrics: {
          completedThisWeek: metrics.completedThisWeek,
          pendingTotal: metrics.pendingTotal,
          overdueTotal: metrics.overdueTotal,
          focusMinutesThisWeek: metrics.focusMinutesThisWeek,
          streakDays: metrics.streakDays,
          mostProductiveDay: metrics.mostProductiveDay,
          dailyBreakdown: metrics.dailyBreakdown.map((d) => ({
            day: d.day,
            completed: d.completed,
            focusMinutes: d.focusMinutes,
          })),
        },
        language,
      });
      setAiSummary(res.summary);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to generate weekly summary.');
    } finally {
      setLoadingSummary(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.insights.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          {t.insights.subtitle}
        </p>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Completed today', value: `${metrics.completedToday}`, sub: 'tasks finished' },
          { label: 'Completed this week', value: `${metrics.completedThisWeek}`, sub: 'last 7 days' },
          { label: 'Focus time this week', value: `${metrics.focusMinutesThisWeek}m`, sub: 'deep work logged' },
          { label: 'Current streak', value: `${metrics.streakDays}d`, sub: 'active consecutive days' },
        ].map((item) => (
          <div
            key={item.label}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5"
          >
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{item.label}</span>
            <div className="font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
              {item.value}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 mt-1 block">{item.sub}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Weekly Progress Chart */}
        <section className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Daily completions &amp; focus minutes
            </h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Most productive day: <strong className="text-slate-800 dark:text-slate-200">{metrics.mostProductiveDay}</strong>
            </span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={metrics.dailyBreakdown} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #cbd5e1', fontSize: '12px' }} />
                <Bar yAxisId="left" dataKey="completed" name="Tasks completed" fill="#6d28d9" radius={[6, 6, 0, 0]} />
                <Bar yAxisId="right" dataKey="focusMinutes" name="Focus minutes" fill="#2563eb" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Completed vs Pending */}
        <section className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 flex flex-col">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-2">
            Completed vs pending
          </h2>
          {statusPieData.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 py-10">
              Add tasks to see your breakdown.
            </div>
          ) : (
            <>
              <div className="h-48 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusPieData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={78}
                      paddingAngle={3}
                    >
                      {statusPieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 space-y-1.5 text-sm">
                <div className="flex justify-between text-slate-700 dark:text-slate-300">
                  <span>Completed</span>
                  <span className="font-mono font-semibold tabular-nums">{metrics.completedTotal}</span>
                </div>
                <div className="flex justify-between text-slate-700 dark:text-slate-300">
                  <span>Pending</span>
                  <span className="font-mono font-semibold tabular-nums">{metrics.pendingTotal}</span>
                </div>
                <div className="flex justify-between text-slate-700 dark:text-slate-300">
                  <span>Overdue</span>
                  <span className="font-mono font-semibold tabular-nums text-red-600 dark:text-red-400">
                    {metrics.overdueTotal}
                  </span>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* Mission Pipeline Funnel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Mission pipeline breakdown
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {tasks.length} total missions across 5 stages
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          {MISSION_STAGE_ORDER.map((stage) => {
            const count = stageCounts[stage];
            const pct = tasks.length > 0 ? Math.round((count / tasks.length) * 100) : 0;
            return (
              <div key={stage} className="space-y-2">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {MISSION_STAGE_META[stage].label}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                    {count}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      stage === 'completed' ? 'bg-emerald-600' : 'bg-violet-600'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* AI Weekly Summary */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.insights.weeklySummary}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Generated strictly from your real metrics above using Sarvam 105B.
            </p>
          </div>
          <button
            type="button"
            onClick={handleGenerateSummary}
            disabled={loadingSummary || isDemoMode || !sarvamConfigured}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium whitespace-nowrap disabled:opacity-50"
          >
            {loadingSummary ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {loadingSummary ? t.common.loading : t.insights.generateSummary}
          </button>
        </div>

        {!sarvamConfigured && (
          <p className="text-xs text-amber-800 dark:text-amber-300 mt-3">
            {t.errors.sarvamMissing}
          </p>
        )}
        {summaryError && (
          <p className="text-sm text-red-600 dark:text-red-400 mt-3" role="alert">
            {summaryError}
          </p>
        )}
        {aiSummary && (
          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {aiSummary}
            </p>
            <TranslateControl text={aiSummary} isDemoMode={isDemoMode} />
          </div>
        )}
      </section>

      {hasMoreRecords && onLoadMoreRecords && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          <span>
            Showing metrics from {tasks.length}
            {typeof totalTaskCount === 'number' ? `/${totalTaskCount}` : ''} tasks and {focusSessions.length}
            {typeof totalSessionCount === 'number' ? `/${totalSessionCount}` : ''} focus sessions. Load older records for complete totals.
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
