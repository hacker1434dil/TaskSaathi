import { auth } from './firebase';
import type {
  BulbulSpeakerId,
  CoachResponse,
  DocumentExtractionResult,
  DocumentPageText,
  HealthStatus,
  IntelligenceDocType,
  KnowledgeChunkRecord,
  MissionPlanGenerationResult,
  PlanSlot,
  PrismDecisionEvaluation,
  SemanticSearchHit,
  SupportedLanguageCode,
  TaskItem,
  VoiceInterpretation,
} from '../types';

export class ApiError extends Error {
  code: string;
  status: number;

  constructor(message: string, code = 'API_ERROR', status = 500) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new ApiError('Please sign in with Google to use AI and voice features.', 'UNAUTHORIZED', 401);
  }
  try {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    throw new ApiError(
      'Unable to refresh your Google sign-in token. Please sign out and sign in again.',
      'TOKEN_ERROR',
      401
    );
  }
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    if (!res.ok) {
      throw new ApiError(
        `Server returned an unexpected response (HTTP ${res.status}). Check that the backend server is running.`,
        'NON_JSON_ERROR',
        res.status
      );
    }
    throw new ApiError('Server returned an unexpected non-JSON response.', 'INVALID_RESPONSE', res.status);
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    throw new ApiError('Received malformed JSON from the server.', 'PARSE_ERROR', res.status);
  }

  if (!res.ok) {
    const err = payload as { error?: string; message?: string };
    throw new ApiError(
      err.message || `Request failed (HTTP ${res.status}).`,
      err.error || 'API_ERROR',
      res.status
    );
  }
  return payload as T;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = 40_000
): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return await parseApiResponse<T>(res);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError(
        'The request timed out before the server responded. Please try again.',
        'TIMEOUT',
        504
      );
    }
    throw new ApiError(
      'Network error: could not reach the TaskSaathi backend server.',
      'NETWORK_ERROR',
      0
    );
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchHealth(): Promise<HealthStatus> {
  return fetchJsonWithTimeout<HealthStatus>('/api/health', {}, 10_000);
}

export async function generateDailyPlan(body: {
  naturalLanguageInput: string;
  deadlines: string;
  availableStart: string;
  availableEnd: string;
  breakMinutes: number;
  priorityNotes: string;
  preferredHours: string;
  targetDate: string;
  language: SupportedLanguageCode;
}): Promise<{
  planTitle: string;
  summary: string;
  targetDate: string;
  availableStart: string;
  availableEnd: string;
  tasks: PlanSlot[];
}> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function breakdownTaskWithAI(body: {
  title: string;
  description: string;
  deadline: string;
  estimatedMinutes: number;
  language: SupportedLanguageCode;
}): Promise<{ steps: string[] }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/breakdown', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function askProcrastinationCoach(body: {
  struggle: string;
  feeling: 'overwhelmed' | 'distracted' | 'confused' | 'unmotivated';
  language: SupportedLanguageCode;
}): Promise<CoachResponse> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function interpretVoiceCommand(body: {
  transcript: string;
  todayDate: string;
  tasks: TaskItem[];
  language: SupportedLanguageCode;
}): Promise<VoiceInterpretation> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/interpret-command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({
      transcript: body.transcript,
      todayDate: body.todayDate,
      language: body.language,
      tasks: body.tasks.slice(0, 50).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        dueDate: t.dueDate,
        dueTime: t.dueTime,
      })),
    }),
  });
}

export async function askTaskSaathiAssistant(body: {
  question: string;
  contextSummary: string;
  language: SupportedLanguageCode;
}): Promise<{ reply: string }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/assistant', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function generateWeeklySummary(body: {
  metrics: {
    completedThisWeek: number;
    pendingTotal: number;
    overdueTotal: number;
    focusMinutesThisWeek: number;
    streakDays: number;
    mostProductiveDay: string;
    dailyBreakdown: Array<{ day: string; completed: number; focusMinutes: number }>;
  };
  language: SupportedLanguageCode;
}): Promise<{ summary: string }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/weekly-summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function transcribeAudio(
  audioBlob: Blob,
  mode: 'transcribe' | 'translate' | 'verbatim' | 'translit' | 'codemix' = 'transcribe',
  languageCode: string = 'unknown',
  durationSeconds?: number,
  keyterms?: string[]
): Promise<{
  requestId: string;
  transcript: string;
  languageCode: string | null;
  languageProbability: number | null;
}> {
  const headers = await getAuthHeaders();
  const form = new FormData();
  const ext = audioBlob.type.includes('wav')
    ? 'wav'
    : audioBlob.type.includes('mp4')
      ? 'm4a'
      : audioBlob.type.includes('ogg')
        ? 'ogg'
        : 'webm';
  form.append('file', audioBlob, `recording.${ext}`);
  form.append('mode', mode);
  form.append('language_code', languageCode);
  if (typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0) {
    form.append('duration_seconds', String(durationSeconds));
  }
  if (keyterms && keyterms.length > 0) {
    form.append('keyterms', JSON.stringify(keyterms.slice(0, 50)));
  }

  return fetchJsonWithTimeout('/api/voice/transcribe', {
    method: 'POST',
    headers,
    body: form,
  });
}

export async function dictateAudio(params: {
  audioBlob: Blob;
  languageCode?: string;
  durationSeconds?: number;
  context?: string;
  contextReference?: string;
  vocabulary?: string[];
  style?: string;
  outputRules?: string;
}): Promise<{
  requestId: string;
  model: string;
  rawTranscript: string;
  text: string;
  languageCode: string | null;
  degraded: boolean;
}> {
  const headers = await getAuthHeaders();
  const form = new FormData();
  const ext = params.audioBlob.type.includes('wav')
    ? 'wav'
    : params.audioBlob.type.includes('mp4')
      ? 'm4a'
      : params.audioBlob.type.includes('ogg')
        ? 'ogg'
        : 'webm';
  form.append('file', params.audioBlob, `dictation.${ext}`);
  form.append('language_code', params.languageCode || 'auto');
  if (typeof params.durationSeconds === 'number' && Number.isFinite(params.durationSeconds) && params.durationSeconds > 0) {
    form.append('duration_seconds', String(params.durationSeconds));
  }
  if (params.context?.trim()) {
    form.append('context', params.context.trim().slice(0, 2000));
  }
  if (params.contextReference?.trim()) {
    form.append('context_reference', params.contextReference.trim().slice(0, 2000));
  }
  if (params.vocabulary && params.vocabulary.length > 0) {
    form.append('vocabulary', JSON.stringify(params.vocabulary.slice(0, 200)));
  }
  if (params.style?.trim()) {
    form.append('style', params.style.trim().slice(0, 400));
  }
  if (params.outputRules?.trim()) {
    form.append('output_rules', params.outputRules.trim().slice(0, 400));
  }

  return fetchJsonWithTimeout('/api/voice/dictate', {
    method: 'POST',
    headers,
    body: form,
  });
}

export async function translateTextCached(params: {
  input: string;
  sourceLanguageCode: SupportedLanguageCode | 'auto';
  targetLanguageCode: SupportedLanguageCode;
  model: 'mayura:v1' | 'sarvam-translate:v1';
  mode?: 'formal' | 'modern-colloquial' | 'classic-colloquial' | 'code-mixed';
  numeralsFormat?: 'international' | 'native';
  outputScript?: 'fully-native' | 'roman' | 'spoken-form-in-native';
}): Promise<{
  model: string;
  translatedText: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  cached: boolean;
}> {
  const { getCachedTranslation, setCachedTranslation } = await import('./translationCache');
  const trimmed = params.input.trim();
  const cached = getCachedTranslation({ ...params, input: trimmed });
  if (cached) {
    return {
      model: cached.model,
      translatedText: cached.translatedText,
      sourceLanguageCode: cached.sourceLanguageCode,
      targetLanguageCode: cached.targetLanguageCode,
      cached: true,
    };
  }

  const headers = await getAuthHeaders();
  const res = await fetchJsonWithTimeout<{
    model: string;
    translatedText: string;
    sourceLanguageCode: string;
    targetLanguageCode: string;
    cached: boolean;
  }>('/api/integrations/sarvam/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ...params, input: trimmed }),
  });

  setCachedTranslation(
    { ...params, input: trimmed },
    {
      model: res.model,
      translatedText: res.translatedText,
      sourceLanguageCode: res.sourceLanguageCode,
      targetLanguageCode: res.targetLanguageCode,
    }
  );
  return res;
}

export async function synthesizeSpeech(body: {
  text: string;
  language_code: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
  pace?: number;
}): Promise<{
  requestId: string;
  audioBase64: string;
  mimeType: string;
  languageCode: string;
  speaker: string;
  pace?: number;
}> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/voice/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function extractMissionsFromCapture(body: {
  content: string;
  sourceType:
    | 'voice'
    | 'pdf'
    | 'notes'
    | 'syllabus'
    | 'assignment'
    | 'timetable'
    | 'project'
    | 'text';
  sourceLabel?: string;
  todayDate: string;
  language: SupportedLanguageCode;
}): Promise<{
  summary: string;
  candidates: Array<{
    id: string;
    title: string;
    description: string;
    priority: 'high' | 'medium' | 'low';
    category: 'Study' | 'Work' | 'Personal' | 'Health' | 'Other';
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
    aiReason: string;
    subtasks: string[];
    suggestedStage: 'captured' | 'reviewed';
  }>;
}> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/ai/extract-missions',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    45_000
  );
}

export async function generateMissionBriefing(body: {
  todayDate: string;
  language: SupportedLanguageCode;
  unprocessedCapturesCount: number;
  focusMinutesToday: number;
  planSummary?: string;
  tasks: Array<{
    id: string;
    title: string;
    priority: 'high' | 'medium' | 'low';
    status: 'pending' | 'completed';
    stage?: 'captured' | 'reviewed' | 'planned' | 'in_progress' | 'completed';
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
  }>;
}): Promise<{
  headline: string;
  briefing: string;
  focusTip: string;
  topThree: Array<{ taskId: string; reason: string }>;
}> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout('/api/ai/mission-briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

// ---------- Document-to-Mission Intelligence Client API ----------

export interface DocChunkDraftPayload {
  pageNumber: number;
  chunkIndex: number;
  text: string;
}

export async function uploadIntelligenceDocument(
  file: File,
  languageCode: SupportedLanguageCode,
  operation: 'parse' | 'extract' | 'split' | 'classify' = 'parse'
): Promise<
  | {
      mode: 'text_ready';
      filename: string;
      pages: DocumentPageText[];
      chunks: DocChunkDraftPayload[];
    }
  | {
      mode: 'doc_ai_job';
      jobId: string;
      status: string;
      operation: string;
      filename: string;
    }
> {
  const headers = await getAuthHeaders();
  const form = new FormData();
  form.append('file', file);
  form.append('operation', operation);
  form.append('language_code', languageCode);

  return fetchJsonWithTimeout(
    '/api/doc-intelligence/upload',
    {
      method: 'POST',
      headers,
      body: form,
    },
    60_000
  );
}

export async function pollDocAiJobStatus(jobId: string): Promise<{
  jobId: string;
  status: string;
  raw: Record<string, unknown>;
}> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    `/api/doc-intelligence/jobs/${encodeURIComponent(jobId)}/status`,
    { method: 'GET', headers },
    20_000
  );
}

export async function extractFromCompletedDocJob(
  jobId: string,
  body: {
    filename: string;
    todayDate: string;
    language: SupportedLanguageCode;
    hintDocType?: IntelligenceDocType;
  }
): Promise<{ extraction: DocumentExtractionResult; chunks: DocChunkDraftPayload[] }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    `/api/doc-intelligence/jobs/${encodeURIComponent(jobId)}/extract`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    60_000
  );
}

export async function extractFromDocumentText(body: {
  text: string;
  filename: string;
  todayDate: string;
  language: SupportedLanguageCode;
  hintDocType?: IntelligenceDocType;
}): Promise<{ extraction: DocumentExtractionResult; chunks: DocChunkDraftPayload[] }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/doc-intelligence/extract-text',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    60_000
  );
}

export async function generateChunkEmbeddings(
  items: Array<{ title: string; text: string; pageNumber: number; chunkIndex: number }>
): Promise<{ model: string; vectors: number[][]; count: number }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/doc-intelligence/embeddings',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ items }),
    },
    45_000
  );
}

export async function searchSemanticMemory(body: {
  query: string;
  topK?: number;
  chunks: Array<
    Pick<
      KnowledgeChunkRecord,
      'id' | 'ownerId' | 'sourceId' | 'sourceTitle' | 'sourceKind' | 'pageNumber' | 'text' | 'embedding'
    >
  >;
}): Promise<{ query: string; hits: SemanticSearchHit[] }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/doc-intelligence/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    30_000
  );
}

export async function evaluateWithPrism(body: {
  todayDate: string;
  workdayStart: string;
  workdayEnd: string;
  existingTaskTitles: string[];
  candidates: Array<{
    id: string;
    title: string;
    description: string;
    dueDate: string;
    estimatedMinutes: number;
    category: string;
  }>;
}): Promise<{ evaluations: PrismDecisionEvaluation[] }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/doc-intelligence/prism-evaluate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    60_000
  );
}

export async function generateDocumentMissionPlan(body: {
  targetDate: string;
  availableStart: string;
  availableEnd: string;
  breakMinutes: number;
  language: SupportedLanguageCode;
  approvedTasks: Array<{
    title: string;
    priority: 'high' | 'medium' | 'low';
    dueDate: string;
    estimatedMinutes: number;
    requiredAction: string;
    prismNote?: string;
  }>;
  semanticContext: Array<{ sourceTitle: string; pageNumber: number; text: string }>;
}): Promise<{ plan: MissionPlanGenerationResult }> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout(
    '/api/doc-intelligence/generate-plan',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    },
    55_000
  );
}

// ---------- Sarvam Ecosystem Integration Dashboard API ----------

export type SarvamProductConfigState =
  | 'verified'
  | 'configured_unverified'
  | 'setup_required'
  | 'error';

export interface SarvamProductHealthItem {
  id: string;
  productName: string;
  capability: string;
  configState: SarvamProductConfigState;
  configured: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  configRequirements: string[];
  lastVerifiedAt: string | null;
  lastErrorCategory: string;
  quotaTier: 'standard' | 'media' | 'doc' | 'agent';
  apiEndpoint: string;
  backendModule: string;
  frontendFeature: string;
  supportedLanguages: string;
  verificationTest: string;
  docsUrl: string;
}

export interface SarvamQuotaSnapshotItem {
  tier: 'standard' | 'media' | 'doc' | 'agent';
  usedToday: number;
  limitPerDay: number;
  remaining: number;
}

export interface SarvamIntegrationHealthReport {
  checkedAt: string;
  products: SarvamProductHealthItem[];
  summary: {
    total: number;
    verified: number;
    configuredUnverified: number;
    setupRequired: number;
    errored: number;
  };
  usage: SarvamQuotaSnapshotItem[];
}

export interface SarvamProductVerificationResponse {
  productId: string;
  verified: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  latencyMs: number;
  probeSummary: string;
  product: SarvamProductHealthItem;
}

export async function fetchSarvamIntegrationHealth(): Promise<SarvamIntegrationHealthReport> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout<SarvamIntegrationHealthReport>(
    '/api/integrations/sarvam/health',
    { method: 'GET', headers },
    15_000
  );
}

export async function verifySarvamIntegration(
  productId: string
): Promise<SarvamProductVerificationResponse> {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout<SarvamProductVerificationResponse>(
    `/api/integrations/sarvam/verify/${encodeURIComponent(productId)}`,
    { method: 'POST', headers },
    50_000
  );
}

export async function fetchLanguageVerificationReport() {
  const headers = await getAuthHeaders();
  return fetchJsonWithTimeout<import('./languageVerification').LanguageVerificationReport>(
    '/api/integrations/sarvam/language-report',
    { method: 'GET', headers },
    15_000
  );
}

