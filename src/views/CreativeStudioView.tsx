import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Copy,
  Download,
  FileAudio,
  FileText,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  BulbulSpeakerId,
  DocumentSourceRecord,
  DubbingExportArtifact,
  DubbingJobRecord,
  FocusSessionItem,
  StudyCapsuleRecord,
  StudyCapsuleSourceKind,
  SupportedLanguageCode,
  TaskItem,
} from '../types';
import { LANGUAGE_OPTIONS, VERIFIED_SPEAKERS } from '../types';
import {
  DUBBING_API_FORMATS,
  DUBBING_EXPORT_OPTIONS,
  DUBBING_SOURCE_ONLY_LANGUAGES,
  DUBBING_TARGET_LANGUAGES,
  SARVAM_DUBBING_PLAN_LIMITS,
  validateDubbingMediaUpload,
  type DubbingExportOption,
} from '../lib/mediaValidation';
import {
  base64WavToObjectUrl,
  computeClientWeeklyStats,
  createStudioDubbingJob,
  generateStudioScript,
  getStudioDubbingExports,
  getStudioDubbingStatus,
  startStudioDubbingJob,
  synthesizeStudioAudio,
  uploadStudioDubbingMedia,
} from '../lib/studioApi';

interface CreativeStudioViewProps {
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  documents: DocumentSourceRecord[];
  capsules: StudyCapsuleRecord[];
  dubbingJobs: DubbingJobRecord[];
  defaultLanguage: SupportedLanguageCode;
  defaultSpeaker: BulbulSpeakerId;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  onSaveCapsule: (capsule: {
    sourceKind: StudyCapsuleSourceKind;
    sourceTitle: string;
    title: string;
    language: SupportedLanguageCode;
    speaker: BulbulSpeakerId;
    scriptText: string;
    durationEstimateSec: number;
  }) => Promise<void>;
  onDeleteCapsule: (id: string) => Promise<void>;
  onSaveDubbingJob: (job: {
    jobId: string;
    jobName: string;
    mediaType: 'video' | 'audio';
    sourceLanguage: string;
    targetLanguages: string[];
    exportOptions: DubbingExportOption[];
    status: DubbingJobRecord['status'];
    progress: number;
    currentStep: string;
    rightsAttested: true;
    outputCount: number;
  }) => Promise<void>;
  onDeleteDubbingJob: (id: string) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info', message: string) => void;
}

type StudioTab = 'capsule' | 'story' | 'dubbing' | 'library';

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function CreativeStudioView({
  tasks,
  focusSessions,
  documents,
  capsules,
  dubbingJobs,
  defaultLanguage,
  defaultSpeaker,
  sarvamConfigured,
  isDemoMode,
  onSaveCapsule,
  onDeleteCapsule,
  onSaveDubbingJob,
  onDeleteDubbingJob,
  onToast,
}: CreativeStudioViewProps) {
  const [studioTab, setStudioTab] = useState<StudioTab>('capsule');

  // ---------- AI Study Capsule + Progress Story Editor & Audio Player State ----------
  const [sourceKind, setSourceKind] = useState<StudyCapsuleSourceKind>('topic');
  const [sourceTitle, setSourceTitle] = useState('Operating Systems: Virtual Memory & Paging');
  const [sourceContext, setSourceContext] = useState(
    'Virtual memory separates logical addresses from physical RAM frames using page tables and TLBs, enabling demand paging and isolated processes.'
  );
  const [selectedMissionId, setSelectedMissionId] = useState('');
  const [selectedDocId, setSelectedDocId] = useState('');
  const [tone, setTone] = useState<'concise' | 'storytelling' | 'exam_revision'>('concise');

  const [capsuleLanguage, setCapsuleLanguage] = useState<SupportedLanguageCode>(defaultLanguage);
  const [capsuleSpeaker, setCapsuleSpeaker] = useState<BulbulSpeakerId>(defaultSpeaker);
  const [capsulePace, setCapsulePace] = useState<number>(1.0);

  const [capsuleTitle, setCapsuleTitle] = useState('Operating Systems: Virtual Memory Capsule');
  const [scriptText, setScriptText] = useState('');
  const [durationEstimateSec, setDurationEstimateSec] = useState(60);
  const [generatingScript, setGeneratingScript] = useState(false);
  const [generatingAudio, setGeneratingAudio] = useState(false);
  const [savingCapsule, setSavingCapsule] = useState(false);

  const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioCurrentSec, setAudioCurrentSec] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioObjectUrl) {
        URL.revokeObjectURL(audioObjectUrl);
      }
    };
  }, [audioObjectUrl]);

  const weeklyStats = useMemo(
    () =>
      computeClientWeeklyStats({
        tasks,
        focusSessions,
        documentsCount: documents.length,
      }),
    [tasks, focusSessions, documents.length]
  );

  const completedMissions = useMemo(
    () => tasks.filter((t) => t.status === 'completed'),
    [tasks]
  );

  const scriptWordCount = useMemo(
    () => (scriptText.trim() ? scriptText.trim().split(/\s+/).length : 0),
    [scriptText]
  );

  const applySourceSelection = (kind: StudyCapsuleSourceKind) => {
    setSourceKind(kind);
    if (kind === 'mission') {
      const target = completedMissions.find((t) => t.id === selectedMissionId) ?? completedMissions[0] ?? tasks[0];
      if (target) {
        setSelectedMissionId(target.id);
        setSourceTitle(target.title);
        setSourceContext(
          [
            `Mission: ${target.title}`,
            `Category: ${target.category} (${target.status})`,
            target.description ? `Description: ${target.description}` : '',
            target.notes ? `Notes: ${target.notes}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
      }
    } else if (kind === 'document') {
      const doc = documents.find((d) => d.id === selectedDocId) ?? documents[0];
      if (doc) {
        setSelectedDocId(doc.id);
        setSourceTitle(doc.title);
        setSourceContext(
          [
            `Document: ${doc.title} (${doc.subject || doc.docType})`,
            doc.summary ? `Summary: ${doc.summary}` : '',
            doc.topics?.length ? `Key Topics: ${doc.topics.join(', ')}` : '',
          ]
            .filter(Boolean)
            .join('\n')
        );
      }
    } else if (kind === 'weekly_story') {
      setSourceTitle(`Weekly Progress Story (${weeklyStats.periodLabel})`);
      setSourceContext(JSON.stringify(weeklyStats));
    }
  };

  const replaceAudioUrl = (nextUrl: string | null) => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    setAudioCurrentSec(0);
    setAudioDurationSec(0);
    setAudioObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
  };

  const handleGenerateScript = async (kindOverride?: StudyCapsuleSourceKind) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to generate Study Capsule scripts using Sarvam 105B.');
      return;
    }
    const activeKind = kindOverride ?? sourceKind;
    if (activeKind === 'weekly_story' && !weeklyStats.hasRealActivity) {
      onToast('error', 'Complete a task or focus session first so your Progress Story uses real activity.');
      return;
    }
    if (activeKind !== 'weekly_story' && (!sourceTitle.trim() || !sourceContext.trim())) {
      onToast('error', 'Enter a topic title and study notes before generating a script.');
      return;
    }

    setGeneratingScript(true);
    try {
      const res = await generateStudioScript({
        sourceKind: activeKind,
        sourceTitle:
          activeKind === 'weekly_story'
            ? `Weekly Progress (${weeklyStats.periodLabel})`
            : sourceTitle.trim(),
        sourceContext: sourceContext.trim(),
        language: capsuleLanguage,
        tone,
        tasks: activeKind === 'weekly_story' ? tasks : undefined,
        focusSessions: activeKind === 'weekly_story' ? focusSessions : undefined,
        documentsCount: activeKind === 'weekly_story' ? documents.length : undefined,
      });
      setSourceKind(activeKind);
      setCapsuleTitle(res.title);
      setScriptText(res.scriptText);
      setDurationEstimateSec(res.durationEstimateSec);
      replaceAudioUrl(null);
      if (kindOverride === 'weekly_story') {
        setStudioTab('capsule');
      }
      onToast('success', 'Script drafted with Sarvam 105B. Review or edit before generating audio.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not generate script.');
    } finally {
      setGeneratingScript(false);
    }
  };

  const handleGenerateAudio = async () => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to narrate scripts using Bulbul v4 Flash.');
      return;
    }
    if (!scriptText.trim()) {
      onToast('error', 'Write or generate a narration script first.');
      return;
    }

    setGeneratingAudio(true);
    try {
      const res = await synthesizeStudioAudio({
        scriptText: scriptText.trim(),
        language: capsuleLanguage,
        speaker: capsuleSpeaker,
        pace: capsulePace,
      });
      const url = base64WavToObjectUrl(res.audioBase64);
      replaceAudioUrl(url);
      setDurationEstimateSec(res.durationEstimateSec);
      onToast('success', 'Bulbul v4 Flash narration audio is ready to play.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not generate narration audio.');
    } finally {
      setGeneratingAudio(false);
    }
  };

  const handleTogglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !audioObjectUrl) return;
    if (audio.paused) {
      void audio.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  const handleDownloadWav = () => {
    if (!audioObjectUrl) return;
    const link = document.createElement('a');
    const safeName = (capsuleTitle || 'study-capsule').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
    link.href = audioObjectUrl;
    link.download = `${safeName || 'study-capsule'}.wav`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleExportMarkdown = () => {
    if (!scriptText.trim()) return;
    const md = `# ${capsuleTitle || sourceTitle}\n\nLanguage: ${capsuleLanguage} · Speaker: ${capsuleSpeaker}\n\n${scriptText.trim()}\n`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const safeName = (capsuleTitle || 'study-capsule').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
    link.href = url;
    link.download = `${safeName || 'study-capsule'}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleShareCapsule = async () => {
    if (!scriptText.trim()) return;
    const text = `${capsuleTitle}\n\n${scriptText.trim()}`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: capsuleTitle, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      onToast('success', 'Capsule script copied to clipboard for sharing.');
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        onToast('success', 'Capsule script copied to clipboard.');
      } catch {
        onToast('error', 'Clipboard access is unavailable in this browser.');
      }
    }
  };

  const handlePersistCapsule = async () => {
    if (!scriptText.trim()) {
      onToast('error', 'Generate or type a capsule script before saving.');
      return;
    }
    setSavingCapsule(true);
    try {
      await onSaveCapsule({
        sourceKind,
        sourceTitle: sourceTitle.trim() || 'Study Topic',
        title: (capsuleTitle || sourceTitle || 'Study Capsule').trim().slice(0, 160),
        language: capsuleLanguage,
        speaker: capsuleSpeaker,
        scriptText: scriptText.trim().slice(0, 4000),
        durationEstimateSec: Math.max(1, Math.min(900, Math.round(audioDurationSec || durationEstimateSec || 30))),
      });
    } finally {
      setSavingCapsule(false);
    }
  };

  // ---------- Multilingual Dubbing Studio State ----------
  const [dubJobName, setDubJobName] = useState('Lecture Clip Localization');
  const [dubSourceLanguage, setDubSourceLanguage] = useState<string>('auto');
  const [dubTargetLanguages, setDubTargetLanguages] = useState<string[]>(['hi-IN']);
  const [dubExportOptions, setDubExportOptions] = useState<DubbingExportOption[]>(['video', 'srt']);
  const [dubRightsAttested, setDubRightsAttested] = useState(false);
  const [dubSelectedFile, setDubSelectedFile] = useState<File | null>(null);
  const [dubFileValidationMsg, setDubFileValidationMsg] = useState('');
  const [dubMediaType, setDubMediaType] = useState<'video' | 'audio'>('video');

  const [activeDubJobId, setActiveDubJobId] = useState<string | null>(null);
  const [dubPhase, setDubPhase] = useState<'idle' | 'creating' | 'uploading' | 'starting' | 'polling' | 'completed' | 'failed'>('idle');
  const [dubProgress, setDubProgress] = useState(0);
  const [dubCurrentStep, setDubCurrentStep] = useState('Ready');
  const [dubExports, setDubExports] = useState<DubbingExportArtifact[]>([]);
  const [dubPollingActive, setDubPollingActive] = useState(false);

  const dubFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSelectDubFile = async (file: File | null) => {
    setDubFileValidationMsg('');
    if (!file) {
      setDubSelectedFile(null);
      return;
    }
    const headerSlice = await file.slice(0, 32).arrayBuffer();
    const check = validateDubbingMediaUpload({
      bytes: new Uint8Array(headerSlice.byteLength >= 128 ? headerSlice : new ArrayBuffer(128)),
      mimetype: file.type,
      filename: file.name,
    });
    // Real size check separately since headerSlice is 32 bytes
    if (file.size < 128 || file.size > 50 * 1024 * 1024) {
      setDubSelectedFile(null);
      setDubFileValidationMsg(
        file.size > 50 * 1024 * 1024
          ? 'File exceeds the 50 MB preview upload cap.'
          : 'File is too small or empty.'
      );
      return;
    }
    if (!check.ok && check.code !== 'MEDIA_TOO_SMALL') {
      setDubSelectedFile(null);
      setDubFileValidationMsg(check.message);
      return;
    }
    if (check.ok) {
      setDubMediaType(check.mediaType);
      if (check.mediaType === 'audio') {
        setDubExportOptions((prev) =>
          prev.includes('audio') ? prev.filter((o) => o !== 'video') : ['audio', 'srt']
        );
      }
    }
    setDubSelectedFile(file);
    if (!dubJobName.trim() || dubJobName === 'Lecture Clip Localization') {
      setDubJobName(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
    }
  };

  const toggleTargetLanguage = (code: string) => {
    setDubTargetLanguages((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : prev.length < 12
        ? [...prev, code]
        : prev
    );
  };

  const toggleExportOption = (opt: DubbingExportOption) => {
    setDubExportOptions((prev) =>
      prev.includes(opt) ? (prev.length > 1 ? prev.filter((o) => o !== opt) : prev) : [...prev, opt]
    );
  };

  const pollDubbingUntilSettled = async (
    jobId: string,
    snapshotMeta: {
      jobName: string;
      mediaType: 'video' | 'audio';
      sourceLanguage: string;
      targetLanguages: string[];
      exportOptions: DubbingExportOption[];
    }
  ) => {
    setDubPollingActive(true);
    try {
      for (let attempt = 0; attempt < 24; attempt += 1) {
        const st = await getStudioDubbingStatus(jobId);
        setDubProgress(st.progress);
        setDubCurrentStep(st.currentStep || st.status);

        if (st.status === 'completed') {
          setDubPhase('completed');
          setDubProgress(100);
          const exp = await getStudioDubbingExports(jobId);
          setDubExports(exp.artifacts);
          await onSaveDubbingJob({
            jobId,
            jobName: snapshotMeta.jobName,
            mediaType: snapshotMeta.mediaType,
            sourceLanguage: snapshotMeta.sourceLanguage,
            targetLanguages: snapshotMeta.targetLanguages,
            exportOptions: snapshotMeta.exportOptions,
            status: 'completed',
            progress: 100,
            currentStep: 'Completed',
            rightsAttested: true,
            outputCount: exp.artifacts.length,
          });
          onToast('success', 'Dubbing outputs are ready to preview and download.');
          return;
        }
        if (st.status === 'failed') {
          setDubPhase('failed');
          setDubCurrentStep(st.errorMessage || 'Dubbing job failed');
          await onSaveDubbingJob({
            jobId,
            jobName: snapshotMeta.jobName,
            mediaType: snapshotMeta.mediaType,
            sourceLanguage: snapshotMeta.sourceLanguage,
            targetLanguages: snapshotMeta.targetLanguages,
            exportOptions: snapshotMeta.exportOptions,
            status: 'failed',
            progress: st.progress,
            currentStep: st.errorMessage || 'Failed',
            rightsAttested: true,
            outputCount: 0,
          });
          onToast('error', st.errorMessage || 'Dubbing job failed.');
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
      onToast('info', 'Dubbing job is still running. Use Refresh Status anytime to check exports.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not poll dubbing progress.');
    } finally {
      setDubPollingActive(false);
    }
  };

  const handleRunDubbingPipeline = async () => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to run Sarvam Content Studio dubbing jobs.');
      return;
    }
    if (!dubRightsAttested) {
      onToast('error', 'Confirm media ownership or usage permission before starting a dubbing job.');
      return;
    }
    if (!dubSelectedFile) {
      onToast('error', 'Select an MP4, MOV, MKV, WebM, AVI, FLV, WMV, M4A, MP3, or WAV file first.');
      return;
    }
    if (dubTargetLanguages.length === 0) {
      onToast('error', 'Select at least one target language.');
      return;
    }

    setDubExports([]);
    setDubPhase('creating');
    setDubProgress(10);
    setDubCurrentStep('Creating Content Studio job');

    try {
      const created = await createStudioDubbingJob({
        name: dubJobName.trim() || dubSelectedFile.name.slice(0, 120),
        sourceLanguage: dubSourceLanguage,
        targetLanguages: dubTargetLanguages,
        mediaType: dubMediaType,
        exportOptions: dubExportOptions,
        rightsAttested: true,
      });
      setActiveDubJobId(created.jobId);

      setDubPhase('uploading');
      setDubProgress(30);
      setDubCurrentStep('Uploading media to signed storage destination');
      await uploadStudioDubbingMedia({
        jobId: created.jobId,
        file: dubSelectedFile,
        rightsAttested: true,
      });

      setDubPhase('starting');
      setDubProgress(50);
      setDubCurrentStep('Starting multilingual dubbing pipeline');
      await startStudioDubbingJob(created.jobId);

      const jobMeta = {
        jobName: dubJobName.trim() || dubSelectedFile.name.slice(0, 120),
        mediaType: dubMediaType,
        sourceLanguage: dubSourceLanguage,
        targetLanguages: dubTargetLanguages,
        exportOptions: dubExportOptions,
      };
      await onSaveDubbingJob({
        jobId: created.jobId,
        ...jobMeta,
        status: 'queued',
        progress: 50,
        currentStep: 'Queued for localization',
        rightsAttested: true,
        outputCount: 0,
      });

      setDubPhase('polling');
      await pollDubbingUntilSettled(created.jobId, jobMeta);
    } catch (err) {
      setDubPhase('failed');
      setDubCurrentStep(err instanceof Error ? err.message : 'Dubbing pipeline failed');
      onToast('error', err instanceof Error ? err.message : 'Dubbing request failed.');
    }
  };

  const handleRefreshActiveDubbing = async (jobIdToCheck: string) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to check live dubbing status.');
      return;
    }
    try {
      const st = await getStudioDubbingStatus(jobIdToCheck);
      setActiveDubJobId(jobIdToCheck);
      setDubProgress(st.progress);
      setDubCurrentStep(st.currentStep || st.status);
      if (st.status === 'completed') {
        setDubPhase('completed');
        const exp = await getStudioDubbingExports(jobIdToCheck);
        setDubExports(exp.artifacts);
        onToast('success', `Fetched ${exp.artifacts.length} export deliverables.`);
      } else {
        setDubPhase(st.status === 'failed' ? 'failed' : 'polling');
        onToast('info', `Job status: ${st.status} (${st.progress}%)`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not fetch dubbing status.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Studio Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Study Capsule & Progress Studio
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Turn study topics, documents, and weekly progress into narrated audio capsules or localize videos across Indian languages.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
          {(
            [
              { id: 'capsule', label: 'Study Capsule', icon: BookOpen },
              { id: 'story', label: 'Progress Story', icon: Sparkles },
              { id: 'dubbing', label: 'Dubbing Studio', icon: Film },
              { id: 'library', label: `Library (${capsules.length + dubbingJobs.length})`, icon: FolderOpen },
            ] as Array<{ id: StudioTab; label: string; icon: typeof BookOpen }>
          ).map((tab) => {
            const Icon = tab.icon;
            const active = studioTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStudioTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-violet-600'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {!sarvamConfigured && !isDemoMode && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          Sarvam API credentials are not configured on the server yet. You can still inspect grounded Progress Story stats, write scripts locally, and review saved library items.
        </div>
      )}

      {/* TAB 1: AI STUDY CAPSULE */}
      {studioTab === 'capsule' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Source & Voice Controls */}
          <section className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                1. Source & Voice Settings
              </h2>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Sarvam 105B + Bulbul v4 Flash
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'topic', label: 'Topic' },
                  { id: 'mission', label: 'Mission' },
                  { id: 'document', label: 'Document' },
                  { id: 'weekly_story', label: 'Week Recap' },
                ] as Array<{ id: StudyCapsuleSourceKind; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => applySourceSelection(item.id)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                    sourceKind === item.id
                      ? 'border-violet-600 bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200 dark:border-violet-500'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {sourceKind === 'mission' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Pick Completed or Active Mission
                </label>
                <select
                  value={selectedMissionId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedMissionId(id);
                    const picked = tasks.find((t) => t.id === id);
                    if (picked) {
                      setSourceTitle(picked.title);
                      setSourceContext(
                        [picked.title, picked.description, picked.notes].filter(Boolean).join('\n')
                      );
                    }
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {tasks.length === 0 ? (
                    <option value="">No missions yet</option>
                  ) : (
                    tasks.map((task) => (
                      <option key={task.id} value={task.id}>
                        [{task.status === 'completed' ? 'Done' : 'Active'}] {task.title}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {sourceKind === 'document' && (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Pick Uploaded Document
                </label>
                <select
                  value={selectedDocId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedDocId(id);
                    const doc = documents.find((d) => d.id === id);
                    if (doc) {
                      setSourceTitle(doc.title);
                      setSourceContext(
                        [doc.summary, doc.topics?.length ? `Topics: ${doc.topics.join(', ')}` : '']
                          .filter(Boolean)
                          .join('\n')
                      );
                    }
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {documents.length === 0 ? (
                    <option value="">No documents uploaded yet</option>
                  ) : (
                    documents.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.docType})
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {sourceKind !== 'weekly_story' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Topic or Capsule Title
                  </label>
                  <input
                    type="text"
                    value={sourceTitle}
                    onChange={(e) => setSourceTitle(e.target.value)}
                    maxLength={160}
                    placeholder="e.g., Binary Search Trees Revision"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Notes or Key Points to Cover
                  </label>
                  <textarea
                    rows={4}
                    value={sourceContext}
                    onChange={(e) => setSourceContext(e.target.value)}
                    maxLength={4000}
                    placeholder="Paste lecture points, definitions, or syllabus notes..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 text-xs space-y-1.5">
                <p className="font-semibold text-slate-900 dark:text-white">
                  Grounded Weekly Activity ({weeklyStats.periodLabel})
                </p>
                <p className="text-slate-600 dark:text-slate-300 tabular-nums">
                  {weeklyStats.missionsCompletedThisWeek} completed this week · {weeklyStats.focusMinutesThisWeek} focus min · {weeklyStats.pendingMissionsCount} upcoming
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Narration Language
                </label>
                <select
                  value={capsuleLanguage}
                  onChange={(e) => setCapsuleLanguage(e.target.value as SupportedLanguageCode)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {LANGUAGE_OPTIONS.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Narration Style
                </label>
                <select
                  value={tone}
                  onChange={(e) => setTone(e.target.value as typeof tone)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="concise">Concise Explainer</option>
                  <option value="exam_revision">Exam Recall Prep</option>
                  <option value="storytelling">Analogy & Story</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Bulbul v4 Flash Voice
                </label>
                <select
                  value={capsuleSpeaker}
                  onChange={(e) => setCapsuleSpeaker(e.target.value as BulbulSpeakerId)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {VERIFIED_SPEAKERS.map((spk) => (
                    <option key={spk.id} value={spk.id}>
                      {spk.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Speaking Pace (<span className="tabular-nums">{capsulePace.toFixed(2)}x</span>)
                </label>
                <input
                  type="range"
                  min={0.8}
                  max={1.3}
                  step={0.05}
                  value={capsulePace}
                  onChange={(e) => setCapsulePace(Number(e.target.value))}
                  className="w-full accent-violet-700 mt-2"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerateScript()}
              disabled={generatingScript}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {generatingScript ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              <span>{generatingScript ? 'Drafting script...' : 'Generate Narration Script'}</span>
            </button>
          </section>

          {/* Right Script Editor & Audio Studio Player */}
          <section className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                2. Script Preview & Audio Player
              </h2>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                {scriptWordCount} words · ~{formatClock(durationEstimateSec)}
              </span>
            </div>

            <input
              type="text"
              value={capsuleTitle}
              onChange={(e) => setCapsuleTitle(e.target.value)}
              maxLength={160}
              aria-label="Capsule title"
              placeholder="Capsule title"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm font-semibold text-slate-900 dark:text-white"
            />

            <textarea
              rows={9}
              value={scriptText}
              onChange={(e) => {
                setScriptText(e.target.value);
                const words = e.target.value.trim() ? e.target.value.trim().split(/\s+/).length : 0;
                setDurationEstimateSec(Math.max(5, Math.round((words / 135) * 60)));
              }}
              maxLength={4000}
              aria-label="Narration script editor"
              placeholder="Your generated or custom spoken narration script appears here. Edit any sentence before generating Bulbul v4 Flash audio..."
              className="w-full flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3.5 text-sm leading-relaxed text-slate-800 dark:text-slate-100"
            />

            {/* Primary Audio & Save Toolbar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleGenerateAudio()}
                disabled={generatingAudio || !scriptText.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-violet-600 hover:bg-slate-800 dark:hover:bg-violet-700 disabled:opacity-50 text-white text-sm font-semibold"
              >
                {generatingAudio ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
                <span>{generatingAudio ? 'Generating WAV...' : 'Generate Audio'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePersistCapsule()}
                disabled={savingCapsule || !scriptText.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-sm font-medium text-slate-800 dark:text-slate-100"
              >
                <Save className="w-4 h-4" />
                <span>{savingCapsule ? 'Saving...' : 'Save Capsule'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportMarkdown}
                disabled={!scriptText.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Export .md</span>
              </button>

              <button
                type="button"
                onClick={() => void handleShareCapsule()}
                disabled={!scriptText.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            </div>

            {/* Interactive Audio Player */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3">
              <audio
                ref={audioRef}
                src={audioObjectUrl || undefined}
                onTimeUpdate={(e) => setAudioCurrentSec(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setAudioDurationSec(e.currentTarget.duration)}
                onEnded={() => setIsPlaying(false)}
                className="hidden"
              />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  disabled={!audioObjectUrl}
                  aria-label={isPlaying ? 'Pause narration' : 'Play narration'}
                  className="w-10 h-10 rounded-full bg-violet-700 hover:bg-violet-800 disabled:bg-slate-300 dark:disabled:bg-slate-800 text-white flex items-center justify-center shrink-0 transition-colors"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 mb-1">
                    <span className="truncate font-medium">
                      {audioObjectUrl ? capsuleTitle || 'Narrated Study Capsule' : 'Generate audio above to listen'}
                    </span>
                    <span className="font-mono tabular-nums shrink-0 ml-2">
                      {formatClock(audioCurrentSec)} / {formatClock(audioDurationSec || durationEstimateSec)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={audioDurationSec || 100}
                    step={0.1}
                    disabled={!audioObjectUrl}
                    value={audioCurrentSec}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      if (audioRef.current) audioRef.current.currentTime = t;
                      setAudioCurrentSec(t);
                    }}
                    className="w-full accent-violet-700"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleDownloadWav}
                  disabled={!audioObjectUrl}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium text-slate-800 dark:text-slate-100 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>WAV</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: GROUNDED WEEKLY PROGRESS STORY */}
      {studioTab === 'story' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
                Weekly Progress Story ({weeklyStats.periodLabel})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Calculated strictly from your real completed missions, focus sessions, and upcoming deadlines. Zero fabricated stats.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={capsuleLanguage}
                onChange={(e) => setCapsuleLanguage(e.target.value as SupportedLanguageCode)}
                aria-label="Story narration language"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                {LANGUAGE_OPTIONS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleGenerateScript('weekly_story')}
                disabled={generatingScript || !weeklyStats.hasRealActivity}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {generatingScript ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>Create Narrated Story</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Completed This Week</p>
              <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {weeklyStats.missionsCompletedThisWeek}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Focus Minutes (7d)</p>
              <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {weeklyStats.focusMinutesThisWeek}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Subjects Studied</p>
              <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {weeklyStats.subjectsStudied.length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Upcoming Missions</p>
              <p className="font-display text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
                {weeklyStats.pendingMissionsCount}
              </p>
            </div>
          </div>

          {!weeklyStats.hasRealActivity ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm text-slate-500 dark:text-slate-400">
              No completed tasks or focus sessions found yet. Finish a mission or Pomodoro block first to generate a factual Progress Story.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Verified Wins This Week
                </h3>
                {weeklyStats.completedTitlesSample.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No tasks marked completed inside the current 7-day window ({weeklyStats.missionsCompletedTotal} completed overall).
                  </p>
                ) : (
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
                    {weeklyStats.completedTitlesSample.map((title) => (
                      <li key={title} className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="truncate">{title}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Active Focus & Upcoming Goals
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Categories covered: {weeklyStats.subjectsStudied.length > 0 ? weeklyStats.subjectsStudied.join(', ') : 'None yet'} ·{' '}
                  {weeklyStats.overdueCount} overdue · {weeklyStats.documentsIndexedCount} documents indexed.
                </p>
                {weeklyStats.upcomingTitlesSample.length > 0 && (
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 pt-1">
                    {weeklyStats.upcomingTitlesSample.map((title) => (
                      <li key={title} className="truncate">
                        • {title}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MULTILINGUAL VIDEO & AUDIO DUBBING STUDIO */}
      {studioTab === 'dubbing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Configuration & Rights Attestation */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Multilingual Dubbing Workspace
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                Preset voices only
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Project Title
              </label>
              <input
                type="text"
                value={dubJobName}
                onChange={(e) => setDubJobName(e.target.value)}
                maxLength={120}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            {/* File Dropzone */}
            <div>
              <input
                ref={dubFileInputRef}
                type="file"
                accept=".mp4,.mov,.mkv,.webm,.avi,.flv,.wmv,.m4a,.mp3,.wav,video/*,audio/*"
                className="hidden"
                onChange={(e) => void handleSelectDubFile(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                onClick={() => dubFileInputRef.current?.click()}
                className="w-full rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-violet-600 bg-slate-50 dark:bg-slate-950 p-5 text-center space-y-1.5 transition-colors"
              >
                <Upload className="w-5 h-5 mx-auto text-violet-700 dark:text-violet-400" />
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                  {dubSelectedFile ? dubSelectedFile.name : 'Choose a video or audio file to localize'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dubSelectedFile
                    ? `${(dubSelectedFile.size / (1024 * 1024)).toFixed(2)} MB · Detected ${dubMediaType.toUpperCase()}`
                    : `API formats: ${DUBBING_API_FORMATS.join(', ')} · Max 50 MB preview upload`}
                </p>
              </button>
              {dubFileValidationMsg && (
                <p className="text-xs text-rose-600 dark:text-rose-400 mt-1.5">{dubFileValidationMsg}</p>
              )}
            </div>

            {/* Source & Target Languages */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Source Language
                </label>
                <select
                  value={dubSourceLanguage}
                  onChange={(e) => setDubSourceLanguage(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {DUBBING_SOURCE_ONLY_LANGUAGES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.label}
                    </option>
                  ))}
                  {DUBBING_TARGET_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Media Track Mode
                </label>
                <select
                  value={dubMediaType}
                  onChange={(e) => setDubMediaType(e.target.value as 'video' | 'audio')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="video">Video + Audio</option>
                  <option value="audio">Audio Only</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Target Languages (12 documented Dubbing outputs)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {DUBBING_TARGET_LANGUAGES.map((lang) => {
                  const selected = dubTargetLanguages.includes(lang.code);
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => toggleTargetLanguage(lang.code)}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${
                        selected
                          ? 'border-violet-600 bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {lang.label.split(' ')[0]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Export Deliverables
              </label>
              <div className="flex flex-wrap gap-2">
                {DUBBING_EXPORT_OPTIONS.map((opt) => {
                  const checked = dubExportOptions.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => toggleExportOption(opt.id)}
                      className={`px-2.5 py-1 rounded-lg border text-xs font-medium ${
                        checked
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-violet-500 dark:bg-violet-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mandatory Rights & Privacy Attestation */}
            <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={dubRightsAttested}
                onChange={(e) => setDubRightsAttested(e.target.checked)}
                className="mt-0.5 accent-violet-700"
              />
              <span>
                I confirm that I own this recording or have explicit permission to localize it, and I understand TaskSaathi uses preset voices only (third-party voice cloning is disabled).
              </span>
            </label>

            <button
              type="button"
              onClick={() => void handleRunDubbingPipeline()}
              disabled={!dubRightsAttested || !dubSelectedFile || dubPhase === 'creating' || dubPhase === 'uploading' || dubPhase === 'starting'}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-semibold"
            >
              {dubPhase === 'creating' || dubPhase === 'uploading' || dubPhase === 'starting' || dubPollingActive ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Clapperboard className="w-4 h-4" />
              )}
              <span>Create, Upload & Start Dubbing</span>
            </button>
          </section>

          {/* Right Live Job Tracker & Export Outputs */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Job Progress & Exports
              </h2>
              {activeDubJobId && (
                <button
                  type="button"
                  onClick={() => void handleRefreshActiveDubbing(activeDubJobId)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Refresh Status</span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-100">
                  {dubCurrentStep}
                </span>
                <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {dubProgress}%
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    dubPhase === 'failed'
                      ? 'bg-rose-600'
                      : dubPhase === 'completed'
                      ? 'bg-emerald-600'
                      : 'bg-violet-700'
                  }`}
                  style={{ width: `${dubProgress}%` }}
                />
              </div>
              {activeDubJobId && (
                <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  Job ID: {activeDubJobId} · Raw upload discarded after signed transfer
                </p>
              )}
            </div>

            {/* Completed Export Artifacts */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Completed Deliverables ({dubExports.length})
              </h3>
              {dubExports.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  Signed export links (`video`, `audio`, `srt`, `vtt`) appear here automatically once Sarvam finishes localizing your file.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {dubExports.map((art, idx) => (
                    <div
                      key={`${art.targetLanguage}-${art.exportType}-${idx}`}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 flex flex-col gap-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs">
                          <span className="font-semibold text-slate-900 dark:text-white uppercase">
                            {art.exportType}
                          </span>{' '}
                          <span className="text-slate-500 dark:text-slate-400">
                            · {art.targetLanguage} · {art.status}
                          </span>
                        </div>
                        {art.downloadUrl ? (
                          <a
                            href={art.downloadUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </a>
                        ) : (
                          <span className="text-[11px] text-amber-600">URL pending</span>
                        )}
                      </div>
                      {art.downloadUrl && art.exportType.startsWith('audio') && (
                        <audio controls src={art.downloadUrl} className="w-full h-8" />
                      )}
                      {art.downloadUrl && art.exportType === 'video' && (
                        <video controls src={art.downloadUrl} className="w-full max-h-48 rounded-lg bg-black" />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Sarvam Content Studio Plan Limits Reference */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1">
              <p className="font-semibold text-slate-800 dark:text-slate-100">
                Supported Content Studio Tier Limits & Privacy
              </p>
              <p className="tabular-nums">
                {SARVAM_DUBBING_PLAN_LIMITS.map((p) => `${p.tier}: ${p.maxFileSize} / ${p.maxDuration}`).join(' · ')}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                TaskSaathi validates media containers in memory (50 MB preview cap), transfers straight to Sarvam signed storage, and never writes uploaded audio/video blobs to Firestore.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: SAVED OUTPUT LIBRARY */}
      {studioTab === 'library' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Saved Study Capsules & Stories ({capsules.length})
            </h2>
            {capsules.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                No saved Study Capsules yet. Draft one in Study Capsule or Progress Story and click Save.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {capsules.map((cap) => (
                  <div key={cap.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {cap.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {cap.sourceKind.replace('_', ' ')} · {cap.language} · ~{formatClock(cap.durationEstimateSec)}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 line-clamp-2">
                        {cap.scriptText}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSourceKind(cap.sourceKind);
                          setSourceTitle(cap.sourceTitle);
                          setCapsuleTitle(cap.title);
                          setCapsuleLanguage(cap.language);
                          setCapsuleSpeaker(cap.speaker);
                          setScriptText(cap.scriptText);
                          setDurationEstimateSec(cap.durationEstimateSec);
                          replaceAudioUrl(null);
                          setStudioTab('capsule');
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(cap.scriptText);
                          onToast('success', 'Copied script.');
                        }}
                        aria-label="Copy script"
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-white"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteCapsule(cap.id)}
                        aria-label="Delete capsule"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
              Dubbing Jobs History ({dubbingJobs.length})
            </h2>
            {dubbingJobs.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                No dubbing jobs recorded yet. Localize a clip in Dubbing Studio to track jobs here.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {dubbingJobs.map((job) => (
                  <div key={job.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                        <FileAudio className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400 shrink-0" />
                        <span className="truncate">{job.jobName}</span>
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {job.status} ({job.progress}%) · {job.sourceLanguage} → {job.targetLanguages.join(', ')}
                      </p>
                      <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                        ID: {job.jobId} · Exports: {job.exportOptions.join(', ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setStudioTab('dubbing');
                          void handleRefreshActiveDubbing(job.jobId);
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        Check
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteDubbingJob(job.id)}
                        aria-label="Delete dubbing job"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
