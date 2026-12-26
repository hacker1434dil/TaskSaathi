import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck2, Check, Coffee, Loader2, Plus, RefreshCw } from 'lucide-react';
import type { DailyPlanItem, PlanSlot, SupportedLanguageCode, TaskItem } from '../types';
import { generateDailyPlan } from '../lib/api';
import { formatTimeLabel, todayDateKey } from '../lib/dates';
import { sanitizeSlots } from '../lib/validation';
import { recalculateSlotDuration, validateSchedule } from '../lib/planner';
import { buildReplanPromptFromTasks, buildWeeklyHorizon } from '../lib/missions';

interface PlannerViewProps {
  tasks?: TaskItem[];
  prefillNonce?: number;
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  defaultStart: string;
  defaultEnd: string;
  defaultBreak: number;
  savedPlans: DailyPlanItem[];
  hasMorePlans?: boolean;
  onLoadMorePlans?: () => void;
  onAcceptPlan: (plan: {
    planTitle: string;
    summary: string;
    targetDate: string;
    availableStart: string;
    availableEnd: string;
    slots: PlanSlot[];
    isDemo: boolean;
  }) => Promise<void>;
  onAddSlotsToTasks: (slots: PlanSlot[], targetDate: string) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function PlannerView({
  tasks = [],
  prefillNonce = 0,
  language,
  sarvamConfigured,
  isDemoMode,
  defaultStart,
  defaultEnd,
  defaultBreak,
  savedPlans,
  hasMorePlans = false,
  onLoadMorePlans,
  onAcceptPlan,
  onAddSlotsToTasks,
  onToast,
}: PlannerViewProps) {
  const [naturalInput, setNaturalInput] = useState('');
  const [deadlines, setDeadlines] = useState('');
  const [availableStart, setAvailableStart] = useState(defaultStart || '09:00');
  const [availableEnd, setAvailableEnd] = useState(defaultEnd || '18:00');
  const [breakMinutes, setBreakMinutes] = useState(defaultBreak || 10);
  const [priorityNotes, setPriorityNotes] = useState('');
  const [preferredHours, setPreferredHours] = useState('Morning for deep focus work');
  const [targetDate, setTargetDate] = useState(todayDateKey());

  const [generating, setGenerating] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');

  const [draftPlan, setDraftPlan] = useState<{
    planTitle: string;
    summary: string;
    availableStart: string;
    availableEnd: string;
    slots: PlanSlot[];
  } | null>(null);
  const [selectedSlotIds, setSelectedSlotIds] = useState<string[]>([]);

  const scheduleValidation = useMemo(() => {
    if (!draftPlan) return null;
    return validateSchedule(draftPlan.slots, availableStart, availableEnd);
  }, [draftPlan, availableStart, availableEnd]);

  const weeklyHorizon = useMemo(() => buildWeeklyHorizon(tasks, 0, 7), [tasks]);

  const handleImportPending = () => {
    const prompt = buildReplanPromptFromTasks(tasks, targetDate);
    if (!prompt.naturalLanguageInput.trim()) {
      onToast('info', 'No pending missions to import yet. Add tasks on your Mission Board first.');
      return;
    }
    setNaturalInput(prompt.naturalLanguageInput);
    setDeadlines(prompt.deadlines);
    setPriorityNotes(prompt.priorityNotes);
    onToast('success', 'Imported active missions into Plan Studio. Adjust hours and generate your plan.');
  };

  useEffect(() => {
    if (prefillNonce > 0) {
      const prompt = buildReplanPromptFromTasks(tasks, targetDate);
      if (prompt.naturalLanguageInput.trim()) {
        setNaturalInput(prompt.naturalLanguageInput);
        setDeadlines(prompt.deadlines);
        setPriorityNotes(prompt.priorityNotes);
      }
    }
  }, [prefillNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGenerate = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!naturalInput.trim()) {
      setError('Describe the tasks you want to schedule for the day.');
      return;
    }
    if (isDemoMode) {
      setError('Sign in with Google to generate live daily schedules with Sarvam 105B.');
      return;
    }
    setGenerating(true);
    setError('');
    try {
      const result = await generateDailyPlan({
        naturalLanguageInput: naturalInput.trim(),
        deadlines: deadlines.trim(),
        availableStart,
        availableEnd,
        breakMinutes,
        priorityNotes: priorityNotes.trim(),
        preferredHours: preferredHours.trim(),
        targetDate,
        language,
      });
      const cleanSlots = sanitizeSlots(result.tasks).map(recalculateSlotDuration);
      setDraftPlan({
        planTitle: result.planTitle,
        summary: result.summary,
        availableStart: result.availableStart,
        availableEnd: result.availableEnd,
        slots: cleanSlots,
      });
      setSelectedSlotIds(cleanSlots.filter((s) => s.type === 'task').map((s) => s.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate your daily plan.');
    } finally {
      setGenerating(false);
    }
  };

  const updateSlotField = (id: string, field: 'scheduledStart' | 'scheduledEnd' | 'title', value: string) => {
    setDraftPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slots: prev.slots.map((slot) => {
          if (slot.id !== id) return slot;
          const updated = { ...slot, [field]: value };
          if (field === 'scheduledStart' || field === 'scheduledEnd') {
            return recalculateSlotDuration(updated);
          }
          return updated;
        }),
      };
    });
  };

  const toggleSlotSelected = (id: string) => {
    setSelectedSlotIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleAcceptCompletePlan = async () => {
    if (!draftPlan) return;
    const finalSlots = draftPlan.slots.map(recalculateSlotDuration);
    const validation = validateSchedule(finalSlots, availableStart, availableEnd);
    if (!validation.valid) {
      onToast('error', validation.errors[0] || 'Please fix schedule conflicts before accepting.');
      return;
    }

    setAccepting(true);
    try {
      await onAcceptPlan({
        planTitle: draftPlan.planTitle,
        summary: draftPlan.summary,
        targetDate,
        availableStart,
        availableEnd,
        slots: sanitizeSlots(finalSlots).map(recalculateSlotDuration),
        isDemo: false,
      });
      onToast('success', 'Plan saved to your accepted schedules.');
      setDraftPlan(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save the schedule.');
    } finally {
      setAccepting(false);
    }
  };

  const handleAddSelectedTasks = async () => {
    if (!draftPlan) return;
    const finalSlots = draftPlan.slots.map(recalculateSlotDuration);
    const validation = validateSchedule(finalSlots, availableStart, availableEnd);
    if (!validation.valid) {
      onToast('error', validation.errors[0] || 'Please fix schedule conflicts before adding tasks.');
      return;
    }

    const chosen = finalSlots.filter((s) => s.type === 'task' && selectedSlotIds.includes(s.id));
    if (chosen.length === 0) {
      onToast('info', 'Select at least one task slot to add to My Tasks.');
      return;
    }
    setAccepting(true);
    try {
      await onAddSlotsToTasks(chosen, targetDate);
      onToast('success', `Added ${chosen.length} task${chosen.length === 1 ? '' : 's'} to My Tasks.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not add selected tasks.');
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
            Prioritize &rarr; Plan &rarr; Execute
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
            Plan Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Turn active missions or natural language into a conflict-free daily schedule. Nothing is saved until you approve.
          </p>
        </div>
        {tasks.some((t) => t.status === 'pending') && (
          <button
            type="button"
            onClick={handleImportPending}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-violet-300 dark:border-violet-800 text-violet-800 dark:text-violet-300 hover:bg-violet-50 dark:hover:bg-violet-950/40 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Import pending missions
          </button>
        )}
      </div>

      {/* 7-Day Mission Horizon */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-2 mb-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            7-day mission horizon
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Select a day to target your schedule
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {weeklyHorizon.map((day) => {
            const selected = targetDate === day.dateKey;
            return (
              <button
                key={day.dateKey}
                type="button"
                onClick={() => setTargetDate(day.dateKey)}
                className={`text-left p-3 rounded-xl border transition-colors ${
                  selected
                    ? 'border-violet-600 bg-violet-50/70 dark:bg-violet-950/40'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-1">
                  <span className={`text-xs font-semibold ${day.isToday ? 'text-violet-700 dark:text-violet-400' : 'text-slate-700 dark:text-slate-300'}`}>
                    {day.isToday ? 'Today' : day.weekday}
                  </span>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {day.dayNum}
                  </span>
                </div>
                <p className="font-mono text-xs text-slate-900 dark:text-slate-100 tabular-nums mt-2">
                  {day.tasks.length} {day.tasks.length === 1 ? 'task' : 'tasks'}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {day.totalMinutes > 0 ? `~${day.totalMinutes}m planned` : 'Open day'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {!sarvamConfigured && (
        <div className="px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          Live schedule generation requires <code className="font-mono">SARVAM_API_KEY</code> in Settings &rarr; Secrets.
          Previously saved or sample plans appear below.
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Input Form */}
        <form
          onSubmit={handleGenerate}
          className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
        >
          <div>
            <label htmlFor="plan-nl" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5">
              What do you need to get done?
            </label>
            <textarea
              id="plan-nl"
              rows={4}
              value={naturalInput}
              onChange={(e) => setNaturalInput(e.target.value)}
              maxLength={2000}
              placeholder="I have to complete my college assignment, study Java for two hours, prepare a presentation and exercise for 30 minutes. I am free from 9 AM to 6 PM."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600 resize-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="plan-date" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Schedule date
              </label>
              <input
                id="plan-date"
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
            </div>
            <div>
              <label htmlFor="plan-break" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Break length (min)
              </label>
              <input
                id="plan-break"
                type="number"
                min={0}
                max={60}
                value={breakMinutes}
                onChange={(e) => setBreakMinutes(Number(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="plan-start" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Available from
              </label>
              <input
                id="plan-start"
                type="time"
                value={availableStart}
                onChange={(e) => setAvailableStart(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
            </div>
            <div>
              <label htmlFor="plan-end" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Available until
              </label>
              <input
                id="plan-end"
                type="time"
                value={availableEnd}
                onChange={(e) => setAvailableEnd(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="plan-deadlines" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Deadlines (optional)
            </label>
            <input
              id="plan-deadlines"
              type="text"
              value={deadlines}
              onChange={(e) => setDeadlines(e.target.value)}
              maxLength={800}
              placeholder="e.g., Assignment due by 5 PM"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            />
          </div>

          <div>
            <label htmlFor="plan-priority" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Priority notes (optional)
            </label>
            <input
              id="plan-priority"
              type="text"
              value={priorityNotes}
              onChange={(e) => setPriorityNotes(e.target.value)}
              maxLength={600}
              placeholder="e.g., Assignment is highest priority"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            />
          </div>

          <div>
            <label htmlFor="plan-hours" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Preferred working hours
            </label>
            <input
              id="plan-hours"
              type="text"
              value={preferredHours}
              onChange={(e) => setPreferredHours(e.target.value)}
              maxLength={200}
              placeholder="e.g., Deep study before lunch"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            />
          </div>

          {error && (
            <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={generating}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck2 className="w-4 h-4" />}
            {generating ? 'Generating plan...' : 'Generate My Plan'}
          </button>
        </form>

        {/* Interactive Timeline Output */}
        <div className="xl:col-span-7 space-y-6">
          {draftPlan ? (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <div>
                  <p className="text-xs font-medium text-violet-700 dark:text-violet-400 mb-1">
                    Draft schedule — review before saving
                  </p>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    {draftPlan.planTitle}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">
                    {draftPlan.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleGenerate()}
                  disabled={generating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Regenerate
                </button>
              </div>

              <div className="space-y-3">
                {draftPlan.slots.map((slot) => {
                  const slotIssues = scheduleValidation?.slotErrors[slot.id] || [];
                  const hasSlotError = slotIssues.length > 0;
                  return (
                    <div
                      key={slot.id}
                      className={`p-4 rounded-xl border ${
                        hasSlotError
                          ? 'bg-red-50/60 dark:bg-red-950/20 border-red-300 dark:border-red-800'
                          : slot.type === 'break'
                            ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                        {slot.type === 'task' ? (
                          <input
                            type="checkbox"
                            checked={selectedSlotIds.includes(slot.id)}
                            onChange={() => toggleSlotSelected(slot.id)}
                            aria-label={`Select ${slot.title} to add to My Tasks`}
                            className="rounded border-slate-300 text-violet-700 focus:ring-violet-600 shrink-0"
                          />
                        ) : (
                          <Coffee className="w-4 h-4 text-slate-400 shrink-0" />
                        )}

                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="time"
                            value={slot.scheduledStart}
                            onChange={(e) => updateSlotField(slot.id, 'scheduledStart', e.target.value)}
                            aria-label="Start time"
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
                          />
                          <span className="text-xs text-slate-400">–</span>
                          <input
                            type="time"
                            value={slot.scheduledEnd}
                            onChange={(e) => updateSlotField(slot.id, 'scheduledEnd', e.target.value)}
                            aria-label="End time"
                            className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs font-mono tabular-nums text-slate-800 dark:text-slate-200"
                          />
                        </div>

                        <input
                          type="text"
                          value={slot.title}
                          onChange={(e) => updateSlotField(slot.id, 'title', e.target.value)}
                          aria-label="Slot title"
                          className="flex-1 min-w-0 bg-transparent text-sm font-medium text-slate-900 dark:text-slate-100 border-b border-transparent focus:border-violet-600 outline-none"
                        />

                        <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                          {slot.type === 'break'
                            ? `Break · ${slot.estimatedMinutes}m`
                            : `${slot.priority.charAt(0).toUpperCase() + slot.priority.slice(1)} · ${slot.estimatedMinutes}m`}
                        </span>
                      </div>

                      {hasSlotError && (
                        <p className="mt-2 pl-7 text-xs text-red-700 dark:text-red-400" role="alert">
                          {slotIssues[0]}
                        </p>
                      )}

                      {slot.steps.length > 0 && (
                        <ul className="mt-2.5 pl-7 space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc">
                          {slot.steps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>

              {scheduleValidation && !scheduleValidation.valid && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300 space-y-1"
                >
                  <p className="font-semibold">Fix these schedule issues before saving:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {scheduleValidation.errors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={handleAddSelectedTasks}
                  disabled={accepting || (scheduleValidation ? !scheduleValidation.valid : false)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" />
                  Add Selected to My Tasks
                </button>
                <button
                  type="button"
                  onClick={handleAcceptCompletePlan}
                  disabled={accepting || (scheduleValidation ? !scheduleValidation.valid : false)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold whitespace-nowrap disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  {accepting ? 'Saving...' : 'Accept Complete Plan'}
                </button>
              </div>
            </section>
          ) : (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-2">
                {savedPlans.length > 0 ? 'Your accepted schedules' : 'Your timeline will appear here'}
              </h2>
              {savedPlans.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  Enter your tasks and available hours on the left, then click <strong>Generate My Plan</strong>.
                  You can adjust any time slot before accepting it.
                </p>
              ) : (
                <div className="space-y-6 mt-4">
                  {savedPlans.slice(0, 3).map((plan) => (
                    <div key={plan.id} className="pt-4 first:pt-0 border-t first:border-t-0 border-slate-100 dark:border-slate-800">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1">
                        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {plan.planTitle}
                          {plan.isDemo && (
                            <span className="ml-2 text-xs font-normal text-slate-400">(Sample Preview)</span>
                          )}
                        </h3>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {plan.targetDate} · {formatTimeLabel(plan.availableStart)} – {formatTimeLabel(plan.availableEnd)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mb-3">
                        {plan.summary}
                      </p>
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                        {plan.slots.map((slot) => (
                          <li key={slot.id} className="py-2 flex items-center justify-between gap-4 text-sm">
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                                {formatTimeLabel(slot.scheduledStart)} – {formatTimeLabel(slot.scheduledEnd)}
                              </span>
                              <span className={`truncate ${slot.type === 'break' ? 'text-slate-500 dark:text-slate-400 italic' : 'text-slate-900 dark:text-slate-100 font-medium'}`}>
                                {slot.title}
                              </span>
                            </div>
                            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {slot.estimatedMinutes}m
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {hasMorePlans && onLoadMorePlans && (
                    <button
                      type="button"
                      onClick={onLoadMorePlans}
                      className="w-full py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Load older plans
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
