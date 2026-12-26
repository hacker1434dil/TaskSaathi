import {
  buildDocAiJobUrl,
  isTrustedSignedTransferUrl,
  SARVAM_ECOSYSTEM_ENDPOINTS,
  validateSarvamSignedTransferUrl,
} from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type {
  DocAiJobCreateResponse,
  DocAiJobStatusResponse,
  DocAiOperation,
} from '../types.ts';

const DOC_AI_CREATE_ENDPOINTS: Readonly<Record<DocAiOperation, string>> = Object.freeze({
  parse: SARVAM_ECOSYSTEM_ENDPOINTS.docAiParse,
  extract: SARVAM_ECOSYSTEM_ENDPOINTS.docAiExtract,
  split: SARVAM_ECOSYSTEM_ENDPOINTS.docAiSplit,
  classify: SARVAM_ECOSYSTEM_ENDPOINTS.docAiClassify,
});

export interface CreateDocAiJobParams {
  operation: DocAiOperation;
  fileBytes: Buffer;
  filename: string;
  mimeType: string;
  languageCode?: string;
}

/**
 * Document AI v1 job API (`/doc-ai/v1/job/{parse|extract|split|classify}`).
 * Uses only the current v1 endpoints (legacy digitization endpoints are excluded).
 */
export async function createDocAiJob(
  params: CreateDocAiJobParams
): Promise<DocAiJobCreateResponse> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.fileBytes)], { type: params.mimeType });
  form.append('file', blob, params.filename);
  if (params.languageCode && params.languageCode !== 'unknown') {
    form.append('language_code', params.languageCode);
  }

  const endpoint = DOC_AI_CREATE_ENDPOINTS[params.operation];
  const response = await requestSarvamApi({
    productId: 'document_ai',
    hostGroup: 'api',
    url: endpoint,
    method: 'POST',
    body: form,
    timeoutMs: 45_000,
    retryTransient: false,
  });

  const data = (await response.json()) as {
    job_id?: string;
    id?: string;
    status?: string;
  };
  const jobId = data.job_id ?? data.id;
  if (typeof jobId !== 'string' || !jobId.trim()) {
    throw new SarvamApiError(
      'Document AI did not return a valid job identifier.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return {
    jobId: jobId.trim(),
    operation: params.operation,
    status: typeof data.status === 'string' ? data.status : 'queued',
  };
}

export async function requestDocAiUploadUrl(params: {
  filename: string;
  contentType: string;
}): Promise<{ uploadUrl: string | null; uploadUrlValidated: boolean; raw: Record<string, unknown> }> {
  const response = await requestSarvamApi({
    productId: 'document_ai',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.docAiUpload,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: params.filename,
      content_type: params.contentType,
    }),
    timeoutMs: 20_000,
    retryTransient: true,
  });

  const raw = (await response.json()) as Record<string, unknown>;
  const candidate = typeof raw.upload_url === 'string' ? raw.upload_url : null;
  if (!candidate) {
    return { uploadUrl: null, uploadUrlValidated: false, raw };
  }
  const safeUrl = isTrustedSignedTransferUrl(candidate)
    ? validateSarvamSignedTransferUrl(candidate).href
    : null;
  return {
    uploadUrl: safeUrl,
    uploadUrlValidated: safeUrl !== null,
    raw,
  };
}

export async function getDocAiJobStatus(jobId: string): Promise<DocAiJobStatusResponse> {
  const url = buildDocAiJobUrl(jobId, 'status');
  const response = await requestSarvamApi({
    productId: 'document_ai',
    hostGroup: 'api',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  const raw = (await response.json()) as Record<string, unknown>;
  return {
    jobId,
    status: typeof raw.status === 'string' ? raw.status : 'unknown',
    raw,
  };
}

export async function getDocAiJobResults(jobId: string): Promise<Record<string, unknown>> {
  const url = buildDocAiJobUrl(jobId, 'results');
  const response = await requestSarvamApi({
    productId: 'document_ai',
    hostGroup: 'api',
    url,
    method: 'GET',
    timeoutMs: 30_000,
    retryTransient: true,
  });
  return (await response.json()) as Record<string, unknown>;
}

export async function getDocAiDownloadUrl(
  jobId: string
): Promise<{ jobId: string; downloadUrl: string | null; validated: boolean }> {
  const url = buildDocAiJobUrl(jobId, 'download-url');
  const response = await requestSarvamApi({
    productId: 'document_ai',
    hostGroup: 'api',
    url,
    method: 'GET',
    timeoutMs: 20_000,
    retryTransient: true,
  });
  const raw = (await response.json()) as { download_url?: string };
  if (typeof raw.download_url !== 'string') {
    return { jobId, downloadUrl: null, validated: false };
  }
  const safe = isTrustedSignedTransferUrl(raw.download_url)
    ? validateSarvamSignedTransferUrl(raw.download_url).href
    : null;
  return { jobId, downloadUrl: safe, validated: safe !== null };
}
