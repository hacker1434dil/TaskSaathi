import { ApiError, getAuthHeaders } from './api';
import { getLast7DayKeys, isTaskOverdue } from './dates';
import type {
  BulbulSpeakerId,
  DubbingExportArtifact,
  FocusSessionItem,
  ProgressStoryStats,
  StudyCapsuleSourceKind,
  SupportedLanguageCode,
  TaskItem,
} from '../types';
import type { DubbingExportOption } from './mediaValidation';

async function parseStudioResponse<T>(res: Response): Promise<T> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.toLowerCase().includes('application/json')) {
    if (!res.ok) {
      throw new ApiError(
        `Studio request failed (HTTP ${res.status}). Check that the backend server is running.`,
        'NON_JSON_ERROR',
        res.status
      );
    }
    throw new ApiError('Unexpected non-JSON response from Studio endpoint.', 'NON_JSON_ERROR', 502);
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.message === 'string' ? data.message : 'Studio request failed.',
      typeof data.error === 'string' ? data.error : 'API_ERROR',
      res.status
    );
  }
  return data as T;
}

export function computeClientWeeklyStats(params: {
  tasks: TaskItem[];
  focusSessions: FocusSessionItem[];
  documentsCount: number;
}): ProgressStoryStats {
  const days = getLast7DayKeys();
  const dayKeySet = new Set(days.map((d) => d.key));
  const periodLabel =
    days.length >= 2 ? `${days[0].shortLabel} – ${days[days.length - 1].shortLabel}` : 'Last 7 days';

  const completedThisWeekTasks = params.tasks.filter(
    (t) => t.status === 'completed' && t.completedDateKey && dayKeySet.has(t.completedDateKey)
  );
  const completedAllTasks = params.tasks.filter((t) => t.status === 'completed');
  const pendingTasks = params.tasks.filter((t) => t.status === 'pending');
  const overdueCount = params.tasks.filter((t) => isTaskOverdue(t)).length;

  const weeklyFocus = params.focusSessions.filter(
    (s) => s.mode === 'focus' && s.dateKey && dayKeySet.has(s.dateKey)
  );
  const focusMinutesThisWeek = weeklyFocus.reduce(
    (sum, s) => sum + Math.max(0, Math.round(s.completedMinutes || 0)),
    0
  );

  const subjectsStudied = Array.from(
    new Set(
      (completedThisWeekTasks.length > 0 ? completedThisWeekTasks : completedAllTasks)
        .map((t) => t.category)
        .filter(Boolean)
    )
  );

  const completedTitlesSample = completedThisWeekTasks.slice(0, 6).map((t) => t.title.trim()).filter(Boolean);
  const upcomingTitlesSample = pendingTasks.slice(0, 5).map((t) => t.title.trim()).filter(Boolean);
  const hasRealActivity =
    completedThisWeekTasks.length > 0 ||
    completedAllTasks.length > 0 ||
    focusMinutesThisWeek > 0 ||
    pendingTasks.length > 0 ||
    params.documentsCount > 0;

  return {
    periodLabel,
    missionsCompletedThisWeek: completedThisWeekTasks.length,
    missionsCompletedTotal: completedAllTasks.length,
    pendingMissionsCount: pendingTasks.length,
    overdueCount,
    focusMinutesThisWeek,
    focusSessionsThisWeek: weeklyFocus.length,
    subjectsStudied,
    completedTitlesSample,
    upcomingTitlesSample,
    documentsIndexedCount: params.documentsCount,
    hasRealActivity,
  };
}

export async function generateStudioScript(params: {
  sourceKind: StudyCapsuleSourceKind;
  sourceTitle: string;
  sourceContext: string;
  language: SupportedLanguageCode;
  tone?: 'concise' | 'storytelling' | 'exam_revision';
  tasks?: TaskItem[];
  focusSessions?: FocusSessionItem[];
  documentsCount?: number;
}): Promise<{
  title: string;
  scriptText: string;
  durationEstimateSec: number;
  model: string;
  weeklyStats: ProgressStoryStats | null;
}> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/studio/capsules/script', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      sourceKind: params.sourceKind,
      sourceTitle: params.sourceTitle,
      sourceContext: params.sourceContext,
      language: params.language,
      tone: params.tone,
      tasks: params.tasks?.slice(0, 250).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        category: t.category,
        dueDate: t.dueDate,
        dueTime: t.dueTime,
        completedDateKey: t.completedDateKey,
      })),
      focusSessions: params.focusSessions?.slice(0, 300).map((s) => ({
        mode: s.mode,
        completedMinutes: s.completedMinutes,
        dateKey: s.dateKey,
      })),
      documentsCount: params.documentsCount,
    }),
  });
  return parseStudioResponse(res);
}

export async function synthesizeStudioAudio(params: {
  scriptText: string;
  language: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
  pace?: number;
}): Promise<{
  audioBase64: string;
  mimeType: 'audio/wav';
  chunkCount: number;
  durationEstimateSec: number;
  model: 'bulbul:v4-flash';
}> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/studio/capsules/audio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(params),
  });
  return parseStudioResponse(res);
}

export async function createStudioDubbingJob(params: {
  name: string;
  sourceLanguage: string;
  targetLanguages: string[];
  mediaType: 'video' | 'audio';
  exportOptions: DubbingExportOption[];
  rightsAttested: true;
}): Promise<{
  jobId: string;
  uploadUrlValidated: boolean;
  uploadUrl: string | null;
  status: string;
  voiceCloning: false;
}> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/studio/dubbing/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      ...params,
      voiceCloning: false,
    }),
  });
  return parseStudioResponse(res);
}

export async function uploadStudioDubbingMedia(params: {
  jobId: string;
  file: File;
  rightsAttested: true;
}): Promise<{
  jobId: string;
  uploaded: true;
  status: 'uploaded';
  format: string;
  mediaType: 'video' | 'audio';
  safeFilename: string;
}> {
  const authHeaders = await getAuthHeaders();
  const form = new FormData();
  form.append('file', params.file, params.file.name);
  form.append('rightsAttested', 'true');
  const res = await fetch(`/api/studio/dubbing/jobs/${encodeURIComponent(params.jobId)}/upload`, {
    method: 'POST',
    headers: { ...authHeaders },
    body: form,
  });
  return parseStudioResponse(res);
}

export async function startStudioDubbingJob(jobId: string): Promise<Record<string, unknown>> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`/api/studio/dubbing/jobs/${encodeURIComponent(jobId)}/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: '{}',
  });
  return parseStudioResponse(res);
}

export async function getStudioDubbingStatus(jobId: string): Promise<{
  jobId: string;
  status: string;
  progress: number;
  currentStep: string;
  errorMessage: string | null;
}> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`/api/studio/dubbing/jobs/${encodeURIComponent(jobId)}/status`, {
    method: 'GET',
    headers: { ...authHeaders },
  });
  return parseStudioResponse(res);
}

export async function getStudioDubbingExports(jobId: string): Promise<{
  jobId: string;
  artifacts: DubbingExportArtifact[];
  validatedDownloadUrls: string[];
}> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`/api/studio/dubbing/jobs/${encodeURIComponent(jobId)}/exports`, {
    method: 'GET',
    headers: { ...authHeaders },
  });
  return parseStudioResponse(res);
}

export function base64WavToObjectUrl(base64: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'audio/wav' });
  return URL.createObjectURL(blob);
}
