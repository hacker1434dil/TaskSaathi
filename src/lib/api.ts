import { auth } from './firebase';
import type {
  BulbulSpeakerId,
  CoachResponse,
  HealthStatus,
  PlanSlot,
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

async function getAuthHeaders(): Promise<Record<string, string>> {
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
  durationSeconds?: number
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

  return fetchJsonWithTimeout('/api/voice/transcribe', {
    method: 'POST',
    headers,
    body: form,
  });
}

export async function synthesizeSpeech(body: {
  text: string;
  language_code: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
}): Promise<{
  requestId: string;
  audioBase64: string;
  mimeType: string;
  languageCode: string;
  speaker: string;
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

