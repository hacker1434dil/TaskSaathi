import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  FileSearch,
  FileText,
  Layers,
  Loader2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  evaluateWithPrism,
  extractFromCompletedDocJob,
  extractFromDocumentText,
  generateChunkEmbeddings,
  generateDocumentMissionPlan,
  pollDocAiJobStatus,
  searchSemanticMemory,
  uploadIntelligenceDocument,
  type DocChunkDraftPayload,
} from '../lib/api';
import { todayDateKey } from '../lib/dates';
import { ALLOWED_DOCUMENT_MIMES, MAX_DOCUMENT_UPLOAD_BYTES } from '../lib/documentIntelligence';
import { TranslateControl } from '../components/TranslateControl';
import type {
  DocumentExtractionResult,
  DocumentSourceRecord,
  ExtractedDocumentItem,
  IntelligenceDocType,
  KnowledgeChunkRecord,
  MissionPlanGenerationResult,
  PrismDecisionEvaluation,
  SemanticSearchHit,
  SupportedLanguageCode,
  TaskItem,
  TaskPriority,
  UserPreferences,
} from '../types';

type PipelineStep = 'upload' | 'processing' | 'extracted' | 'priority' | 'plan' | 'approved';

const STEPS: Array<{ id: PipelineStep; label: string }> = [
  { id: 'upload', label: 'Upload' },
  { id: 'processing', label: 'Processing' },
  { id: 'extracted', label: 'Extracted Intelligence' },
  { id: 'priority', label: 'Priority Review' },
  { id: 'plan', label: 'Mission Plan' },
  { id: 'approved', label: 'Approved Tasks' },
];

const DOC_TYPE_OPTIONS: Array<{ id: IntelligenceDocType; label: string }> = [
  { id: 'syllabus', label: 'College syllabus' },
  { id: 'assignment', label: 'Assignment instructions' },
  { id: 'timetable', label: 'Class timetable' },
  { id: 'exam_schedule', label: 'Exam schedule' },
  { id: 'project', label: 'Project document' },
  { id: 'meeting_notes', label: 'Meeting notes' },
  { id: 'study_material', label: 'Study material' },
  { id: 'other', label: 'Other document' },
];

const EXAMPLE_QUERIES = [
  'Find the assignment deadline mentioned in my uploaded syllabus.',
  'Which topics do I still need to revise?',
  'Have I already added a similar task?',
];

export interface DocIntelligenceApprovePayload {
  document: Omit<DocumentSourceRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  chunks: Array<{
    pageNumber: number;
    chunkIndex: number;
    text: string;
    embedding: number[];
    embeddingModel: string;
  }>;
  tasks: Array<{
    item: ExtractedDocumentItem;
    prismNote: string;
  }>;
  plan: MissionPlanGenerationResult | null;
}

interface DocIntelligenceViewProps {
  ownerId: string;
  tasks: TaskItem[];
  documents: DocumentSourceRecord[];
  knowledgeChunks: KnowledgeChunkRecord[];
  preferences: UserPreferences;
  sarvamConfigured: boolean;
  isDemoMode: boolean;
  onApproveAndSave: (payload: DocIntelligenceApprovePayload) => Promise<{
    savedTaskCount: number;
    savedChunkCount: number;
    planSaved: boolean;
  }>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onIndexExistingTasks: () => Promise<number>;
  onNavigateTab: (tab: 'tasks' | 'planner') => void;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function DocIntelligenceView({
  ownerId,
  tasks,
  documents,
  knowledgeChunks,
  preferences,
  sarvamConfigured,
  isDemoMode,
  onApproveAndSave,
  onDeleteDocument,
  onIndexExistingTasks,
  onNavigateTab,
  onToast,
}: DocIntelligenceViewProps) {
  const [surface, setSurface] = useState<'pipeline' | 'memory'>('pipeline');
  const [step, setStep] = useState<PipelineStep>('upload');

  // Upload state
  const [docTypeHint, setDocTypeHint] = useState<IntelligenceDocType>('syllabus');
  const [docOperation, setDocOperation] = useState<'parse' | 'extract' | 'split' | 'classify'>('parse');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [pastedTitle, setPastedTitle] = useState('');

  // Processing state
  const [jobId, setJobId] = useState('');
  const [jobStatus, setJobStatus] = useState('');
  const [processingMessage, setProcessingMessage] = useState('');
  const [processingError, setProcessingError] = useState('');
  const [activeFilename, setActiveFilename] = useState('');
  const [busy, setBusy] = useState(false);

  // Extracted + Priority + Plan state
  const [extraction, setExtraction] = useState<DocumentExtractionResult | null>(null);
  const [chunkDrafts, setChunkDrafts] = useState<DocChunkDraftPayload[]>([]);
  const [items, setItems] = useState<ExtractedDocumentItem[]>([]);
  const [prismMap, setPrismMap] = useState<Record<string, PrismDecisionEvaluation>>({});
  const [missionPlan, setMissionPlan] = useState<MissionPlanGenerationResult | null>(null);
  const [embedChunksOnSave, setEmbedChunksOnSave] = useState(true);
  const [saveResult, setSaveResult] = useState<{
    savedTaskCount: number;
    savedChunkCount: number;
    planSaved: boolean;
  } | null>(null);

  // Semantic memory search state
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [searchHits, setSearchHits] = useState<SemanticSearchHit[]>([]);
  const [indexingTasks, setIndexingTasks] = useState(false);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollCancelledRef = useRef(false);

  useEffect(() => {
    return () => {
      pollCancelledRef.current = true;
    };
  }, []);

  const language: SupportedLanguageCode = preferences.preferredLanguage;
  const approvedItems = useMemo(() => items.filter((item) => item.approved), [items]);
  const reviewFlagCount = useMemo(
    () =>
      items.filter((item) => prismMap[item.id]?.requiresReview).length,
    [items, prismMap]
  );

  const resetPipeline = () => {
    pollCancelledRef.current = true;
    setStep('upload');
    setSelectedFile(null);
    setPastedText('');
    setPastedTitle('');
    setJobId('');
    setJobStatus('');
    setProcessingMessage('');
    setProcessingError('');
    setActiveFilename('');
    setExtraction(null);
    setChunkDrafts([]);
    setItems([]);
    setPrismMap({});
    setMissionPlan(null);
    setSaveResult(null);
  };

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProcessingError('');

    const mime = (file.type || '').toLowerCase();
    const lowerName = file.name.toLowerCase();
    const isExtAllowed = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md'].some((ext) =>
      lowerName.endsWith(ext)
    );

    if (!ALLOWED_DOCUMENT_MIMES.has(mime) && !isExtAllowed) {
      const msg = 'Unsupported file type. Upload a PDF, PNG, JPEG, WebP, TXT, or MD file.';
      setProcessingError(msg);
      onToast('error', msg);
      return;
    }

    if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      const msg = 'File exceeds the 20 MB Document AI upload limit.';
      setProcessingError(msg);
      onToast('error', msg);
      return;
    }

    setSelectedFile(file);
    setActiveFilename(file.name);
  };

  const applyExtraction = (result: DocumentExtractionResult, chunks: DocChunkDraftPayload[]) => {
    setExtraction(result);
    setChunkDrafts(chunks);
    setItems(result.items);
    setPrismMap({});
    setMissionPlan(null);
    setSaveResult(null);
    setStep('extracted');
    setProcessingMessage('');
  };

  const runPollingLoop = async (activeJobId: string, filename: string) => {
    pollCancelledRef.current = false;
    const maxAttempts = 24;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (pollCancelledRef.current) return;
      const st = await pollDocAiJobStatus(activeJobId);
      const statusLower = (st.status || '').toLowerCase();
      setJobStatus(statusLower || 'running');

      if (statusLower === 'completed' || statusLower === 'partially_completed') {
        setProcessingMessage('Document parsed. Extracting structured tasks and page citations with Sarvam 105B...');
        const { extraction: ext, chunks } = await extractFromCompletedDocJob(activeJobId, {
          filename,
          todayDate: todayDateKey(),
          language,
          hintDocType: docTypeHint,
        });
        applyExtraction(ext, chunks);
        onToast('success', `Extracted ${ext.items.length} candidate mission items from ${filename}.`);
        return;
      }

      if (statusLower === 'failed' || statusLower === 'rejected') {
        throw new Error(`Document AI job ${activeJobId} ended with status "${st.status}". Please verify the file and try again.`);
      }

      setProcessingMessage(`Document AI is processing (${st.status || 'pending'}) · check ${attempt}/${maxAttempts}...`);
      await new Promise((resolve) => setTimeout(resolve, 4000));
    }

    throw new Error('Document AI job is still running. You can click "Check status again" in a moment.');
  };

  const handleStartProcessing = async () => {
    setProcessingError('');

    if (isDemoMode) {
      const msg = 'Sign in with Google to run live Document AI, EmbeddingGemma 2, Prism, and Sarvam 105B processing.';
      setProcessingError(msg);
      onToast('info', msg);
      return;
    }

    if (!sarvamConfigured) {
      const msg = 'SARVAM_API_KEY is not configured on the server yet. Add it in Settings → Secrets to run live processing.';
      setProcessingError(msg);
      onToast('error', msg);
      return;
    }

    if (!selectedFile && pastedText.trim().length < 10) {
      setProcessingError('Select a document file (PDF, image, TXT, MD) or paste at least 10 characters of text.');
      return;
    }

    setBusy(true);
    setStep('processing');
    setJobStatus('submitting');
    setProcessingMessage('Submitting document to Sarvam Document AI...');

    try {
      if (selectedFile) {
        setActiveFilename(selectedFile.name);
        const uploadRes = await uploadIntelligenceDocument(selectedFile, language, docOperation);

        if (uploadRes.mode === 'text_ready') {
          setJobId('');
          setJobStatus('text_parsed');
          setProcessingMessage('Extracting structured intelligence and page citations with Sarvam 105B...');
          const textContent = uploadRes.pages.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n');
          const { extraction: ext, chunks } = await extractFromDocumentText({
            text: textContent,
            filename: uploadRes.filename,
            todayDate: todayDateKey(),
            language,
            hintDocType: docTypeHint,
          });
          applyExtraction(ext, chunks);
          onToast('success', `Extracted ${ext.items.length} mission candidates from ${uploadRes.filename}.`);
          return;
        }

        setJobId(uploadRes.jobId);
        setJobStatus(uploadRes.status);
        setProcessingMessage(`Job ${uploadRes.jobId} submitted (${uploadRes.status}). Tracking status...`);
        await runPollingLoop(uploadRes.jobId, uploadRes.filename);
      } else {
        const cleanFilename = `${(pastedTitle.trim() || 'pasted_document').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80)}.txt`;
        setActiveFilename(cleanFilename);
        setJobId('');
        setJobStatus('text_parsed');
        setProcessingMessage('Extracting structured intelligence with Sarvam 105B...');
        const { extraction: ext, chunks } = await extractFromDocumentText({
          text: pastedText.trim(),
          filename: cleanFilename,
          todayDate: todayDateKey(),
          language,
          hintDocType: docTypeHint,
        });
        applyExtraction(ext, chunks);
        onToast('success', `Extracted ${ext.items.length} mission candidates.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Document processing failed.';
      setProcessingError(msg);
      setJobStatus('error');
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleRecheckJob = async () => {
    if (!jobId) return;
    setProcessingError('');
    setBusy(true);
    try {
      await runPollingLoop(jobId, activeFilename || 'document.pdf');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not retrieve job results.';
      setProcessingError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleRunPrismReview = async () => {
    if (approvedItems.length === 0) {
      onToast('error', 'Select at least one extracted item before running Prism priority review.');
      return;
    }
    setBusy(true);
    setProcessingError('');
    try {
      const existingTaskTitles = tasks
        .filter((t) => t.status === 'pending')
        .slice(0, 35)
        .map((t) => t.title);

      const { evaluations } = await evaluateWithPrism({
        todayDate: todayDateKey(),
        workdayStart: preferences.workdayStart,
        workdayEnd: preferences.workdayEnd,
        existingTaskTitles,
        candidates: approvedItems.slice(0, 12).map((item) => ({
          id: item.id,
          title: item.title,
          description: item.requiredAction || item.description,
          dueDate: item.dueDate,
          estimatedMinutes: item.estimatedMinutes,
          category: item.category,
        })),
      });

      const nextMap: Record<string, PrismDecisionEvaluation> = {};
      for (const ev of evaluations) {
        nextMap[ev.candidateId] = ev;
      }
      setPrismMap(nextMap);
      setItems((prev) =>
        prev.map((item) => {
          const ev = nextMap[item.id];
          if (!ev || ev.requiresReview) return item;
          return { ...item, priority: ev.recommendedPriority };
        })
      );
      setStep('priority');
      onToast('success', `Sarvam Prism evaluated ${evaluations.length} candidate tasks.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prism priority evaluation failed.';
      setProcessingError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateMissionPlan = async () => {
    if (approvedItems.length === 0) {
      onToast('error', 'Approve at least one task to build a mission plan.');
      return;
    }
    setBusy(true);
    setProcessingError('');
    try {
      let semanticContext: Array<{ sourceTitle: string; pageNumber: number; text: string }> = [];
      const ownedIndexed = knowledgeChunks.filter(
        (c) => c.ownerId === ownerId && c.embedding.length === 768
      );
      if (ownedIndexed.length > 0 && sarvamConfigured) {
        try {
          const queryText = approvedItems.slice(0, 5).map((i) => i.title).join('; ');
          const searchRes = await searchSemanticMemory({
            query: queryText,
            topK: 4,
            chunks: ownedIndexed.slice(0, 150).map((c) => ({
              id: c.id,
              ownerId: c.ownerId,
              sourceId: c.sourceId,
              sourceTitle: c.sourceTitle,
              sourceKind: c.sourceKind,
              pageNumber: c.pageNumber,
              text: c.text,
              embedding: c.embedding,
            })),
          });
          semanticContext = searchRes.hits.map((h) => ({
            sourceTitle: h.sourceTitle,
            pageNumber: h.pageNumber,
            text: h.text,
          }));
        } catch {
          // Semantic context is helpful enrichment; continue generating plan if lookup fails
        }
      }

      const { plan } = await generateDocumentMissionPlan({
        targetDate: todayDateKey(),
        availableStart: preferences.workdayStart,
        availableEnd: preferences.workdayEnd,
        breakMinutes: preferences.preferredBreakMinutes,
        language,
        approvedTasks: approvedItems.map((item) => ({
          title: item.title,
          priority: item.priority,
          dueDate: item.dueDate,
          estimatedMinutes: item.estimatedMinutes,
          requiredAction: item.requiredAction || item.description,
          prismNote: prismMap[item.id]?.explanation,
        })),
        semanticContext,
      });

      setMissionPlan(plan);
      setStep('plan');
      onToast('success', 'Generated mission plan strictly within your available working hours.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mission plan generation failed.';
      setProcessingError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleFinalApprove = async () => {
    if (!extraction || approvedItems.length === 0) {
      onToast('error', 'Approve at least one extracted task before saving.');
      return;
    }
    setBusy(true);
    setProcessingError('');
    try {
      let chunksWithVectors: DocIntelligenceApprovePayload['chunks'] = [];
      if (chunkDrafts.length > 0) {
        if (embedChunksOnSave && sarvamConfigured && !isDemoMode) {
          const batch = chunkDrafts.slice(0, 30);
          const embedded = await generateChunkEmbeddings(
            batch.map((c) => ({
              title: extraction.subject || activeFilename || 'Document',
              text: c.text,
              pageNumber: c.pageNumber,
              chunkIndex: c.chunkIndex,
            }))
          );
          chunksWithVectors = batch.map((c, idx) => ({
            pageNumber: c.pageNumber,
            chunkIndex: c.chunkIndex,
            text: c.text,
            embedding: embedded.vectors[idx] ?? [],
            embeddingModel: embedded.model,
          }));
        } else {
          chunksWithVectors = chunkDrafts.slice(0, 30).map((c) => ({
            pageNumber: c.pageNumber,
            chunkIndex: c.chunkIndex,
            text: c.text,
            embedding: [],
            embeddingModel: '',
          }));
        }
      }

      const result = await onApproveAndSave({
        document: {
          title: (extraction.subject || activeFilename || 'Uploaded document').slice(0, 160),
          filename: (activeFilename || 'document.txt').slice(0, 160),
          docType: extraction.docType,
          subject: extraction.subject.slice(0, 160),
          jobId: jobId.slice(0, 128),
          status: chunksWithVectors.some((c) => c.embedding.length === 768) ? 'indexed' : 'approved',
          pageCount: Math.max(1, extraction.pageCount),
          chunkCount: chunksWithVectors.length,
          summary: extraction.summary.slice(0, 1500),
          topics: extraction.topics.slice(0, 25),
        },
        chunks: chunksWithVectors,
        tasks: approvedItems.map((item) => ({
          item,
          prismNote: prismMap[item.id]?.explanation || '',
        })),
        plan: missionPlan,
      });

      setSaveResult(result);
      setStep('approved');
      onToast(
        'success',
        `Saved ${result.savedTaskCount} task(s)${result.savedChunkCount > 0 ? `, ${result.savedChunkCount} memory chunk(s)` : ''}${result.planSaved ? ', and your daily plan' : ''}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save approved items to Firestore.';
      setProcessingError(msg);
      onToast('error', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleSemanticSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? searchQuery).trim();
    if (!q) return;
    setSearchQuery(q);
    setSearchError('');

    if (isDemoMode) {
      setSearchError('Sign in with Google to run live EmbeddingGemma 2 semantic search.');
      return;
    }
    if (!sarvamConfigured) {
      setSearchError('SARVAM_API_KEY is required on the server for EmbeddingGemma 2 semantic search.');
      return;
    }
    const ownedEmbedded = knowledgeChunks.filter(
      (c) => c.ownerId === ownerId && c.embedding.length === 768
    );
    if (ownedEmbedded.length === 0) {
      setSearchError('No embedded documents or tasks yet. Approve a document or click "Index Existing Tasks" first.');
      return;
    }

    setSearching(true);
    try {
      const res = await searchSemanticMemory({
        query: q,
        topK: 8,
        chunks: ownedEmbedded.slice(0, 250).map((c) => ({
          id: c.id,
          ownerId: c.ownerId,
          sourceId: c.sourceId,
          sourceTitle: c.sourceTitle,
          sourceKind: c.sourceKind,
          pageNumber: c.pageNumber,
          text: c.text,
          embedding: c.embedding,
        })),
      });
      setSearchHits(res.hits);
      if (res.hits.length === 0) {
        onToast('info', 'No strongly matching passages found in your semantic memory.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Semantic search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleIndexTasksClick = async () => {
    if (isDemoMode || !sarvamConfigured) {
      onToast('info', 'Sign in and configure SARVAM_API_KEY to embed tasks with EmbeddingGemma 2.');
      return;
    }
    setIndexingTasks(true);
    try {
      const count = await onIndexExistingTasks();
      onToast('success', count > 0 ? `Indexed ${count} task(s) into your semantic memory.` : 'All tasks are already indexed.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not index tasks.');
    } finally {
      setIndexingTasks(false);
    }
  };

  const handleDeleteDocClick = async (docId: string) => {
    setDeletingDocId(docId);
    try {
      await onDeleteDocument(docId);
      onToast('success', 'Removed document and its memory chunks.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not delete document.');
    } finally {
      setDeletingDocId(null);
    }
  };

  const indexedChunkCount = useMemo(
    () => knowledgeChunks.filter((c) => c.ownerId === ownerId && c.embedding.length === 768).length,
    [knowledgeChunks, ownerId]
  );

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header & Surface Switch */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Document-to-Mission Intelligence
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Document AI · EmbeddingGemma 2 · Sarvam Prism · Sarvam 105B
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSurface('pipeline')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              surface === 'pipeline'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Import Pipeline
          </button>
          <button
            type="button"
            onClick={() => setSurface('memory')}
            className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              surface === 'memory'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Semantic Memory ({documents.length})
          </button>
        </div>
      </div>

      {/* Live Setup Notice */}
      {!sarvamConfigured && !isDemoMode && (
        <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-900 dark:text-amber-200">
            <p className="font-medium">SARVAM_API_KEY not configured on server</p>
            <p className="text-xs mt-1 text-amber-800 dark:text-amber-300">
              Document AI parsing, EmbeddingGemma 2 indexing, Prism priority scoring, and Sarvam 105B planning require your server-side API key. Add it in Settings → Secrets. TaskSaathi will never fabricate AI results.
            </p>
          </div>
        </div>
      )}

      {surface === 'pipeline' && (
        <>
          {/* 6-Step Progress Bar */}
          <nav aria-label="Document-to-Mission workflow" className="overflow-x-auto pb-1">
            <ol className="flex items-center gap-2 min-w-max">
              {STEPS.map((s, idx) => {
                const activeIdx = STEPS.findIndex((x) => x.id === step);
                const isCurrent = s.id === step;
                const isDone = idx < activeIdx;
                const canJump =
                  s.id === 'upload' ||
                  (s.id === 'extracted' && Boolean(extraction)) ||
                  (s.id === 'priority' && Object.keys(prismMap).length > 0) ||
                  (s.id === 'plan' && Boolean(missionPlan)) ||
                  (s.id === 'approved' && Boolean(saveResult));

                return (
                  <li key={s.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={!canJump}
                      onClick={() => canJump && setStep(s.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                        isCurrent
                          ? 'bg-violet-700 text-white'
                          : isDone
                            ? 'text-slate-900 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800'
                            : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <span className="tabular-nums">{idx + 1}.</span>
                      <span>{s.label}</span>
                    </button>
                    {idx < STEPS.length - 1 && (
                      <span className="text-slate-300 dark:text-slate-700 text-xs" aria-hidden="true">→</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>

          {processingError && (
            <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/80 dark:bg-rose-950/30 flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="text-sm text-rose-900 dark:text-rose-200 flex-1">
                <p className="font-medium">Processing issue</p>
                <p className="text-xs mt-1">{processingError}</p>
              </div>
              <button
                type="button"
                onClick={() => setProcessingError('')}
                className="text-xs font-medium text-rose-700 dark:text-rose-300 hover:underline whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* STEP 1: UPLOAD */}
          {step === 'upload' && (
            <div className="grid lg:grid-cols-5 gap-6">
              <section className="lg:col-span-3 p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Upload academic or project document
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    PDFs and scanned images are processed asynchronously via Sarvam Document AI. Plain text and markdown preserve page markers immediately.
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Document type</span>
                    <select
                      value={docTypeHint}
                      onChange={(e) => setDocTypeHint(e.target.value as IntelligenceDocType)}
                      className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {DOC_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>{opt.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Document AI mode</span>
                    <select
                      value={docOperation}
                      onChange={(e) => setDocOperation(e.target.value as 'parse' | 'extract' | 'split' | 'classify')}
                      className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="parse">Parse (layout + page text)</option>
                      <option value="extract">Extract (structured fields)</option>
                      <option value="split">Split bundled documents</option>
                      <option value="classify">Classify document category</option>
                    </select>
                  </label>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,application/pdf,image/png,image/jpeg,image/webp,text/plain,text/markdown"
                  className="hidden"
                  onChange={handleFilePicked}
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 hover:border-violet-500 dark:hover:border-violet-500 transition-colors flex flex-col items-center justify-center gap-2 text-center bg-slate-50/60 dark:bg-slate-950/40"
                >
                  <Upload className="w-6 h-6 text-violet-700 dark:text-violet-400" />
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {selectedFile ? selectedFile.name : 'Choose PDF, image, TXT, or Markdown file'}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {selectedFile
                      ? `${Math.max(1, Math.round(selectedFile.size / 1024))} KB · Click to replace`
                      : 'Up to 20 MB · Processed in memory, never stored as raw binary'}
                  </span>
                </button>

                <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Or paste text directly (use [Page 1], [Page 2] markers if desired)
                    </span>
                    {selectedFile && (
                      <button
                        type="button"
                        onClick={() => setSelectedFile(null)}
                        className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        Clear file
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={pastedTitle}
                    onChange={(e) => setPastedTitle(e.target.value)}
                    placeholder="Optional document title (e.g., CS301 Java Syllabus)"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                  <textarea
                    rows={5}
                    value={pastedText}
                    onChange={(e) => {
                      setPastedText(e.target.value);
                      if (e.target.value.trim()) setSelectedFile(null);
                    }}
                    placeholder={'[Page 1]\nJava Programming Syllabus - Assignment 2 due 2026-12-30...\n[Page 2]\nFinal Exam Schedule: ...'}
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 resize-y"
                  />
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleStartProcessing}
                    className="px-5 py-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    <span>Analyze Document</span>
                  </button>
                </div>
              </section>

              <aside className="lg:col-span-2 p-6 rounded-2xl bg-slate-50/70 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-4">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  How this pipeline protects accuracy
                </h3>
                <ul className="space-y-3 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  <li><strong className="text-slate-900 dark:text-slate-100">Page citations preserved:</strong> Every extracted assignment, exam, or event keeps its exact page reference and verbatim excerpt.</li>
                  <li><strong className="text-slate-900 dark:text-slate-100">No invented deadlines:</strong> Dates not grounded in your source text are cleared automatically so you only see real deadlines.</li>
                  <li><strong className="text-slate-900 dark:text-slate-100">Calibrated Prism review:</strong> Low-confidence decisions, possible duplicates, and missing details are flagged for manual review before planning.</li>
                  <li><strong className="text-slate-900 dark:text-slate-100">Approval gate:</strong> Nothing writes to Firestore until you explicitly approve tasks, chunks, and your schedule.</li>
                </ul>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {documents.length} approved document(s) · {indexedChunkCount} indexed memory chunk(s)
                </div>
              </aside>
            </div>
          )}

          {/* STEP 2: PROCESSING */}
          {step === 'processing' && (
            <section className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-2xl mx-auto text-center space-y-4">
              {busy ? (
                <Loader2 className="w-8 h-8 animate-spin text-violet-700 dark:text-violet-400 mx-auto" />
              ) : (
                <AlertCircle className="w-8 h-8 text-amber-600 dark:text-amber-400 mx-auto" />
              )}
              <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                {busy ? 'Processing your document' : 'Processing paused'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {processingMessage || 'Waiting for Document AI job status.'}
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {activeFilename || 'Document'}
                {jobId ? ` · Job ${jobId}` : ''}
                {jobStatus ? ` · Status: ${jobStatus}` : ''}
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                {!busy && jobId && (
                  <button
                    type="button"
                    onClick={handleRecheckJob}
                    className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium"
                  >
                    Check status again
                  </button>
                )}
                <button
                  type="button"
                  onClick={resetPipeline}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Start over
                </button>
              </div>
            </section>
          )}

          {/* STEP 3: EXTRACTED INTELLIGENCE */}
          {step === 'extracted' && extraction && (
            <div className="space-y-6">
              <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                      {extraction.subject || activeFilename}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {extraction.docType.replace('_', ' ')} · {extraction.pageCount} page(s) · {items.length} candidate item(s) · {chunkDrafts.length} chunk(s)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={resetPipeline}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 self-start"
                  >
                    Upload another file
                  </button>
                </div>

                {extraction.summary && (
                  <div className="space-y-1.5 max-w-4xl">
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {extraction.summary}
                    </p>
                    <TranslateControl
                      text={extraction.summary}
                      isDemoMode={isDemoMode}
                      onToast={onToast}
                    />
                  </div>
                )}

                {extraction.topics.length > 0 && (
                  <div className="text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-medium text-slate-800 dark:text-slate-200">Topics: </span>
                    {extraction.topics.join(' · ')}
                  </div>
                )}

                {(extraction.examDates.length > 0 || extraction.importantEvents.length > 0) && (
                  <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                    {extraction.examDates.length > 0 && (
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                          Exam dates
                        </h3>
                        <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                          {extraction.examDates.map((ex, i) => (
                            <li key={`${ex.label}-${i}`} className="tabular-nums">
                              {ex.label} · {ex.date || 'Date not stated'} · p. {ex.pageReferences.join(', ')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {extraction.importantEvents.length > 0 && (
                      <div>
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                          Important events
                        </h3>
                        <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                          {extraction.importantEvents.map((ev, i) => (
                            <li key={`${ev.label}-${i}`} className="tabular-nums">
                              {ev.label} · {ev.date || 'Date not stated'} · p. {ev.pageReferences.join(', ')}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </section>

              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4">
                  <div>
                    <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                      Review extracted candidates
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {approvedItems.length} of {items.length} selected for Prism review and approval
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || approvedItems.length === 0}
                    onClick={handleRunPrismReview}
                    className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <SlidersHorizontal className="w-4 h-4" />}
                    <span>Run Prism Priority Review</span>
                  </button>
                </div>

                {items.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                    No actionable tasks were found in this document. You can still save its summary and chunks to Semantic Memory below.
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {items.map((item) => (
                      <li key={item.id} className="px-6 py-4 flex items-start gap-4">
                        <input
                          type="checkbox"
                          checked={item.approved}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((x) => (x.id === item.id ? { ...x, approved: e.target.checked } : x))
                            )
                          }
                          aria-label={`Select ${item.title}`}
                          className="mt-1 w-4 h-4 accent-violet-700 rounded shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {item.title}
                            </p>
                            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {item.itemKind} · p. {item.pageReferences.join(', ')} · {item.estimatedMinutes} min
                            </span>
                          </div>
                          {(item.requiredAction || item.description) && (
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                              {item.requiredAction || item.description}
                            </p>
                          )}
                          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            Due: {item.dueDate ? `${item.dueDate}${item.dueTime ? ` ${item.dueTime}` : ''}` : 'Not stated in document'} · Category: {item.category}
                          </div>
                          {item.sourceExcerpt && (
                            <p className="text-xs italic text-slate-500 dark:text-slate-400 pt-0.5">
                              &ldquo;{item.sourceExcerpt}&rdquo;
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  disabled={busy || approvedItems.length === 0}
                  onClick={handleGenerateMissionPlan}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Skip Prism &amp; Draft Plan
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: PRIORITY REVIEW (SARVAM PRISM) */}
          {step === 'priority' && (
            <div className="space-y-6">
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                      Sarvam Prism Priority Review
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Calibrated probabilities from sarvam-prism · {reviewFlagCount} item(s) need your review · Prism never deletes or reschedules tasks
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || approvedItems.length === 0}
                    onClick={handleGenerateMissionPlan}
                    className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarClock className="w-4 h-4" />}
                    <span>Generate Mission Plan</span>
                  </button>
                </div>

                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((item) => {
                    const ev = prismMap[item.id];
                    return (
                      <li key={item.id} className="px-6 py-5 space-y-2.5">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={item.approved}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((x) => (x.id === item.id ? { ...x, approved: e.target.checked } : x))
                                )
                              }
                              aria-label={`Approve ${item.title}`}
                              className="mt-1 w-4 h-4 accent-violet-700 rounded shrink-0"
                            />
                            <div>
                              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                {item.title}
                              </p>
                              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                                p. {item.pageReferences.join(', ')} · Due: {item.dueDate || 'Not stated'} · {item.estimatedMinutes} min
                              </p>
                            </div>
                          </div>

                          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 self-start md:self-auto">
                            <span>Priority</span>
                            <select
                              value={item.priority}
                              onChange={(e) =>
                                setItems((prev) =>
                                  prev.map((x) =>
                                    x.id === item.id ? { ...x, priority: e.target.value as TaskPriority } : x
                                  )
                                )
                              }
                              className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                            >
                              <option value="high">High</option>
                              <option value="medium">Medium</option>
                              <option value="low">Low</option>
                            </select>
                          </label>
                        </div>

                        {ev && (
                          <div className="pl-7 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                              <span>Urgency: {ev.urgencyScore !== null ? `${ev.urgencyScore.toFixed(1)}/5` : 'n/a'}</span>
                              <span>·</span>
                              <span>Deadline risk: {ev.deadlineRiskProbability !== null ? `${Math.round(ev.deadlineRiskProbability * 100)}%` : 'n/a'}</span>
                              <span>·</span>
                              <span>Importance: {ev.importanceChoice ?? 'n/a'}</span>
                              <span>·</span>
                              <span>Fit: {ev.scheduleSuitability ? ev.scheduleSuitability.replace('_', ' ') : 'n/a'}</span>
                              <span>·</span>
                              <span>Duplicate: {ev.duplicateProbability !== null ? `${Math.round(ev.duplicateProbability * 100)}%` : 'n/a'}</span>
                              <span>·</span>
                              <span>Confidence: {Math.round(ev.confidence * 100)}%</span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400">
                              {ev.requiresReview && (
                                <span className="font-semibold text-amber-700 dark:text-amber-400 mr-2">
                                  Needs your review:
                                </span>
                              )}
                              {ev.explanation}
                            </p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>
          )}

          {/* STEP 5: MISSION PLAN (SARVAM 105B) */}
          {step === 'plan' && missionPlan && (
            <div className="space-y-6">
              <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                      {missionPlan.planTitle}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      {missionPlan.targetDate} · {missionPlan.availableStart}–{missionPlan.availableEnd} · Scheduled {missionPlan.totalScheduledMinutes} / {missionPlan.maxAvailableMinutes} available min
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStep('priority')}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                  >
                    Back to review
                  </button>
                </div>

                {missionPlan.summary && (
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed max-w-4xl">
                    {missionPlan.summary}
                  </p>
                )}

                {missionPlan.dailySlots.length > 0 && (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-left text-xs text-slate-500 dark:text-slate-400">
                          <th className="py-2 pr-4 font-medium">Window</th>
                          <th className="py-2 pr-4 font-medium">Mission block</th>
                          <th className="py-2 pr-4 font-medium">Type</th>
                          <th className="py-2 text-right font-medium">Minutes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {missionPlan.dailySlots.map((slot) => (
                          <tr key={slot.id}>
                            <td className="py-3 pr-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                              {slot.scheduledStart}–{slot.scheduledEnd}
                            </td>
                            <td className="py-3 pr-4">
                              <p className="font-medium text-slate-900 dark:text-slate-100">{slot.title}</p>
                              {slot.steps.length > 0 && (
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                  {slot.steps.join(' · ')}
                                </p>
                              )}
                            </td>
                            <td className="py-3 pr-4 text-xs text-slate-600 dark:text-slate-400 capitalize whitespace-nowrap">
                              {slot.type}
                            </td>
                            <td className="py-3 text-right font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                              {slot.estimatedMinutes}m
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {missionPlan.weeklyPlan.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Weekly study plan
                    </h3>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {missionPlan.weeklyPlan.map((day, idx) => (
                        <div key={`${day.dayLabel}-${idx}`} className="p-4 rounded-xl bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5">
                          <div className="flex items-baseline justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{day.dayLabel}</span>
                            <span className="text-slate-500 dark:text-slate-400 tabular-nums">{day.estimatedMinutes}m</span>
                          </div>
                          <p className="text-xs font-medium text-violet-700 dark:text-violet-400">{day.focusTheme}</p>
                          <p className="text-xs text-slate-600 dark:text-slate-400">{day.tasks.join(' · ')}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {missionPlan.priorityExplanations.length > 0 && (
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Priority explanations
                    </h3>
                    <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                      {missionPlan.priorityExplanations.map((p, i) => (
                        <li key={`${p.title}-${i}`}>
                          <span className="font-medium text-slate-900 dark:text-slate-100">{p.title}:</span> {p.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              <section className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={embedChunksOnSave}
                    onChange={(e) => setEmbedChunksOnSave(e.target.checked)}
                    className="w-4 h-4 accent-violet-700 rounded"
                  />
                  <span>Index approved chunks with EmbeddingGemma 2 for Semantic Memory search</span>
                </label>
                <button
                  type="button"
                  disabled={busy || approvedItems.length === 0}
                  onClick={handleFinalApprove}
                  className="px-5 py-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap shrink-0"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>Approve &amp; Save ({approvedItems.length} Tasks)</span>
                </button>
              </section>
            </div>
          )}

          {/* STEP 6: APPROVED TASKS */}
          {step === 'approved' && saveResult && (
            <section className="p-8 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-2xl mx-auto text-center space-y-4">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
                Approved intelligence saved
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 tabular-nums">
                {saveResult.savedTaskCount} task(s) created · {saveResult.savedChunkCount} semantic chunk(s) indexed
                {saveResult.planSaved ? ' · Daily plan saved' : ''}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigateTab('tasks')}
                  className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium"
                >
                  Open Mission Board
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('planner')}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  View Plan Studio
                </button>
                <button
                  type="button"
                  onClick={() => setSurface('memory')}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Search Semantic Memory
                </button>
                <button
                  type="button"
                  onClick={resetPipeline}
                  className="px-4 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                >
                  Import another
                </button>
              </div>
            </section>
          )}
        </>
      )}

      {/* SEMANTIC MEMORY & SAVED DOCUMENTS */}
      {surface === 'memory' && (
        <div className="space-y-6">
          <section className="p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  Ask your semantic memory
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  EmbeddingGemma 2 (768-dim cosine similarity) · Owner-isolated to your account · {indexedChunkCount} indexed chunk(s)
                </p>
              </div>
              <button
                type="button"
                disabled={indexingTasks}
                onClick={handleIndexTasksClick}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {indexingTasks ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                <span>Index Existing Tasks</span>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleSemanticSearch();
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ask about deadlines, syllabus topics, notes, or duplicate tasks..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={searching || searchQuery.trim().length < 2}
                className="px-5 py-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileSearch className="w-4 h-4" />}
                <span>Search</span>
              </button>
            </form>

            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Try:</span>
              {EXAMPLE_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSemanticSearch(q)}
                  className="hover:text-violet-700 dark:hover:text-violet-400 underline-offset-2 hover:underline text-left"
                >
                  {q}
                </button>
              ))}
            </div>

            {searchError && (
              <p className="text-xs text-rose-700 dark:text-rose-400">{searchError}</p>
            )}

            {searchHits.length > 0 && (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 pt-2 border-t border-slate-100 dark:border-slate-800">
                {searchHits.map((hit) => (
                  <li key={hit.id} className="py-3.5 space-y-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {hit.sourceTitle}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        {hit.sourceKind} · p. {hit.pageNumber} · similarity {(hit.score * 100).toFixed(1)}%
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                      {hit.text}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Approved documents
              </h3>
            </div>
            {documents.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <BookOpen className="w-7 h-7 text-slate-400 mx-auto" />
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  No approved documents saved yet. Import a syllabus, assignment, or study guide to build your private semantic memory.
                </p>
                <button
                  type="button"
                  onClick={() => setSurface('pipeline')}
                  className="px-4 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-medium"
                >
                  Open Import Pipeline
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {documents.map((d) => (
                  <li key={d.id} className="px-6 py-4 flex items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-violet-700 dark:text-violet-400 shrink-0" />
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {d.title}
                        </p>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {d.filename} · {d.docType.replace('_', ' ')} · {d.pageCount} page(s) · {d.chunkCount} chunk(s) · {d.status}
                      </p>
                      {d.summary && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                          {d.summary}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={deletingDocId === d.id}
                      onClick={() => void handleDeleteDocClick(d.id)}
                      aria-label={`Delete ${d.title}`}
                      className="p-2 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                    >
                      {deletingDocId === d.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
