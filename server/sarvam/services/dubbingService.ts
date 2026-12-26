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
import type { DubbingJobCreateRequest, DubbingJobCreateResponse } from '../types.ts';

/**
 * Content Studio Dubbing API (`https://api.sarvam.ai/dubbing/jobs`).
 * Returned upload/download URLs pass a dedicated signed-transfer URL validator
 * and never receive Sarvam API credentials.
 */
export async function createDubbingJob(
  params: DubbingJobCreateRequest
): Promise<DubbingJobCreateResponse> {
  const response = await requestSarvamApi({
    productId: 'studio_dubbing',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.dubbingJobs,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: params.name,
      source_language: params.sourceLanguage,
      target_languages: params.targetLanguages,
      media_type: params.mediaType ?? 'video',
    }),
    timeoutMs: 25_000,
    retryTransient: false,
  });

  const data = (await response.json()) as {
    job_id?: string;
    id?: string;
    upload_url?: string;
    status?: string;
  };
  const jobId = data.job_id ?? data.id;
  if (typeof jobId !== 'string' || !jobId.trim()) {
    throw new SarvamApiError(
      'Dubbing API did not return a valid job identifier.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  let safeUploadUrl: string | null = null;
  if (typeof data.upload_url === 'string' && isTrustedSignedTransferUrl(data.upload_url)) {
    safeUploadUrl = validateSarvamSignedTransferUrl(data.upload_url).href;
  }

  return {
    jobId: jobId.trim(),
    uploadUrlValidated: safeUploadUrl !== null,
    uploadUrl: safeUploadUrl,
    status: typeof data.status === 'string' ? data.status : 'created',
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

export async function startDubbingJob(jobId: string): Promise<Record<string, unknown>> {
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

export async function getDubbingLiveStatus(jobId: string): Promise<Record<string, unknown>> {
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

export async function getDubbingExportStatus(
  jobId: string
): Promise<{
  jobId: string;
  validatedDownloadUrls: string[];
  raw: Record<string, unknown>;
}> {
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

  const validatedDownloadUrls: string[] = [];
  if (typeof raw.download_url === 'string' && isTrustedSignedTransferUrl(raw.download_url)) {
    validatedDownloadUrls.push(validateSarvamSignedTransferUrl(raw.download_url).href);
  }
  if (Array.isArray(raw.exports)) {
    for (const item of raw.exports) {
      if (
        item &&
        typeof item === 'object' &&
        typeof (item as { download_url?: unknown }).download_url === 'string'
      ) {
        const candidate = (item as { download_url: string }).download_url;
        if (isTrustedSignedTransferUrl(candidate)) {
          validatedDownloadUrls.push(validateSarvamSignedTransferUrl(candidate).href);
        }
      }
    }
  }

  return { jobId, validatedDownloadUrls, raw };
}
