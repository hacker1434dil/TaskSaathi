import {
  buildDubbingJobUrl,
  isTrustedSignedTransferUrl,
  SARVAM_ECOSYSTEM_ENDPOINTS,
  validateSarvamSignedTransferUrl,
} from '../../../src/lib/sarvamConfig.ts';
import {
  requestSarvamApi,
  SarvamApiError,
  uploadToSarvamSignedUrl,
} from '../httpClient.ts';
import { fileStateStore } from '../stateStore.ts';
import type {
  DubbingExportArtifact,
  DubbingJobCreateRequest,
  DubbingJobCreateResponse,
  DubbingLiveStatusNormalized,
} from '../types.ts';

interface OwnedDubbingJobEntry {
  jobId: string;
  ownerId: string;
  uploadUrl: string | null;
  status: string;
  rightsAttested: boolean;
  mediaType: 'video' | 'audio';
  createdAtMs: number;
}

const DUBBING_STORE_NAME = 'dubbing-jobs';
const MAX_OWNED_DUBBING_REGISTRY = 500;
const MAX_DUBBING_ENTRY_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const ownedDubbingJobs = new Map<string, OwnedDubbingJobEntry>();

function hydrateDubbingRegistry(): void {
  ownedDubbingJobs.clear();
  const saved = fileStateStore.readJson<OwnedDubbingJobEntry[]>(DUBBING_STORE_NAME);
  if (!Array.isArray(saved)) return;
  const cutoff = Date.now() - MAX_DUBBING_ENTRY_AGE_MS;
  for (const entry of saved) {
    if (
      entry &&
      typeof entry.jobId === 'string' &&
      typeof entry.ownerId === 'string' &&
      typeof entry.createdAtMs === 'number' &&
      entry.createdAtMs >= cutoff
    ) {
      ownedDubbingJobs.set(entry.jobId, entry);
    }
  }
}

function persistDubbingRegistry(): void {
  fileStateStore.writeJson<OwnedDubbingJobEntry[]>(
    DUBBING_STORE_NAME,
    Array.from(ownedDubbingJobs.values())
  );
}

hydrateDubbingRegistry();

function pruneOwnedDubbingRegistry(): void {
  const cutoff = Date.now() - MAX_DUBBING_ENTRY_AGE_MS;
  for (const [jobId, entry] of ownedDubbingJobs.entries()) {
    if (entry.createdAtMs < cutoff) {
      ownedDubbingJobs.delete(jobId);
    }
  }
  if (ownedDubbingJobs.size <= MAX_OWNED_DUBBING_REGISTRY) return;
  const entries = Array.from(ownedDubbingJobs.values()).sort((a, b) => a.createdAtMs - b.createdAtMs);
  const removeCount = entries.length - MAX_OWNED_DUBBING_REGISTRY;
  for (let i = 0; i < removeCount; i += 1) {
    ownedDubbingJobs.delete(entries[i].jobId);
  }
}

export function registerOwnedDubbingJob(entry: OwnedDubbingJobEntry): void {
  ownedDubbingJobs.set(entry.jobId, entry);
  pruneOwnedDubbingRegistry();
  persistDubbingRegistry();
}

export function assertDubbingJobOwnership(
  jobId: string,
  ownerId: string,
  options: { requireRegistered?: boolean } = {}
): OwnedDubbingJobEntry | null {
  // Security invariant: fail CLOSED by default so unknown/unregistered jobs
  // cannot be started, polled, or exported after a restart or by guessing jobIds.
  const requireRegistered = options.requireRegistered !== false;
  const existing = ownedDubbingJobs.get(jobId) ?? null;
  if (!existing) {
    if (requireRegistered) {
      throw new SarvamApiError(
        'Dubbing job was not found for your account or its session expired. Please create a new dubbing job.',
        404,
        'DUBBING_JOB_NOT_FOUND',
        'invalid_request'
      );
    }
    return null;
  }
  if (existing.ownerId !== ownerId) {
    throw new SarvamApiError(
      'You do not have permission to access this dubbing job.',
      403,
      'FORBIDDEN',
      'auth_failed'
    );
  }
  return existing;
}

export function reloadDubbingRegistryFromDisk(): void {
  hydrateDubbingRegistry();
}

export function clearDubbingRegistryForTests(): void {
  ownedDubbingJobs.clear();
  fileStateStore.delete(DUBBING_STORE_NAME);
}

/**
 * Builds the sanitized upstream JSON payload for Sarvam Content Studio Dubbing API.
 * Third-party voice cloning is permanently disabled (`voice_cloning: false`).
 */
export function buildDubbingJobPayload(params: DubbingJobCreateRequest): Record<string, unknown> {
  if (params.rightsAttested !== true) {
    throw new SarvamApiError(
      'You must confirm ownership or permission to localize this media before creating a dubbing job.',
      400,
      'RIGHTS_ATTESTATION_REQUIRED',
      'invalid_request'
    );
  }

  const exportOptions =
    Array.isArray(params.exportOptions) && params.exportOptions.length > 0
      ? params.exportOptions
      : (['video', 'srt'] as const);

  return {
    job_name: params.name,
    name: params.name,
    source_language_code: params.sourceLanguage,
    src_lang: params.sourceLanguage,
    target_language_codes: params.targetLanguages,
    target_langs: params.targetLanguages,
    media_type: params.mediaType ?? 'video',
    export_options: exportOptions,
    // Security & privacy invariant: never enable third-party voice cloning.
    voice_cloning: false,
    ...(params.presetSpeaker ? { speaker: params.presetSpeaker } : {}),
  };
}

/**
 * Content Studio Dubbing API (`https://api.sarvam.ai/dubbing/jobs`).
 * Returned upload/download URLs pass a dedicated signed-transfer URL validator
 * and never receive Sarvam API credentials.
 */
export async function createDubbingJob(
  params: DubbingJobCreateRequest,
  ownerId?: string
): Promise<DubbingJobCreateResponse> {
  const payload = buildDubbingJobPayload(params);

  const response = await requestSarvamApi({
    productId: 'studio_dubbing',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.dubbingJobs,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeoutMs: 25_000,
    retryTransient: false,
  });

  const data = (await response.json()) as {
    job_id?: string;
    id?: string;
    upload_url?: string;
    status?: string;
    data?: { job_id?: string; upload_url?: string; status?: string };
  };
  const jobId = data.job_id ?? data.id ?? data.data?.job_id;
  if (typeof jobId !== 'string' || !jobId.trim()) {
    throw new SarvamApiError(
      'Dubbing API did not return a valid job identifier.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  const rawUploadUrl = data.upload_url ?? data.data?.upload_url;
  let safeUploadUrl: string | null = null;
  if (typeof rawUploadUrl === 'string' && isTrustedSignedTransferUrl(rawUploadUrl)) {
    safeUploadUrl = validateSarvamSignedTransferUrl(rawUploadUrl).href;
  }

  const status =
    typeof data.status === 'string'
      ? data.status
      : typeof data.data?.status === 'string'
      ? data.data.status
      : 'created';

  if (ownerId) {
    registerOwnedDubbingJob({
      jobId: jobId.trim(),
      ownerId,
      uploadUrl: safeUploadUrl,
      status,
      rightsAttested: true,
      mediaType: params.mediaType ?? 'video',
      createdAtMs: Date.now(),
    });
  }

  return {
    jobId: jobId.trim(),
    uploadUrlValidated: safeUploadUrl !== null,
    uploadUrl: safeUploadUrl,
    status,
    voiceCloning: false,
  };
}

export async function uploadDubbingMedia(params: {
  signedUploadUrl: string;
  bytes: Uint8Array;
  contentType: string;
}): Promise<void> {
  await uploadToSarvamSignedUrl({
    signedUrl: params.signedUploadUrl,
    body: params.bytes,
    contentType: params.contentType,
  });
}

export async function uploadDubbingMediaForOwner(params: {
  ownerId: string;
  jobId: string;
  bytes: Uint8Array;
  contentType: string;
}): Promise<{ jobId: string; uploaded: true; status: 'uploaded' }> {
  const entry = assertDubbingJobOwnership(params.jobId, params.ownerId, {
    requireRegistered: true,
  })!;
  if (!entry.rightsAttested) {
    throw new SarvamApiError(
      'Media rights attestation is required before uploading.',
      400,
      'RIGHTS_ATTESTATION_REQUIRED',
      'invalid_request'
    );
  }
  if (!entry.uploadUrl || !isTrustedSignedTransferUrl(entry.uploadUrl)) {
    throw new SarvamApiError(
      'No valid signed upload destination was found for this dubbing job.',
      409,
      'UPLOAD_URL_UNAVAILABLE',
      'invalid_request'
    );
  }

  await uploadDubbingMedia({
    signedUploadUrl: entry.uploadUrl,
    bytes: params.bytes,
    contentType: params.contentType,
  });

  entry.status = 'uploaded';
  // Discard single-use signed upload URL immediately from memory AND disk.
  entry.uploadUrl = null;
  persistDubbingRegistry();

  return { jobId: entry.jobId, uploaded: true, status: 'uploaded' };
}

export async function startDubbingJob(
  jobId: string,
  ownerId?: string
): Promise<Record<string, unknown>> {
  if (ownerId) {
    const entry = assertDubbingJobOwnership(jobId, ownerId, { requireRegistered: true });
    if (entry) {
      entry.status = 'queued';
      entry.uploadUrl = null;
      persistDubbingRegistry();
    }
  }
  const url = buildDubbingJobUrl(jobId, 'start');
  const response = await requestSarvamApi({
    productId: 'studio_dubbing',
    hostGroup: 'api',
    url,
    method: 'POST',
    timeoutMs: 25_000,
    retryTransient: false,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function getDubbingLiveStatus(
  jobId: string,
  ownerId?: string
): Promise<Record<string, unknown>> {
  if (ownerId) {
    assertDubbingJobOwnership(jobId, ownerId, { requireRegistered: true });
  }
  const url = buildDubbingJobUrl(jobId, 'live-status');
  const response = await requestSarvamApi({
    productId: 'studio_dubbing',
    hostGroup: 'api',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

export function normalizeDubbingLiveStatus(
  jobId: string,
  raw: Record<string, unknown>
): DubbingLiveStatusNormalized {
  const inner =
    raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : raw;
  const rawStatus =
    typeof inner.status === 'string'
      ? inner.status
      : typeof raw.status === 'string'
      ? raw.status
      : 'in_progress';
  const rawProgress =
    typeof inner.progress === 'number'
      ? inner.progress
      : typeof inner.percent === 'number'
      ? inner.percent
      : rawStatus === 'completed'
      ? 100
      : 0;
  const clampedProgress = Math.max(0, Math.min(100, Math.round(rawProgress)));
  const currentStep =
    typeof inner.current_step === 'string'
      ? inner.current_step
      : typeof inner.step === 'string'
      ? inner.step
      : rawStatus;
  const errorMessage =
    typeof inner.error === 'string'
      ? inner.error
      : typeof inner.message === 'string' && rawStatus === 'failed'
      ? inner.message
      : null;

  return {
    jobId,
    status: rawStatus,
    progress: clampedProgress,
    currentStep,
    errorMessage,
    raw,
  };
}

export async function getDubbingLiveStatusNormalized(
  jobId: string,
  ownerId?: string
): Promise<DubbingLiveStatusNormalized> {
  const raw = await getDubbingLiveStatus(jobId, ownerId);
  const normalized = normalizeDubbingLiveStatus(jobId, raw);
  if (ownerId) {
    const entry = ownedDubbingJobs.get(jobId);
    if (entry && entry.ownerId === ownerId) {
      entry.status = normalized.status;
      persistDubbingRegistry();
    }
  }
  return normalized;
}

export function normalizeDubbingExports(
  raw: Record<string, unknown>
): { artifacts: DubbingExportArtifact[]; validatedDownloadUrls: string[] } {
  const inner =
    raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : raw;
  const rawExports = Array.isArray(inner.exports)
    ? inner.exports
    : Array.isArray(raw.exports)
    ? raw.exports
    : [];

  const artifacts: DubbingExportArtifact[] = [];
  const validatedDownloadUrls: string[] = [];

  for (const item of rawExports) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const candidateUrl = typeof obj.download_url === 'string' ? obj.download_url : null;
    const safeUrl =
      candidateUrl && isTrustedSignedTransferUrl(candidateUrl)
        ? validateSarvamSignedTransferUrl(candidateUrl).href
        : null;
    if (safeUrl) {
      validatedDownloadUrls.push(safeUrl);
    }
    artifacts.push({
      targetLanguage:
        typeof obj.target_language === 'string'
          ? obj.target_language
          : typeof obj.target_lang === 'string'
          ? obj.target_lang
          : 'unknown',
      exportType:
        typeof obj.export_type === 'string'
          ? obj.export_type
          : typeof obj.type === 'string'
          ? obj.type
          : 'video',
      status: typeof obj.status === 'string' ? obj.status : safeUrl ? 'completed' : 'pending',
      downloadUrl: safeUrl,
      validated: safeUrl !== null,
    });
  }

  // Fallback top-level download_url if provider returns single deliverable
  const topCandidate =
    typeof inner.download_url === 'string'
      ? inner.download_url
      : typeof raw.download_url === 'string'
      ? raw.download_url
      : null;
  if (topCandidate && isTrustedSignedTransferUrl(topCandidate)) {
    const safeTop = validateSarvamSignedTransferUrl(topCandidate).href;
    if (!validatedDownloadUrls.includes(safeTop)) {
      validatedDownloadUrls.push(safeTop);
      artifacts.push({
        targetLanguage: 'multi',
        exportType: 'video',
        status: 'completed',
        downloadUrl: safeTop,
        validated: true,
      });
    }
  }

  return { artifacts, validatedDownloadUrls };
}

export async function getDubbingExportStatus(
  jobId: string,
  ownerId?: string
): Promise<{
  jobId: string;
  artifacts: DubbingExportArtifact[];
  validatedDownloadUrls: string[];
  raw: Record<string, unknown>;
}> {
  if (ownerId) {
    assertDubbingJobOwnership(jobId, ownerId, { requireRegistered: true });
  }
  const url = buildDubbingJobUrl(jobId, 'export-status');
  const response = await requestSarvamApi({
    productId: 'studio_dubbing',
    hostGroup: 'api',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  const raw = (await response.json()) as Record<string, unknown>;
  const { artifacts, validatedDownloadUrls } = normalizeDubbingExports(raw);

  return { jobId, artifacts, validatedDownloadUrls, raw };
}
