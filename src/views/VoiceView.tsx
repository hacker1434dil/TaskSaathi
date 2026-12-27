import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  Languages,
  Loader2,
  Mic,
  Pause,
  Play,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import { TalkModePanel } from '../components/TalkModePanel';
import {
  type AgentProposal,
  type BulbulSpeakerId,
  type DocumentSourceRecord,
  type FocusSessionItem,
  type KnowledgeChunkRecord,
  type SupportedLanguageCode,
  type TaskCategory,
  type TaskItem,
  type TaskPriority,
  type UserPreferences,
  type VoiceInterpretation,
} from '../types';
import {
  dictateAudio,
  interpretVoiceCommand,
  synthesizeSpeech,
  transcribeAudio,
  translateTextCached,
} from '../lib/api';
import { todayDateKey } from '../lib/dates';
import {
  getLanguageMeta,
  getRecommendedSpeakersForLanguage,
  MULTILINGUAL_LANGUAGES,
  resolveTranslateModel,
  TASKSAATHI_VOCABULARY,
} from '../lib/languages';
import { useI18n } from '../i18n';

type StudioTab = 'talk' | 'saaras' | 'dictate' | 'translate' | 'speak';
const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5] as const;

interface VoiceViewProps {
  tasks: TaskItem[];
  documents?: DocumentSourceRecord[];
  knowledgeChunks?: KnowledgeChunkRecord[];
  focusSessions?: FocusSessionItem[];
  preferences?: UserPreferences;
  language: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  pendingAudioBlob: Blob | null;
  pendingAudioDuration?: number | null;
  onClearPendingAudio: () => void;
  onConfirmAddTask: (task: {
    title: string;
    category: TaskCategory;
    priority: TaskPriority;
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
    reminderTime: string;
  }) => Promise<void>;
  onConfirmCompleteTask: (taskId: string) => Promise<void>;
  onApproveAgentProposal?: (proposal: AgentProposal) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function VoiceView({
  tasks,
  documents = [],
  knowledgeChunks = [],
  focusSessions = [],
  preferences,
  language,
  speaker,
  sarvamConfigured,
  isDemoMode,
  pendingAudioBlob,
  pendingAudioDuration = null,
  onClearPendingAudio,
  onConfirmAddTask,
  onConfirmCompleteTask,
  onApproveAgentProposal,
  onToast,
}: VoiceViewProps) {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState<StudioTab>('talk');

  // Saaras v4 state
  const [sttMode, setSttMode] = useState<'transcribe' | 'translate' | 'verbatim' | 'translit' | 'codemix'>('transcribe');
  const [sttLanguage, setSttLanguage] = useState<string>('unknown');
  const [customKeyterms, setCustomKeyterms] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState<string | null>(null);
  const [detectedConfidence, setDetectedConfidence] = useState<number | null>(null);

  // Shared command interpretation
  const [interpreting, setInterpreting] = useState(false);
  const [interpretation, setInterpretation] = useState<VoiceInterpretation | null>(null);
  const [conversation, setConversation] = useState<
    Array<{ id: string; role: 'user' | 'saathi'; text: string; intent?: string }>
  >([]);

  // Dictate v2 state
  const [dictateLang, setDictateLang] = useState<string>('auto');
  const [dictateContext, setDictateContext] = useState('');
  const [dictating, setDictating] = useState(false);
  const [dictateResult, setDictateResult] = useState<{
    rawTranscript: string;
    cleanedText: string;
    languageCode: string | null;
    model: string;
    degraded: boolean;
  } | null>(null);

  // Translation studio state
  const [trSource, setTrSource] = useState<SupportedLanguageCode | 'auto'>('auto');
  const [trTarget, setTrTarget] = useState<SupportedLanguageCode>(language === 'en-IN' ? 'hi-IN' : language);
  const [trModel, setTrModel] = useState<'mayura:v1' | 'sarvam-translate:v1'>('mayura:v1');
  const [trMode, setTrMode] = useState<'formal' | 'modern-colloquial' | 'classic-colloquial' | 'code-mixed'>('modern-colloquial');
  const [trScript, setTrScript] = useState<'fully-native' | 'roman' | 'spoken-form-in-native'>('fully-native');
  const [trNumerals, setTrNumerals] = useState<'international' | 'native'>('international');
  const [trInput, setTrInput] = useState('');
  const [translating, setTranslating] = useState(false);
  const [trOutput, setTrOutput] = useState<{ text: string; model: string; cached: boolean } | null>(null);

  // Bulbul v4 Flash speech state
  const [ttsLanguage, setTtsLanguage] = useState<SupportedLanguageCode>(language);
  const [ttsSpeaker, setTtsSpeaker] = useState<BulbulSpeakerId>(speaker);
  const [ttsPace, setTtsPace] = useState<number>(1.0);
  const [ttsText, setTtsText] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);

  const [error, setError] = useState('');
  const [confirmBusy, setConfirmBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  const orderedSpeakers = useMemo(() => getRecommendedSpeakersForLanguage(ttsLanguage), [ttsLanguage]);
  const taskContextVocab = useMemo(() => {
    const taskWords = tasks
      .filter((item) => item.status === 'pending')
      .slice(0, 15)
      .map((item) => item.title.slice(0, 48));
    return Array.from(new Set([...TASKSAATHI_VOCABULARY, ...taskWords])).slice(0, 60);
  }, [tasks]);

  const effectiveTrModel = resolveTranslateModel(trModel, trSource, trTarget, trMode);
  const odiaForcedFormal = trTarget === 'od-IN' || trSource === 'od-IN';
  const maxTranslateChars = effectiveTrModel === 'mayura:v1' ? 1000 : 2000;

  useEffect(() => {
    setTtsLanguage(language);
  }, [language]);

  useEffect(() => {
    setTtsSpeaker(speaker);
  }, [speaker]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  const playBase64Audio = async (audioBase64: string, mimeType: string) => {
    const binary = atob(audioBase64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    const url = URL.createObjectURL(new Blob([bytes], { type: mimeType || 'audio/wav' }));
    audioUrlRef.current = url;
    const audio = new Audio(url);
    audio.playbackRate = ttsPace;
    audio.onplay = () => {
      if (mountedRef.current) setAudioPlaying(true);
    };
    audio.onpause = () => {
      if (mountedRef.current) setAudioPlaying(false);
    };
    audio.onended = () => {
      if (mountedRef.current) setAudioPlaying(false);
    };
    audioRef.current = audio;
    setHasAudio(true);
    try {
      await audio.play();
    } catch {
      onToast('info', t.notifications.voiceReady);
    }
  };

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setAudioPlaying(false);
  };

  const togglePausePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.playbackRate = ttsPace;
      audio
        .play()
        .then(() => mountedRef.current && setAudioPlaying(true))
        .catch(() => setError('Audio playback was blocked by the browser. Click Play again.'));
    } else {
      audio.pause();
      setAudioPlaying(false);
    }
  };

  const handleSaarasBlob = async (blob: Blob, durationSeconds?: number | null) => {
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    setTranscribing(true);
    setError('');
    setInterpretation(null);
    const keyterms = customKeyterms
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const combinedTerms = Array.from(new Set([...keyterms, ...taskContextVocab.slice(0, 15)])).slice(0, 50);

    try {
      const res = await transcribeAudio(
        blob,
        sttMode,
        sttLanguage,
        durationSeconds ?? undefined,
        combinedTerms
      );
      if (!mountedRef.current) return;
      setTranscript(res.transcript);
      setDetectedLanguage(res.languageCode);
      setDetectedConfidence(res.languageProbability);
      if (!res.transcript.trim()) {
        onToast('info', t.validation.audioTooShort);
      } else {
        onToast('success', 'Speech transcribed with Saaras v4.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : t.errors.transcriptionFailed);
    } finally {
      if (mountedRef.current) setTranscribing(false);
    }
  };

  useEffect(() => {
    if (pendingAudioBlob) {
      const blob = pendingAudioBlob;
      const dur = pendingAudioDuration;
      onClearPendingAudio();
      setActiveTab('saaras');
      void handleSaarasBlob(blob, dur);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAudioBlob]);

  const handleDictateBlob = async (blob: Blob, durationSeconds?: number | null) => {
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    setDictating(true);
    setError('');
    setInterpretation(null);
    try {
      const pendingSummary = tasks
        .filter((item) => item.status === 'pending')
        .slice(0, 8)
        .map((item) => `${item.title}${item.dueDate ? ` (due ${item.dueDate})` : ''}`)
        .join('; ');
      const contextText =
        dictateContext.trim() ||
        'Personal productivity dictation for TaskSaathi tasks, assignments, schedules, and study reminders.';

      const res = await dictateAudio({
        audioBlob: blob,
        languageCode: dictateLang,
        durationSeconds: durationSeconds ?? undefined,
        context: contextText,
        contextReference: pendingSummary || undefined,
        vocabulary: taskContextVocab,
        style: 'Keep numbers, dates, names, and technical terms accurate. Remove fillers and false starts.',
      });
      if (!mountedRef.current) return;
      setDictateResult({
        rawTranscript: res.rawTranscript,
        cleanedText: res.text,
        languageCode: res.languageCode,
        model: res.model,
        degraded: res.degraded,
      });
      setTranscript(res.text);
      onToast('success', 'Dictation polished.');
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : t.errors.transcriptionFailed);
    } finally {
      if (mountedRef.current) setDictating(false);
    }
  };

  const handleInterpret = async (sourceText?: string) => {
    const clean = (sourceText ?? transcript).trim();
    if (!clean) {
      setError('Record or enter text before interpreting.');
      return;
    }
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    setInterpreting(true);
    setError('');
    try {
      const res = await interpretVoiceCommand({
        transcript: clean,
        todayDate: todayDateKey(),
        tasks,
        language: ttsLanguage,
      });
      setInterpretation(res);
      setTtsText(res.spokenReply);
      setConversation((prev) => [
        ...prev.slice(-14),
        { id: `u-${Date.now()}`, role: 'user', text: clean },
        { id: `a-${Date.now() + 1}`, role: 'saathi', text: res.spokenReply, intent: res.intent },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.generic);
    } finally {
      setInterpreting(false);
    }
  };

  const handleTranslate = async () => {
    const clean = trInput.trim();
    if (!clean) {
      setError('Enter text to translate.');
      return;
    }
    if (clean.length > maxTranslateChars) {
      setError(`${t.validation.textTooLong} (${maxTranslateChars} chars max for ${effectiveTrModel})`);
      return;
    }
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    setTranslating(true);
    setError('');
    try {
      const res = await translateTextCached({
        input: clean,
        sourceLanguageCode: trSource,
        targetLanguageCode: trTarget,
        model: effectiveTrModel,
        mode: effectiveTrModel === 'sarvam-translate:v1' ? 'formal' : trMode,
        outputScript: effectiveTrModel === 'mayura:v1' ? trScript : undefined,
        numeralsFormat: trNumerals,
      });
      setTrOutput({ text: res.translatedText, model: res.model, cached: res.cached });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.translationFailed);
    } finally {
      setTranslating(false);
    }
  };

  const handleSynthesize = async (overrideText?: string, overrideLang?: SupportedLanguageCode) => {
    const textToSpeak = (overrideText ?? ttsText).trim();
    if (!textToSpeak) {
      setError('Enter text or generate a mission briefing to synthesize speech.');
      return;
    }
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    const langCode = overrideLang ?? ttsLanguage;
    setSpeaking(true);
    setError('');
    try {
      const res = await synthesizeSpeech({
        text: textToSpeak.slice(0, 1000),
        language_code: langCode,
        speaker: ttsSpeaker,
        pace: ttsPace,
      });
      await playBase64Audio(res.audioBase64, res.mimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.voiceFailed);
    } finally {
      if (mountedRef.current) setSpeaking(false);
    }
  };

  const handleBuildSpokenBriefing = async () => {
    const pending = tasks.filter((item) => item.status === 'pending');
    const top = pending.slice(0, 4);
    const englishBrief =
      top.length === 0
        ? 'You have no pending missions right now. Great work staying ahead of your schedule.'
        : `You have ${pending.length} pending missions. Top priorities: ${top
            .map((item, idx) => `${idx + 1}. ${item.title}${item.dueDate ? `, due ${item.dueDate}` : ''}`)
            .join('. ')}. Start with one small focused session.`;

    let finalBrief = englishBrief;
    if (!isDemoMode && ttsLanguage !== 'en-IN') {
      try {
        const translated = await translateTextCached({
          input: englishBrief,
          sourceLanguageCode: 'en-IN',
          targetLanguageCode: ttsLanguage,
          model: resolveTranslateModel('mayura:v1', 'en-IN', ttsLanguage, 'modern-colloquial'),
          mode: ttsLanguage === 'od-IN' ? 'formal' : 'modern-colloquial',
        });
        finalBrief = translated.translatedText;
      } catch {
        // Fallback to English text if translation fails so user can still edit & listen
      }
    }
    setTtsText(finalBrief);
    await handleSynthesize(finalBrief, ttsLanguage);
  };

  const handleConfirmAdd = async () => {
    if (!interpretation?.proposedTask) return;
    setConfirmBusy(true);
    try {
      await onConfirmAddTask(interpretation.proposedTask);
      setInterpretation(null);
      setTranscript('');
      onToast('success', t.notifications.taskCreated);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.generic);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleConfirmComplete = async () => {
    if (!interpretation?.targetTaskId) return;
    setConfirmBusy(true);
    try {
      await onConfirmCompleteTask(interpretation.targetTaskId);
      setInterpretation(null);
      setTranscript('');
      onToast('success', t.notifications.taskCompleted);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.generic);
    } finally {
      setConfirmBusy(false);
    }
  };

  const tabs: Array<{ id: StudioTab; label: string; icon: typeof Mic }> = [
    { id: 'talk', label: 'Talk Mode (Live Agent)', icon: Sparkles },
    { id: 'saaras', label: t.voice.tabSaaras, icon: Mic },
    { id: 'dictate', label: t.voice.tabDictate, icon: FileText },
    { id: 'translate', label: t.voice.tabTranslate, icon: Languages },
    { id: 'speak', label: t.voice.tabSpeak, icon: Volume2 },
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.voice.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">{t.voice.subtitle}</p>
      </div>

      {!sarvamConfigured && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          {t.errors.sarvamMissing}
        </div>
      )}

      {/* Studio Mode Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setError('');
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-violet-700 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} aria-label={t.common.close}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TALK MODE (LIVE VOICE AGENT) */}
      {activeTab === 'talk' && (
        <TalkModePanel
          tasks={tasks}
          documents={documents}
          knowledgeChunks={knowledgeChunks}
          focusSessions={focusSessions}
          preferences={
            preferences ?? {
              ownerId: '',
              preferredLanguage: language,
              ttsSpeaker: speaker,
              ttsAutoSpeak: false,
              theme: 'light',
              notificationsEnabled: false,
              defaultFocusMinutes: 25,
              defaultShortBreakMinutes: 5,
              defaultLongBreakMinutes: 15,
              workdayStart: '09:00',
              workdayEnd: '18:00',
              preferredBreakMinutes: 10,
            }
          }
          language={language}
          isDemoMode={isDemoMode}
          onApproveProposal={
            onApproveAgentProposal ??
            (async () => {
              onToast('info', 'Proposal approval handler unavailable.');
            })
          }
          onToast={onToast}
        />
      )}

      {/* SAARAS V4 TAB */}
      {activeTab === 'saaras' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.voice.saarasHeading}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.voice.saarasHint}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Language</span>
              <select
                value={sttLanguage}
                onChange={(e) => setSttLanguage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="unknown">{t.voice.autoDetect}</option>
                {MULTILINGUAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.englishName})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Saaras v4 Mode</span>
              <select
                value={sttMode}
                onChange={(e) => setSttMode(e.target.value as typeof sttMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="transcribe">{t.voice.modeTranscribe}</option>
                <option value="codemix">{t.voice.modeCodemix}</option>
                <option value="translate">{t.voice.modeTranslate}</option>
                <option value="verbatim">{t.voice.modeVerbatim}</option>
                <option value="translit">{t.voice.modeTranslit}</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
            <span>{t.voice.keytermsLabel}</span>
            <input
              type="text"
              value={customKeyterms}
              onChange={(e) => setCustomKeyterms(e.target.value)}
              placeholder="CS301, Dijkstra, Java assignment, Lab 4"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <VoiceRecorderButton
              disabled={transcribing || isDemoMode}
              onRecordingComplete={(blob, duration) => void handleSaarasBlob(blob, duration)}
              onError={(msg) => setError(msg)}
            />
            {transcribing && (
              <span className="inline-flex items-center gap-1.5 text-xs text-violet-700 dark:text-violet-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Transcribing with Saaras v4...
              </span>
            )}
            {detectedLanguage && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Detected: <strong>{getLanguageMeta(detectedLanguage).nativeName}</strong> ({detectedLanguage})
                {detectedConfidence !== null ? ` · ${Math.round(detectedConfidence * 100)}%` : ''}
              </span>
            )}
          </div>

          <div className="space-y-2">
            <textarea
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              rows={3}
              placeholder="Your transcript appears here — or type a command directly..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleInterpret()}
                disabled={interpreting || !transcript.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                {interpreting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                {t.voice.interpretBtn}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTrInput(transcript);
                  setActiveTab('translate');
                }}
                disabled={!transcript.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-40"
              >
                <Languages className="w-3.5 h-3.5" />
                {t.common.translate}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* DICTATE V2 TAB */}
      {activeTab === 'dictate' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.voice.dictateHeading}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.voice.dictateHint}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Language</span>
              <select
                value={dictateLang}
                onChange={(e) => setDictateLang(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                <option value="auto">{t.voice.autoDetect}</option>
                {MULTILINGUAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.englishName})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.contextLabel}</span>
              <input
                type="text"
                value={dictateContext}
                onChange={(e) => setDictateContext(e.target.value)}
                placeholder="e.g., College assignment planning or meeting notes"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <VoiceRecorderButton
              disabled={dictating || isDemoMode}
              onRecordingComplete={(blob, duration) => void handleDictateBlob(blob, duration)}
              onError={(msg) => setError(msg)}
            />
            {dictating && (
              <span className="inline-flex items-center gap-1.5 text-xs text-violet-700 dark:text-violet-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Polishing dictation...
              </span>
            )}
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Task vocabulary ({taskContextVocab.length} terms) sent automatically
            </span>
          </div>

          {dictateResult && (
            <div className="space-y-4">
              {dictateResult.degraded && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  Polishing fallback occurred — showing the raw transcript below.
                </p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    {t.voice.rawTranscript}
                  </span>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {dictateResult.rawTranscript}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/40 dark:bg-violet-950/20 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-violet-700 dark:text-violet-300">
                      {t.voice.cleanedText}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(dictateResult.cleanedText);
                        onToast('success', t.notifications.copiedText);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                    >
                      <Copy className="w-3 h-3" />
                      {t.common.copy}
                    </button>
                  </div>
                  <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {dictateResult.cleanedText}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleInterpret(dictateResult.cleanedText)}
                  disabled={interpreting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {interpreting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {t.voice.createDraftBtn}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTrInput(dictateResult.cleanedText);
                    setActiveTab('translate');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  <Languages className="w-3.5 h-3.5" />
                  {t.common.translate}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TRANSLATE STUDIO TAB */}
      {activeTab === 'translate' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.voice.translateHeading}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Use Mayura for natural, conversational, and code-mixed text (max 1,000 chars) or Sarvam Translate
              for formal text and Odia coverage (max 2,000 chars). Results are cached locally.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.sourceLangLabel}</span>
              <select
                value={trSource}
                onChange={(e) => setTrSource(e.target.value as typeof trSource)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="auto">{t.voice.autoDetect}</option>
                {MULTILINGUAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.shortLabel})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.targetLangLabel}</span>
              <select
                value={trTarget}
                onChange={(e) => setTrTarget(e.target.value as SupportedLanguageCode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                {MULTILINGUAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.shortLabel})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.modelLabel}</span>
              <select
                value={effectiveTrModel}
                disabled={odiaForcedFormal}
                onChange={(e) => setTrModel(e.target.value as typeof trModel)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs disabled:opacity-60"
              >
                <option value="mayura:v1">Mayura (conversational)</option>
                <option value="sarvam-translate:v1">Sarvam Translate (formal)</option>
              </select>
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Numerals</span>
              <select
                value={trNumerals}
                onChange={(e) => setTrNumerals(e.target.value as typeof trNumerals)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                <option value="international">International (123)</option>
                <option value="native">Native script digits</option>
              </select>
            </label>
          </div>

          {effectiveTrModel === 'mayura:v1' && (
            <div className="flex flex-wrap gap-4 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400">{t.voice.styleLabel}:</span>
                {(['modern-colloquial', 'code-mixed', 'formal', 'classic-colloquial'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setTrMode(m)}
                    className={`px-2.5 py-1 rounded-lg border font-medium ${
                      trMode === m
                        ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-500 dark:text-slate-400">{t.voice.scriptLabel}:</span>
                {(['fully-native', 'roman', 'spoken-form-in-native'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setTrScript(s)}
                    className={`px-2.5 py-1 rounded-lg border font-medium ${
                      trScript === s
                        ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {s === 'fully-native' ? 'Native' : s === 'roman' ? 'Roman' : 'Spoken native'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {odiaForcedFormal && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Odia (od-IN) automatically routes to Sarvam Translate formal mode for complete coverage.
            </p>
          )}

          <div className="space-y-1.5">
            <textarea
              value={trInput}
              onChange={(e) => setTrInput(e.target.value)}
              rows={4}
              placeholder="Paste a task description, assignment note, or mission summary to translate..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Names, dates, numbers, and technical terms are preserved.</span>
              <span className="tabular-nums">
                {trInput.length}/{maxTranslateChars}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleTranslate()}
            disabled={translating || !trInput.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
          >
            {translating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
            {t.common.translate}
          </button>

          {trOutput && (
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 space-y-3">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  {trOutput.model}
                  {trOutput.cached ? ` · ${t.common.cached}` : ''}
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(trOutput.text);
                      onToast('success', t.notifications.copiedText);
                    }}
                    className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300"
                  >
                    <Copy className="w-3 h-3" />
                    {t.common.copy}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTtsLanguage(trTarget);
                      setTtsText(trOutput.text);
                      setActiveTab('speak');
                    }}
                    className="inline-flex items-center gap-1 font-semibold text-violet-700 dark:text-violet-400"
                  >
                    <Volume2 className="w-3 h-3" />
                    Listen in Bulbul
                  </button>
                </div>
              </div>
              <p className="text-sm text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                {trOutput.text}
              </p>
            </div>
          )}
        </section>
      )}

      {/* SPEAK & BRIEFING TAB (BULBUL V4 FLASH) */}
      {activeTab === 'speak' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              {t.voice.speakHeading}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Supports all 10 Indian languages and English (India) using 6 documented Bulbul v4 Flash persona IDs
              with playback speed controls.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.targetLangLabel}</span>
              <select
                value={ttsLanguage}
                onChange={(e) => {
                  const next = e.target.value as SupportedLanguageCode;
                  setTtsLanguage(next);
                  setTtsSpeaker(getLanguageMeta(next).defaultSpeaker);
                }}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {MULTILINGUAL_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.nativeName} ({l.englishName})
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{t.voice.speakerLabel}</span>
              <select
                value={ttsSpeaker}
                onChange={(e) => setTtsSpeaker(e.target.value as BulbulSpeakerId)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
              >
                {orderedSpeakers.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.label} · {sp.genderStyle}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-400 font-medium">{t.voice.speedLabel}:</span>
            {SPEED_OPTIONS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => {
                  setTtsPace(spd);
                  if (audioRef.current) audioRef.current.playbackRate = spd;
                }}
                className={`px-3 py-1 rounded-lg border font-medium tabular-nums ${
                  ttsPace === spd
                    ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          <textarea
            value={ttsText}
            onChange={(e) => setTtsText(e.target.value)}
            rows={4}
            maxLength={1000}
            placeholder="Enter text to speak or generate a spoken mission briefing..."
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSynthesize()}
              disabled={speaking || !ttsText.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
            >
              {speaking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Volume2 className="w-3.5 h-3.5" />}
              Speak text
            </button>

            <button
              type="button"
              onClick={() => void handleSynthesize(getLanguageMeta(ttsLanguage).voicePreviewSample, ttsLanguage)}
              disabled={speaking}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {t.voice.previewBtn}
            </button>

            <button
              type="button"
              onClick={() => void handleBuildSpokenBriefing()}
              disabled={speaking}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300 text-xs font-semibold disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {t.voice.briefingBtn}
            </button>

            {hasAudio && (
              <div className="flex items-center gap-1.5 ml-auto">
                <button
                  type="button"
                  onClick={togglePausePlayback}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  {audioPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {audioPlaying ? t.common.pause : t.common.play}
                </button>
                <button
                  type="button"
                  onClick={stopPlayback}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  <Square className="w-3.5 h-3.5" />
                  {t.common.stop}
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Proposed Action Confirmation Card (shared between Saaras & Dictate) */}
      {interpretation && (
        <section className="bg-white dark:bg-slate-900 border border-violet-200 dark:border-violet-900/60 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              TaskSaathi Reply · <span className="font-mono text-xs text-violet-700 dark:text-violet-400">{interpretation.intent}</span>
            </h3>
            <button type="button" onClick={() => setInterpretation(null)} aria-label={t.common.close}>
              <X className="w-4 h-4 text-slate-400" />
            </button>
          </div>
          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">{interpretation.spokenReply}</p>

          {interpretation.proposedTask && (
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                {interpretation.proposedTask.title}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {t.category[interpretation.proposedTask.category]} · {t.priority[interpretation.proposedTask.priority]} ·{' '}
                {interpretation.proposedTask.dueDate || 'No due date'}
                {interpretation.proposedTask.dueTime ? ` ${interpretation.proposedTask.dueTime}` : ''} ·{' '}
                {interpretation.proposedTask.estimatedMinutes}m
              </p>
              <button
                type="button"
                onClick={() => void handleConfirmAdd()}
                disabled={confirmBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {t.voice.confirmAdd}
              </button>
            </div>
          )}

          {interpretation.targetTaskId && (
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-600 dark:text-slate-300">
                Target: <strong>{interpretation.targetTaskTitle || interpretation.targetTaskId}</strong>
              </span>
              <button
                type="button"
                onClick={() => void handleConfirmComplete()}
                disabled={confirmBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {t.voice.confirmComplete}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Recent Conversation */}
      {conversation.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t.voice.conversationHeading}
          </h3>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {conversation.map((entry) => (
              <div
                key={entry.id}
                className={`p-3 rounded-xl text-xs leading-relaxed ${
                  entry.role === 'user'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                    : 'bg-violet-50/70 dark:bg-violet-950/30 text-violet-900 dark:text-violet-200'
                }`}
              >
                <span className="font-semibold mr-1.5">{entry.role === 'user' ? 'You:' : 'Saathi:'}</span>
                {entry.text}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
