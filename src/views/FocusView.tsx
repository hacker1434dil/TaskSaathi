import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Loader2, Pause, Play, RotateCcw, Sparkles, Volume2 } from 'lucide-react';
import { CircularProgress } from '../components/CircularProgress';
import type {
  BulbulSpeakerId,
  FocusModeType,
  FocusSessionItem,
  MissionBriefingResponse,
  SupportedLanguageCode,
  TaskItem,
} from '../types';
import { formatCurrentDateLabel, todayDateKey } from '../lib/dates';
import { persistFocusSessionSafely } from '../lib/focus';
import { buildPlainTextRecap } from '../lib/missions';
import { synthesizeSpeech } from '../lib/api';
import { useI18n } from '../i18n';

interface FocusViewProps {
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  cachedBriefing?: MissionBriefingResponse | null;
  language?: SupportedLanguageCode;
  speaker?: BulbulSpeakerId;
  sarvamConfigured?: boolean;
  isDemoMode?: boolean;
  hasMoreSessions?: boolean;
  totalSessionCount?: number | null;
  onLoadMoreSessions?: () => void;
  defaultFocusMinutes: number;
  defaultShortBreakMinutes: number;
  defaultLongBreakMinutes: number;
  notificationsEnabled: boolean;
  presetDurationMinutes: number | null;
  presetTaskTitle: string | null;
  onClearPreset: () => void;
  onSaveSession: (session: {
    taskId: string;
    taskTitle: string;
    mode: FocusModeType;
    durationMinutes: number;
    completedMinutes: number;
    dateKey: string;
  }) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function FocusView({
  tasks,
  focusSessions,
  cachedBriefing = null,
  language = 'en-IN',
  speaker = 'shubh_enhi_ads',
  sarvamConfigured = false,
  isDemoMode = false,
  hasMoreSessions = false,
  totalSessionCount = null,
  onLoadMoreSessions,
  defaultFocusMinutes,
  defaultShortBreakMinutes,
  defaultLongBreakMinutes,
  notificationsEnabled,
  presetDurationMinutes,
  presetTaskTitle,
  onClearPreset,
  onSaveSession,
  onToast,
}: FocusViewProps) {
  const [mode, setMode] = useState<FocusModeType>('focus');
  const [durationMinutes, setDurationMinutes] = useState(defaultFocusMinutes || 25);
  const [customMinutesInput, setCustomMinutesInput] = useState(String(defaultFocusMinutes || 25));
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [customTaskLabel, setCustomTaskLabel] = useState('');

  const [running, setRunning] = useState(false);
  const [remainingMs, setRemainingMs] = useState((defaultFocusMinutes || 25) * 60 * 1000);
  const [savingSession, setSavingSession] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [backdropFailed, setBackdropFailed] = useState(false);
  const { t } = useI18n();
  const [recapSpeaking, setRecapSpeaking] = useState(false);
  const [recapSpeed, setRecapSpeed] = useState<number>(1.0);
  const [copiedRecap, setCopiedRecap] = useState(false);
  const recapAudioRef = useRef<HTMLAudioElement | null>(null);
  const recapUrlRef = useRef<string | null>(null);

  // Use reliable target end timestamp instead of decrementing blindly.
  const endTimeRef = useRef<number | null>(null);
  const completedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recapAudioRef.current) {
        recapAudioRef.current.pause();
        recapAudioRef.current = null;
      }
      if (recapUrlRef.current) {
        URL.revokeObjectURL(recapUrlRef.current);
        recapUrlRef.current = null;
      }
    };
  }, []);

  const totalMs = durationMinutes * 60 * 1000;
  const pendingTasks = useMemo(() => tasks.filter((t) => t.status === 'pending'), [tasks]);

  // Apply 5-minute focus preset when launched from Procrastination Coach
  useEffect(() => {
    if (presetDurationMinutes && presetDurationMinutes >= 1) {
      endTimeRef.current = null;
      completedRef.current = false;
      setRunning(false);
      setMode('focus');
      setDurationMinutes(presetDurationMinutes);
      setCustomMinutesInput(String(presetDurationMinutes));
      setRemainingMs(presetDurationMinutes * 60 * 1000);
      setSaveError('');
      if (presetTaskTitle) {
        setSelectedTaskId('');
        setCustomTaskLabel(presetTaskTitle);
      }
      onClearPreset();
    }
  }, [presetDurationMinutes, presetTaskTitle, onClearPreset]);

  useEffect(() => {
    if (!running) return;

    const completeAndPersist = async () => {
      const linkedTask = tasks.find((t) => t.id === selectedTaskId);
      const taskTitle = linkedTask?.title || customTaskLabel.trim() || 'Focused session';

      if (mountedRef.current) {
        setSavingSession(true);
        setSaveError('');
      }

      const result = await persistFocusSessionSafely(onSaveSession, {
        taskId: linkedTask?.id || '',
        taskTitle: taskTitle.slice(0, 160),
        mode,
        durationMinutes,
        completedMinutes: durationMinutes,
        dateKey: todayDateKey(),
      });

      if (mountedRef.current) {
        setSavingSession(false);
      }

      if (result.ok) {
        onToast(
          'success',
          mode === 'focus'
            ? 'Focus session complete and saved!'
            : 'Break finished—ready for your next step?'
        );
      } else {
        const message = `Session finished, but could not save to history: ${result.error}`;
        if (mountedRef.current) {
          setSaveError(message);
        }
        onToast('error', message);
      }

      const label =
        mode === 'focus' ? 'Focus session complete!' : 'Break finished—ready for your next step?';

      if (
        notificationsEnabled &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification('TaskSaathi Timer', {
            body: result.ok
              ? `${label} (${durationMinutes} min)`
              : `${label} (${durationMinutes} min) — could not save to history.`,
          });
        } catch {
          // Browser may block notifications in some sandboxed contexts
        }
      }
    };

    const interval = window.setInterval(() => {
      if (!endTimeRef.current) return;
      const diff = Math.max(0, endTimeRef.current - Date.now());
      setRemainingMs(diff);
      if (diff === 0 && !completedRef.current) {
        completedRef.current = true;
        endTimeRef.current = null;
        setRunning(false);
        void completeAndPersist();
      }
    }, 200);
    return () => {
      window.clearInterval(interval);
    };
  }, [running, tasks, selectedTaskId, customTaskLabel, mode, durationMinutes, notificationsEnabled, onSaveSession, onToast]);

  const switchMode = (nextMode: FocusModeType) => {
    endTimeRef.current = null;
    completedRef.current = false;
    setRunning(false);
    setSaveError('');
    setMode(nextMode);
    const mins =
      nextMode === 'focus'
        ? defaultFocusMinutes || 25
        : nextMode === 'short_break'
          ? defaultShortBreakMinutes || 5
          : defaultLongBreakMinutes || 15;
    setDurationMinutes(mins);
    setCustomMinutesInput(String(mins));
    setRemainingMs(mins * 60 * 1000);
  };

  const handleStartPause = () => {
    if (running) {
      if (endTimeRef.current) {
        setRemainingMs(Math.max(0, endTimeRef.current - Date.now()));
      }
      endTimeRef.current = null;
      setRunning(false);
    } else {
      if (remainingMs <= 0) {
        setRemainingMs(totalMs);
      }
      completedRef.current = false;
      setSaveError('');
      endTimeRef.current = Date.now() + (remainingMs > 0 ? remainingMs : totalMs);
      setRunning(true);
    }
  };

  const handleReset = () => {
    endTimeRef.current = null;
    completedRef.current = false;
    setRunning(false);
    setSaveError('');
    setRemainingMs(totalMs);
  };

  const applyCustomDuration = () => {
    const parsed = Number(customMinutesInput);
    if (!customMinutesInput.trim() || !Number.isFinite(parsed) || parsed < 1 || parsed > 180) {
      onToast('error', 'Enter a custom duration between 1 and 180 minutes.');
      return;
    }
    const clamped = Math.round(parsed);
    endTimeRef.current = null;
    completedRef.current = false;
    setRunning(false);
    setSaveError('');
    setDurationMinutes(clamped);
    setCustomMinutesInput(String(clamped));
    setRemainingMs(clamped * 60 * 1000);
  };

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  const percentElapsed = totalMs > 0 ? ((totalMs - remainingMs) / totalMs) * 100 : 0;

  const focusOnlySessions = focusSessions.filter((s) => s.mode === 'focus');
  const totalFocusMinutes = focusOnlySessions.reduce((sum, s) => sum + s.completedMinutes, 0);
  const todayFocusMinutes = focusOnlySessions
    .filter((s) => s.dateKey === todayDateKey())
    .reduce((sum, s) => sum + s.completedMinutes, 0);

  const recapText = useMemo(() => {
    const today = todayDateKey();
    const completedToday = tasks.filter(
      (t) => t.status === 'completed' && t.completedDateKey === today
    );
    const pendingToday = tasks.filter(
      (t) => t.status === 'pending' && (!t.dueDate || t.dueDate <= today)
    );
    return buildPlainTextRecap({
      dateLabel: formatCurrentDateLabel(),
      completedToday,
      pendingToday,
      focusMinutesToday: todayFocusMinutes,
      aiBriefing: cachedBriefing?.briefing,
    });
  }, [tasks, todayFocusMinutes, cachedBriefing]);

  const handleCopyRecap = async () => {
    try {
      await navigator.clipboard.writeText(recapText);
      setCopiedRecap(true);
      onToast('success', 'Daily recap copied to clipboard.');
      window.setTimeout(() => setCopiedRecap(false), 1800);
    } catch {
      onToast('error', 'Could not copy recap automatically. Select the text below to copy.');
    }
  };

  const handlePlayRecapAudio = async () => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to play audio briefings via Sarvam Bulbul.');
      return;
    }
    if (!sarvamConfigured) {
      onToast('error', 'Add SARVAM_API_KEY on the server to enable audio briefings.');
      return;
    }
    setRecapSpeaking(true);
    try {
      const spokenScript = cachedBriefing?.briefing
        ? `${cachedBriefing.headline}. ${cachedBriefing.briefing}`
        : `You have logged ${todayFocusMinutes} minutes of focus today. ${tasks.filter((t) => t.status === 'completed' && t.completedDateKey === todayDateKey()).length} missions completed so far.`;
      const res = await synthesizeSpeech({
        text: spokenScript.slice(0, 1000),
        language_code: language,
        speaker,
        pace: recapSpeed,
      });
      const binary = atob(res.audioBase64);
      const bytes = new Uint8Array(new ArrayBuffer(binary.length));
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      if (recapUrlRef.current) URL.revokeObjectURL(recapUrlRef.current);
      const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || 'audio/wav' }));
      recapUrlRef.current = url;
      const audio = new Audio(url);
      recapAudioRef.current = audio;
      await audio.play();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Audio briefing playback failed.');
    } finally {
      if (mountedRef.current) setRecapSpeaking(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
          Execute &rarr; Review
        </p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
          {t.focus.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          {t.focus.subtitle}
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Timer Card */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          <div className="relative h-28 bg-slate-900 overflow-hidden">
            {!backdropFailed && (
              <img
                src="/src/assets/images/focus_calm_backdrop_1798205203146.jpg"
                alt="Calm evening horizon"
                referrerPolicy="no-referrer"
                onError={() => setBackdropFailed(true)}
                className="w-full h-full object-cover opacity-80"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/35 to-transparent flex items-end justify-between px-6 py-4">
              <span className="font-display text-sm font-semibold text-white">
                {mode === 'focus'
                  ? 'Deep Focus Session'
                  : mode === 'short_break'
                    ? 'Short Recharge Break'
                    : 'Long Rest Break'}
              </span>
              <span className="font-mono text-xs text-slate-200 tabular-nums">
                {todayFocusMinutes}m focused today
              </span>
            </div>
          </div>

          <div className="p-6 sm:p-8 flex flex-col items-center">
            {/* Mode Switcher */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl mb-8">
              {[
                { id: 'focus' as FocusModeType, label: `Focus ${defaultFocusMinutes || 25}m` },
                { id: 'short_break' as FocusModeType, label: `Short Break ${defaultShortBreakMinutes || 5}m` },
                { id: 'long_break' as FocusModeType, label: `Long Break ${defaultLongBreakMinutes || 15}m` },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchMode(item.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    mode === item.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <CircularProgress
              value={percentElapsed}
              size={228}
              strokeWidth={12}
              indicatorColor={mode === 'focus' ? '#6d28d9' : '#2563eb'}
            >
              <span className="font-mono text-5xl font-bold text-slate-900 dark:text-white tabular-nums tracking-tight">
                {mm}:{ss}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                {savingSession
                  ? 'Saving...'
                  : running
                    ? 'Running'
                    : remainingMs === totalMs
                      ? 'Ready'
                      : remainingMs === 0
                        ? 'Finished'
                        : 'Paused'}
              </span>
            </CircularProgress>

            {/* Controls */}
            <div className="flex items-center gap-3 mt-8">
              <button
                type="button"
                onClick={handleStartPause}
                disabled={savingSession}
                className="inline-flex items-center gap-2 px-7 py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
              >
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {running ? 'Pause' : remainingMs < totalMs && remainingMs > 0 ? 'Resume' : 'Start Focus'}
              </button>
              <button
                type="button"
                onClick={handleReset}
                aria-label="Reset timer"
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
              >
                <RotateCcw className="w-4 h-4" />
                Reset
              </button>
            </div>

            {saveError && (
              <div
                role="alert"
                className="w-full max-w-md mt-5 px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-300"
              >
                {saveError}
              </div>
            )}

            {/* Task Selector & Custom Duration */}
            <div className="w-full max-w-md mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <label htmlFor="focus-task-select" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Task to focus on
                </label>
                <select
                  id="focus-task-select"
                  value={selectedTaskId}
                  onChange={(e) => {
                    setSelectedTaskId(e.target.value);
                    if (e.target.value) setCustomTaskLabel('');
                  }}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
                >
                  <option value="">General focus session</option>
                  {pendingTasks.map((task) => (
                    <option key={task.id} value={task.id}>
                      {task.title}
                    </option>
                  ))}
                </select>
                {!selectedTaskId && customTaskLabel && (
                  <p className="text-xs text-violet-700 dark:text-violet-400 mt-1.5">
                    Focusing on: {customTaskLabel}
                  </p>
                )}
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label htmlFor="focus-custom-min" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Custom duration (minutes)
                  </label>
                  <input
                    id="focus-custom-min"
                    type="number"
                    min={1}
                    max={180}
                    value={customMinutesInput}
                    onChange={(e) => setCustomMinutesInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={applyCustomDuration}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
                >
                  Set Timer
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Stats & History */}
        <div className="xl:col-span-5 space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Completed sessions</span>
              <div className="font-mono text-3xl font-bold text-slate-900 dark:text-white tabular-nums mt-2">
                {focusOnlySessions.length}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Total focus time</span>
              <div className="font-mono text-3xl font-bold text-violet-700 dark:text-violet-400 tabular-nums mt-2">
                {totalFocusMinutes}m
              </div>
            </div>
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
              Recent sessions
            </h2>
            {focusSessions.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                Complete a focus session to start tracking your deep work history.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {focusSessions.slice(0, 12).map((session) => (
                  <li key={session.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {session.taskTitle || 'Focus session'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {session.mode === 'focus'
                          ? 'Focus'
                          : session.mode === 'short_break'
                            ? 'Short break'
                            : 'Long break'}{' '}
                        · {session.dateKey}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums shrink-0">
                      {session.completedMinutes} min
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {hasMoreSessions && onLoadMoreSessions && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Loaded {focusSessions.length}
                  {typeof totalSessionCount === 'number' ? ` of ${totalSessionCount}` : ''} sessions
                </span>
                <button
                  type="button"
                  onClick={onLoadMoreSessions}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Load older
                </button>
              </div>
            )}
          </section>

          {/* Audio Briefing & Recap Studio */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-violet-700 dark:text-violet-400" />
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  {t.focus.briefingHeading}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={String(recapSpeed)}
                  onChange={(e) => setRecapSpeed(Number(e.target.value))}
                  aria-label={t.voice.speedLabel}
                  className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
                >
                  <option value="0.75">0.75x</option>
                  <option value="1">1x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handlePlayRecapAudio()}
                  disabled={recapSpeaking || isDemoMode || !sarvamConfigured}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
                >
                  {recapSpeaking ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                  {t.focus.speakBriefing}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyRecap()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                >
                  {copiedRecap ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedRecap ? t.common.done : t.common.copy}
                </button>
              </div>
            </div>

            <pre className="whitespace-pre-wrap font-mono text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4 max-h-56 overflow-y-auto leading-relaxed">
              {recapText}
            </pre>
            {!sarvamConfigured && !isDemoMode && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Add <code className="font-mono">SARVAM_API_KEY</code> on the server to read this recap aloud with Bulbul v4 Flash.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
