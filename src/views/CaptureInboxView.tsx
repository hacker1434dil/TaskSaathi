import { useRef, useState } from 'react';
import {
  Archive,
  Check,
  FileText,
  Inbox,
  Loader2,
  Mic,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import { extractMissionsFromCapture, transcribeAudio } from '../lib/api';
import { todayDateKey } from '../lib/dates';
import {
  CAPTURE_SOURCE_LABELS,
  CAPTURE_SOURCE_OPTIONS,
  createCaptureItem,
} from '../lib/missions';
import type {
  CaptureItem,
  CaptureSourceType,
  ExtractedMissionCandidate,
  MissionStage,
  SupportedLanguageCode,
} from '../types';

interface CaptureInboxViewProps {
  captures: CaptureItem[];
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  onSaveCapture: (item: CaptureItem) => void;
  onDeleteCapture: (id: string) => void;
  onApproveCandidate: (
    candidate: ExtractedMissionCandidate,
    capture: CaptureItem,
    stage: MissionStage
  ) => Promise<void>;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

const MAX_TEXT_FILE_BYTES = 200 * 1024;
const ALLOWED_TEXT_EXTS = ['.txt', '.md', '.csv', '.json'];

export function CaptureInboxView({
  captures,
  language,
  sarvamConfigured,
  isDemoMode,
  onSaveCapture,
  onDeleteCapture,
  onApproveCandidate,
  onToast,
}: CaptureInboxViewProps) {
  const [title, setTitle] = useState('');
  const [sourceType, setSourceType] = useState<CaptureSourceType>('notes');
  const [sourceLabel, setSourceLabel] = useState('');
  const [rawText, setRawText] = useState('');
  const [fileHint, setFileHint] = useState('');

  const [transcribing, setTranscribing] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [approvingKey, setApprovingKey] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<'all' | 'unprocessed' | 'extracted'>('all');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedSourceMeta =
    CAPTURE_SOURCE_OPTIONS.find((o) => o.id === sourceType) || CAPTURE_SOURCE_OPTIONS[0];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.pdf')) {
      setSourceType('pdf');
      setSourceLabel(file.name);
      if (!title.trim()) setTitle(file.name.replace(/\.pdf$/i, ''));
      setFileHint(
        `"${file.name}" selected. Automatic PDF binary text extraction is not installed on this server yet — copy and paste the relevant text from the PDF below to extract missions.`
      );
      onToast(
        'info',
        'Paste key text from your PDF below, or upload a .txt / .md / .csv / .json file.'
      );
      return;
    }

    const isAllowedText = ALLOWED_TEXT_EXTS.some((ext) => lower.endsWith(ext));
    if (!isAllowedText) {
      onToast('error', 'Supported files: .txt, .md, .csv, .json (or paste text from PDFs).');
      return;
    }

    if (file.size > MAX_TEXT_FILE_BYTES) {
      onToast('error', 'File exceeds 200 KB. Please trim it to the relevant notes or section.');
      return;
    }

    try {
      const text = await file.text();
      if (!text.trim()) {
        onToast('error', 'That file appears to be empty.');
        return;
      }
      setRawText(text.slice(0, 12_000));
      setSourceLabel(file.name);
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, ''));
      }
      if (lower.includes('syllabus')) setSourceType('syllabus');
      else if (lower.includes('timetable') || lower.includes('schedule')) setSourceType('timetable');
      else if (lower.includes('assign')) setSourceType('assignment');
      else if (sourceType === 'pdf') setSourceType('notes');
      setFileHint(`Loaded ${file.name} (${Math.ceil(text.length / 1000)} KB text) in memory.`);
      onToast('success', `Loaded "${file.name}". Ready to extract missions.`);
    } catch {
      onToast('error', 'Could not read that file. Please paste the text directly.');
    }
  };

  const handleVoiceCapture = async (blob: Blob, durationSeconds?: number) => {
    if (isDemoMode) {
      onToast('info', 'Sign in with Google to transcribe voice captures with Sarvam Saaras v4.');
      return;
    }
    if (!sarvamConfigured) {
      onToast('error', 'Add SARVAM_API_KEY on the server to enable voice transcription.');
      return;
    }
    setTranscribing(true);
    try {
      const res = await transcribeAudio(blob, 'codemix', language, durationSeconds);
      if (!res.transcript.trim()) {
        onToast('info', 'No speech detected. Try recording slightly closer to your microphone.');
        return;
      }
      setSourceType('voice');
      setSourceLabel('Voice capture');
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${res.transcript.trim()}` : res.transcript.trim()));
      if (!title.trim()) setTitle('Voice capture note');
      setFileHint('Transcribed with Sarvam Saaras v4. Review and click Save or Understand & Extract.');
      onToast('success', 'Voice note transcribed into your capture box.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setTranscribing(false);
    }
  };

  const runExtraction = async (item: CaptureItem) => {
    if (isDemoMode) {
      onToast(
        'info',
        'Demo preview shows sample captures only. Sign in with Google to extract missions with Sarvam AI.'
      );
      return;
    }
    if (!sarvamConfigured) {
      onToast('error', 'Add SARVAM_API_KEY in server secrets to run AI mission extraction.');
      return;
    }
    setExtractingId(item.id);
    try {
      const result = await extractMissionsFromCapture({
        content: item.rawText,
        sourceType: item.sourceType,
        sourceLabel: item.sourceLabel,
        todayDate: todayDateKey(),
        language,
      });
      onSaveCapture({
        ...item,
        summary: result.summary,
        status: 'extracted',
        candidates: result.candidates.map((c) => ({ ...c, approved: false })),
      });
      onToast(
        'success',
        result.candidates.length > 0
          ? `Extracted ${result.candidates.length} mission candidate${result.candidates.length === 1 ? '' : 's'} for review.`
          : 'No clear action items found. Try adding more detail.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not extract missions.');
    } finally {
      setExtractingId(null);
    }
  };

  const handleSaveNewCapture = async (extractNow: boolean) => {
    if (rawText.trim().length < 10) {
      onToast('error', 'Add at least 10 characters of notes, instructions, or voice transcript.');
      return;
    }
    const item = createCaptureItem({
      title: title.trim() || `${CAPTURE_SOURCE_LABELS[sourceType]} capture`,
      sourceType,
      sourceLabel: sourceLabel.trim() || CAPTURE_SOURCE_LABELS[sourceType],
      rawText,
      isDemo: isDemoMode,
    });
    onSaveCapture(item);
    setTitle('');
    setSourceLabel('');
    setRawText('');
    setFileHint('');
    if (extractNow) {
      await runExtraction(item);
    } else {
      onToast('success', 'Saved to Capture Inbox for later processing.');
    }
  };

  const handleApproveOne = async (
    capture: CaptureItem,
    candidate: ExtractedMissionCandidate,
    stage: MissionStage
  ) => {
    const key = `${capture.id}:${candidate.id}`;
    setApprovingKey(key);
    try {
      await onApproveCandidate(candidate, capture, stage);
      const updatedCandidates = capture.candidates.map((c) =>
        c.id === candidate.id ? { ...c, approved: true } : c
      );
      onSaveCapture({
        ...capture,
        status: updatedCandidates.every((c) => c.approved) ? 'extracted' : capture.status,
        candidates: updatedCandidates,
      });
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not save task.');
    } finally {
      setApprovingKey(null);
    }
  };

  const handleApproveAll = async (capture: CaptureItem) => {
    const pending = capture.candidates.filter((c) => !c.approved);
    if (pending.length === 0) return;
    setApprovingKey(`${capture.id}:ALL`);
    const approvedIds = new Set<string>();
    try {
      for (const candidate of pending) {
        await onApproveCandidate(candidate, capture, 'captured');
        approvedIds.add(candidate.id);
      }
      onSaveCapture({
        ...capture,
        status: 'extracted',
        candidates: capture.candidates.map((c) =>
          approvedIds.has(c.id) ? { ...c, approved: true } : c
        ),
      });
      onToast('success', `Added ${approvedIds.size} mission(s) to your Mission Board.`);
    } catch (err) {
      onSaveCapture({
        ...capture,
        candidates: capture.candidates.map((c) =>
          approvedIds.has(c.id) ? { ...c, approved: true } : c
        ),
      });
      onToast('error', err instanceof Error ? err.message : 'Stopped early while adding missions.');
    } finally {
      setApprovingKey(null);
    }
  };

  const visibleCaptures = captures.filter((c) => {
    if (filterStatus === 'unprocessed') return c.status === 'unprocessed';
    if (filterStatus === 'extracted') return c.status === 'extracted';
    return true;
  });

  const unprocessedCount = captures.filter((c) => c.status === 'unprocessed').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-violet-700 dark:text-violet-400">
            Capture &rarr; Understand &rarr; Prioritize
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white mt-0.5">
            Capture Inbox
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Drop voice notes, lecture notes, syllabuses, assignments, or timetables here. Review extracted
            candidates before approving them onto your synced Mission Board.
          </p>
        </div>
        <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
          {unprocessedCount} unprocessed &middot; {captures.length} total captures
        </div>
      </div>

      {/* Capture Composer */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
            New capture
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,.pdf,text/plain,text/markdown,text/csv,application/json,application/pdf"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import file
            </button>
            <VoiceRecorderButton
              compact
              disabled={transcribing}
              onRecordingComplete={(blob, dur) => void handleVoiceCapture(blob, dur)}
              onError={(msg) => onToast('error', msg)}
            />
          </div>
        </div>

        {/* Source Type Selector */}
        <div className="flex flex-wrap gap-1.5">
          {CAPTURE_SOURCE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSourceType(opt.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                sourceType === opt.id
                  ? 'bg-slate-900 dark:bg-violet-700 text-white'
                  : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            placeholder="Capture title (e.g., DBMS Unit 4 syllabus)"
            className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
          />
          <input
            type="text"
            value={sourceLabel}
            onChange={(e) => setSourceLabel(e.target.value)}
            maxLength={120}
            placeholder="Source label (e.g., Prof. Mehta email, Week 6 lab)"
            className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
          />
        </div>

        <div>
          <textarea
            rows={4}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            maxLength={12_000}
            placeholder={selectedSourceMeta.placeholder}
            className="w-full px-3.5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600 resize-y leading-relaxed"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span>
              {fileHint || 'Supports English, Hindi, Hinglish, and Indian regional scripts.'}
            </span>
            <span className="font-mono tabular-nums">{rawText.length}/12000</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Captures stay stored locally in this browser until you approve extracted missions into your synced tasks.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSaveNewCapture(false)}
              disabled={rawText.trim().length < 10}
              className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
            >
              Save to Inbox
            </button>
            <button
              type="button"
              onClick={() => void handleSaveNewCapture(true)}
              disabled={rawText.trim().length < 10 || Boolean(extractingId)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {extractingId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {extractingId ? 'Extracting...' : 'Understand & Extract'}
            </button>
          </div>
        </div>

        {!sarvamConfigured && !isDemoMode && (
          <p className="text-xs text-amber-800 dark:text-amber-300">
            Note: Add <code className="font-mono">SARVAM_API_KEY</code> on the server to enable AI extraction and voice transcription.
          </p>
        )}
      </section>

      {/* Filter Row */}
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex items-center gap-1">
          {[
            { id: 'all' as const, label: `All (${captures.length})` },
            { id: 'unprocessed' as const, label: `Unprocessed (${unprocessedCount})` },
            { id: 'extracted' as const, label: `Processed (${captures.length - unprocessedCount})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                filterStatus === tab.id
                  ? 'bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-300'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Capture List */}
      {visibleCaptures.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-12 text-center">
          <Inbox className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700 mb-3" />
          <p className="font-display text-base font-semibold text-slate-800 dark:text-slate-200">
            Your Capture Inbox is clear
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Paste a syllabus, lecture summary, or voice transcript above to turn messy information into reviewable missions.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleCaptures.map((capture) => {
            const unapprovedCount = capture.candidates.filter((c) => !c.approved).length;
            const isExtracting = extractingId === capture.id;
            return (
              <article
                key={capture.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden"
              >
                <div className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      {capture.sourceType === 'voice' ? (
                        <Mic className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                      )}
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {CAPTURE_SOURCE_LABELS[capture.sourceType]}
                      </span>
                      <span>&middot;</span>
                      <span className="truncate">{capture.sourceLabel}</span>
                      <span>&middot;</span>
                      <span>
                        {capture.status === 'unprocessed' ? 'Unprocessed' : 'Extracted'}
                      </span>
                      {capture.isDemo && (
                        <>
                          <span>&middot;</span>
                          <span className="text-amber-700 dark:text-amber-400">Sample</span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                      {capture.title}
                    </h3>
                    <p className="text-sm text-slate-600 dark:text-slate-400 line-clamp-3 leading-relaxed">
                      {capture.rawText}
                    </p>
                    {capture.summary && (
                      <p className="text-xs text-violet-800 dark:text-violet-300 pt-1">
                        {capture.summary}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void runExtraction(capture)}
                      disabled={isExtracting}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
                    >
                      {isExtracting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      {capture.candidates.length > 0 ? 'Re-extract' : 'Extract Missions'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCapture(capture.id)}
                      aria-label="Delete capture"
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 hover:border-red-200 dark:hover:border-red-900"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Extracted Candidate Review List */}
                {capture.candidates.length > 0 && (
                  <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Extracted mission candidates ({capture.candidates.length})
                      </p>
                      {unapprovedCount > 1 && (
                        <button
                          type="button"
                          onClick={() => void handleApproveAll(capture)}
                          disabled={approvingKey === `${capture.id}:ALL`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 dark:text-violet-400 hover:underline whitespace-nowrap disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Approve all ({unapprovedCount})
                        </button>
                      )}
                    </div>

                    <ul className="divide-y divide-slate-200/80 dark:divide-slate-800">
                      {capture.candidates.map((cand) => {
                        const isBusy =
                          approvingKey === `${capture.id}:${cand.id}` ||
                          approvingKey === `${capture.id}:ALL`;
                        return (
                          <li
                            key={cand.id}
                            className="py-3 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                {cand.title}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                {cand.priority.charAt(0).toUpperCase() + cand.priority.slice(1)} priority
                                {' · '}
                                {cand.category}
                                {' · '}
                                ~{cand.estimatedMinutes}m
                                {cand.dueDate ? ` · Due ${cand.dueDate}` : ''}
                                {cand.dueTime ? ` ${cand.dueTime}` : ''}
                              </p>
                              {cand.aiReason && (
                                <p className="text-xs text-violet-700 dark:text-violet-300 mt-0.5">
                                  Why: {cand.aiReason}
                                </p>
                              )}
                            </div>

                            {cand.approved ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                                <Check className="w-3.5 h-3.5" />
                                Added to board
                              </span>
                            ) : (
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveOne(capture, cand, 'captured')}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
                                >
                                  Add as Captured
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleApproveOne(capture, cand, 'reviewed')}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-violet-700 hover:bg-slate-800 dark:hover:bg-violet-600 text-white text-xs font-medium whitespace-nowrap disabled:opacity-50"
                                >
                                  <Archive className="w-3 h-3" />
                                  Approve to Reviewed
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
