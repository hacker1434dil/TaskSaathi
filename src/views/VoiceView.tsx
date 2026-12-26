import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Pause, Play, Square, Volume2, X } from 'lucide-react';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import {
  LANGUAGE_OPTIONS,
  VERIFIED_SPEAKERS,
  type BulbulSpeakerId,
  type SupportedLanguageCode,
  type TaskCategory,
  type TaskItem,
  type TaskPriority,
  type VoiceInterpretation,
} from '../types';
import { interpretVoiceCommand, synthesizeSpeech, transcribeAudio } from '../lib/api';
import { todayDateKey } from '../lib/dates';

interface VoiceViewProps {
  tasks: TaskItem[];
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
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function VoiceView({
  tasks,
  language,
  speaker,
  sarvamConfigured,
  isDemoMode,
  pendingAudioBlob,
  pendingAudioDuration = null,
  onClearPendingAudio,
  onConfirmAddTask,
  onConfirmCompleteTask,
  onToast,
}: VoiceViewProps) {
  const [sttMode, setSttMode] = useState<'transcribe' | 'translate' | 'verbatim' | 'translit' | 'codemix'>('transcribe');
  const [sttLanguage, setSttLanguage] = useState<string>('unknown');
  const [ttsLanguage, setTtsLanguage] = useState<SupportedLanguageCode>(language);
  const [ttsSpeaker, setTtsSpeaker] = useState<BulbulSpeakerId>(speaker);

  const [transcribing, setTranscribing] = useState(false);
  const [interpreting, setInterpreting] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [hasAudio, setHasAudio] = useState(false);

  const [transcript, setTranscript] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState<string | null>(null);
  const [interpretation, setInterpretation] = useState<VoiceInterpretation | null>(null);
  const [ttsText, setTtsText] = useState('');
  const [conversation, setConversation] = useState<
    Array<{ id: string; role: 'user' | 'saathi'; text: string; intent?: string }>
  >([]);
  const [error, setError] = useState('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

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

  const handleAudioBlob = async (blob: Blob, durationSeconds?: number | null) => {
    if (isDemoMode) {
      setError('Sign in with Google to transcribe voice commands with Sarvam Saaras v4.');
      return;
    }
    setTranscribing(true);
    setError('');
    setInterpretation(null);
    try {
      const res = await transcribeAudio(
        blob,
        sttMode,
        sttLanguage,
        durationSeconds ?? undefined
      );
      if (!mountedRef.current) return;
      setTranscript(res.transcript);
      setDetectedLanguage(res.languageCode);
      if (!res.transcript.trim()) {
        onToast('info', 'No speech was detected in that recording. Please try speaking closer to the mic.');
      } else {
        onToast('success', 'Speech transcribed. Review it below and click Interpret Command.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Speech transcription failed.');
    } finally {
      if (mountedRef.current) {
        setTranscribing(false);
      }
    }
  };

  useEffect(() => {
    if (pendingAudioBlob) {
      const blob = pendingAudioBlob;
      const dur = pendingAudioDuration;
      onClearPendingAudio();
      void handleAudioBlob(blob, dur);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAudioBlob]);

  const handleInterpret = async () => {
    const clean = transcript.trim();
    if (!clean) {
      setError('Record a voice command or type a command to interpret.');
      return;
    }
    if (isDemoMode) {
      setError('Sign in with Google to interpret commands with Sarvam 105B.');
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
        {
          id: `a-${Date.now() + 1}`,
          role: 'saathi',
          text: res.spokenReply,
          intent: res.intent,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not interpret that command.');
    } finally {
      setInterpreting(false);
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
      audio
        .play()
        .then(() => {
          if (mountedRef.current) setAudioPlaying(true);
        })
        .catch(() => {
          if (mountedRef.current) {
            setError('Audio playback was blocked by the browser. Click Play to try again.');
          }
        });
    } else {
      audio.pause();
      setAudioPlaying(false);
    }
  };

  const handleSpeak = async (textOverride?: string) => {
    const text = (textOverride ?? ttsText).trim();
    if (!text) return;
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to play Sarvam Bulbul v4 Flash speech.');
      return;
    }
    setSpeaking(true);
    setError('');
    try {
      const res = await synthesizeSpeech({
        text: text.slice(0, 1000),
        language_code: ttsLanguage,
        speaker: ttsSpeaker,
      });

      let bytes: Uint8Array<ArrayBuffer>;
      try {
        const binary = atob(res.audioBase64);
        bytes = new Uint8Array(new ArrayBuffer(binary.length));
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
      } catch {
        throw new Error('Received corrupted audio data from the voice service. Please try again.');
      }

      if (!mountedRef.current) return;
      const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;

      if (audioRef.current) {
        audioRef.current.pause();
      }
      const audio = new Audio(url);
      audioRef.current = audio;
      setHasAudio(true);
      audio.onended = () => {
        if (mountedRef.current) setAudioPlaying(false);
      };
      audio.onpause = () => {
        if (mountedRef.current) setAudioPlaying(false);
      };
      audio.onplay = () => {
        if (mountedRef.current) setAudioPlaying(true);
      };
      await audio.play();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Text-to-speech playback failed.');
      }
    } finally {
      if (mountedRef.current) {
        setSpeaking(false);
      }
    }
  };

  const confirmAction = async () => {
    if (!interpretation) return;
    try {
      if (interpretation.intent === 'add_task' && interpretation.proposedTask) {
        await onConfirmAddTask(interpretation.proposedTask);
        onToast('success', `Added "${interpretation.proposedTask.title}" to My Tasks.`);
        setInterpretation(null);
      } else if (interpretation.intent === 'complete_task' && interpretation.targetTaskId) {
        await onConfirmCompleteTask(interpretation.targetTaskId);
        onToast('success', `Marked "${interpretation.targetTaskTitle || 'task'}" completed.`);
        setInterpretation(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not apply that action.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
          Multilingual Conversational Assistant
        </p>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
          Talk to Saathi
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Speak in English, Hindi, or Indian regional languages (up to 30 seconds). Audio is processed in memory and not stored.
        </p>
      </div>

      {conversation.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
              Conversation thread
            </h2>
            <button
              type="button"
              onClick={() => setConversation([])}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
            >
              Clear thread
            </button>
          </div>
          <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
            {conversation.map((turn) => (
              <div
                key={turn.id}
                className={`text-sm px-3.5 py-2.5 rounded-xl ${
                  turn.role === 'user'
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 ml-8'
                    : 'bg-violet-50 dark:bg-violet-950/40 text-slate-900 dark:text-slate-100 mr-8'
                }`}
              >
                <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                  {turn.role === 'user' ? 'You' : 'Saathi'}
                </span>
                <p className="leading-relaxed">{turn.text}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {!sarvamConfigured && (
        <div className="px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200">
          Live voice transcription (Saaras v4) and voice output (Bulbul v4 Flash) require{' '}
          <code className="font-mono">SARVAM_API_KEY</code> in Settings &rarr; Secrets.
        </div>
      )}

      {error && (
        <div className="px-4 py-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300" role="alert">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Speech-to-Text & Command Interpreter */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Voice Command Input
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Try: &ldquo;Add Java revision to my tasks&rdquo; or &ldquo;What tasks do I have today?&rdquo;
              </p>
            </div>
            <VoiceRecorderButton
              onRecordingComplete={handleAudioBlob}
              onError={(msg) => setError(msg)}
              disabled={transcribing || isDemoMode}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div>
              <label htmlFor="stt-lang" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Speech recognition language
              </label>
              <select
                id="stt-lang"
                value={sttLanguage}
                onChange={(e) => setSttLanguage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              >
                <option value="unknown">Auto-detect language</option>
                {LANGUAGE_OPTIONS.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="stt-mode" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Transcription mode
              </label>
              <select
                id="stt-mode"
                value={sttMode}
                onChange={(e) => setSttMode(e.target.value as typeof sttMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              >
                <option value="transcribe">Transcribe (original language)</option>
                <option value="translate">Translate to English</option>
                <option value="codemix">Code-mix (e.g., Hinglish)</option>
                <option value="translit">Transliterate (Latin script)</option>
                <option value="verbatim">Verbatim</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="voice-transcript" className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Review transcript before running command
              </label>
              {detectedLanguage && (
                <span className="text-xs font-mono text-violet-700 dark:text-violet-400">
                  Detected: {detectedLanguage}
                </span>
              )}
            </div>
            <textarea
              id="voice-transcript"
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              maxLength={1000}
              placeholder={transcribing ? 'Transcribing audio...' : 'Your recognized speech will appear here (or type a command manually)...'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600 resize-none"
            />
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={handleInterpret}
              disabled={interpreting || transcribing || !transcript.trim() || isDemoMode}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {interpreting && <Loader2 className="w-4 h-4 animate-spin" />}
              {interpreting ? 'Interpreting...' : 'Interpret Command'}
            </button>
          </div>

          {interpretation && (
            <div className="pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div>
                <p className="text-xs font-medium text-violet-700 dark:text-violet-400 mb-1">
                  Intent: {interpretation.intent.replace('_', ' ')}
                </p>
                <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                  {interpretation.spokenReply}
                </p>
              </div>

              {interpretation.proposedTask && interpretation.intent === 'add_task' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-sm space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white">
                    {interpretation.proposedTask.title}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    {interpretation.proposedTask.category} · {interpretation.proposedTask.priority} priority
                    {interpretation.proposedTask.dueDate ? ` · Due ${interpretation.proposedTask.dueDate}` : ''}
                    {interpretation.proposedTask.dueTime ? ` ${interpretation.proposedTask.dueTime}` : ''}
                  </div>
                </div>
              )}

              {interpretation.intent === 'complete_task' && interpretation.targetTaskTitle && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-sm">
                  Mark completed: <strong>{interpretation.targetTaskTitle}</strong>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSpeak(interpretation.spokenReply)}
                  disabled={speaking}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Read Aloud
                </button>
                {interpretation.requiresConfirmation &&
                  ((interpretation.intent === 'add_task' && interpretation.proposedTask) ||
                    (interpretation.intent === 'complete_task' && interpretation.targetTaskId)) && (
                    <>
                      <button
                        type="button"
                        onClick={confirmAction}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Confirm Action
                      </button>
                      <button
                        type="button"
                        onClick={() => setInterpretation(null)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
                      >
                        <X className="w-3.5 h-3.5" />
                        Dismiss
                      </button>
                    </>
                  )}
              </div>
            </div>
          )}
        </section>

        {/* Bulbul v4 Flash Text-to-Speech */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Voice Output (Read Aloud)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Synthesize reminders or responses with verified Bulbul v4 Flash personas.
            </p>
          </div>

          <div>
            <label htmlFor="tts-lang" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Output language
            </label>
            <select
              id="tts-lang"
              value={ttsLanguage}
              onChange={(e) => setTtsLanguage(e.target.value as SupportedLanguageCode)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            >
              {LANGUAGE_OPTIONS.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="tts-speaker" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Voice persona
            </label>
            <select
              id="tts-speaker"
              value={ttsSpeaker}
              onChange={(e) => setTtsSpeaker(e.target.value as BulbulSpeakerId)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            >
              {VERIFIED_SPEAKERS.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.label} — {sp.description}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
              Verified Sarvam Bulbul v4 Flash speaker IDs support all 11 listed BCP-47 language codes.
            </p>
          </div>

          <div>
            <label htmlFor="tts-text" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Text to speak
            </label>
            <textarea
              id="tts-text"
              rows={4}
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              maxLength={1000}
              placeholder="Paste a reminder or response to hear it spoken..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600 resize-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSpeak()}
              disabled={speaking || !ttsText.trim() || isDemoMode}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium whitespace-nowrap disabled:opacity-50"
            >
              {speaking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {speaking ? 'Generating...' : 'Play'}
            </button>
            <button
              type="button"
              onClick={togglePausePlayback}
              disabled={!hasAudio}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap disabled:opacity-40"
            >
              {audioPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {audioPlaying ? 'Pause' : 'Resume'}
            </button>
            <button
              type="button"
              onClick={stopPlayback}
              disabled={!hasAudio}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap disabled:opacity-40"
            >
              <Square className="w-3.5 h-3.5" />
              Stop
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
