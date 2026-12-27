import {
  parseAndValidateSarvamServiceUrl,
  validateSarvamSignedTransferUrl,
  type SarvamHostGroup,
} from '../../src/lib/sarvamConfig.ts';
import { getSarvamApiKey } from './env.ts';
import { recordVerificationError, recordVerificationSuccess } from './health.ts';
import type { SarvamErrorCategory, SarvamProductId } from './types.ts';

export { getSarvamApiKey };

export class SarvamApiError extends Error {
  statusCode: number;
  code: string;
  category: SarvamErrorCategory;
  retryAfterSec?: number;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    category: SarvamErrorCategory,
    retryAfterSec?: number
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.category = category;
    this.retryAfterSec = retryAfterSec;
  }
}

const INSUFFICIENT_CREDITS_RE =
  /insufficient[_\s-]*(credit|credits|balance|quota|funds)|quota[_\s-]*(exceeded|exhausted)|out[_\s-]*of[_\s-]*credits|payment[_\s-]*required/i;

function parseBoundedRetryAfter(raw: string | null): number | undefined {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(120, Math.max(1, Math.ceil(n)));
}

export function mapHttpStatusToCategory(
  status: number,
  errorHint?: string
): SarvamErrorCategory {
  if (status === 402) return 'insufficient_credits';
  if (status === 401 || status === 403) {
    if (errorHint && INSUFFICIENT_CREDITS_RE.test(errorHint)) {
      return 'insufficient_credits';
    }
    return 'auth_failed';
  }
  if (status === 429) {
    if (errorHint && INSUFFICIENT_CREDITS_RE.test(errorHint)) {
      return 'insufficient_credits';
    }
    return 'rate_limited';
  }
  if (status === 408 || status === 504) return 'timeout';
  if (status >= 400 && status <= 499) return 'invalid_request';
  return 'upstream_unavailable';
}

export async function peekSafeErrorHint(response: globalThis.Response): Promise<string> {
  try {
    const raw = await response.clone().text();
    return raw.slice(0, 512);
  } catch {
    return '';
  }
}

export interface SarvamRequestOptions {
  productId: SarvamProductId;
  hostGroup: SarvamHostGroup;
  url: string;
  method?: 'GET' | 'POST';
  body?: RequestInit['body'] | null;
  headers?: Record<string, string>;
  timeoutMs?: number;
  allowQuery?: boolean;
  retryTransient?: boolean;
  authMode?: 'subscription_key' | 'bearer_managed_agents' | 'x_api_key';
}

/**
 * Shared outbound HTTP client for modular Sarvam AI services.
 * - Strictly validates target URL against hostGroup allowlist before attaching credentials.
 * - Uses bounded timeouts and optional single retry for transient 503/504/network errors.
 * - Never logs API keys or raw upstream response bodies.
 */
export async function requestSarvamApi(options: SarvamRequestOptions): Promise<globalThis.Response> {
  const apiKey = getSarvamApiKey();
  if (!apiKey) {
    recordVerificationError(options.productId, 'not_configured');
    throw new SarvamApiError(
      'SARVAM_API_KEY is not configured on the server.',
      503,
      'SARVAM_NOT_CONFIGURED',
      'not_configured'
    );
  }

  const validatedUrl = parseAndValidateSarvamServiceUrl(options.url, options.hostGroup, {
    allowQuery: options.allowQuery,
  }).href;

  const authHeaders: Record<string, string> =
    options.authMode === 'bearer_managed_agents'
      ? {
          Authorization: `Bearer ${apiKey}`,
          'X-Panja-Origin': 'managed_agents',
        }
      : options.authMode === 'x_api_key'
        ? {
            'X-API-Key': apiKey,
          }
        : {
            'api-subscription-key': apiKey,
          };

  const timeoutMs = Math.max(2_000, Math.min(60_000, options.timeoutMs ?? 30_000));
  const maxAttempts = options.retryTransient ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(validatedUrl, {
        method: options.method ?? 'POST',
        headers: {
          ...options.headers,
          ...authHeaders,
        },
        body: options.body ?? undefined,
        signal: controller.signal,
      });

      if (
        attempt < maxAttempts &&
        (response.status === 503 || response.status === 504)
      ) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }

      if (!response.ok) {
        const errorHint =
          response.status === 401 || response.status === 403 || response.status === 429
            ? await peekSafeErrorHint(response)
            : '';
        const category = mapHttpStatusToCategory(response.status, errorHint);
        const retryAfterSec = parseBoundedRetryAfter(response.headers.get('retry-after'));
        recordVerificationError(options.productId, category);
        const statusCode =
          response.status === 402
            ? 402
            : response.status === 429
              ? 429
              : response.status >= 400 && response.status <= 499
                ? response.status
                : 503;
        const message =
          category === 'auth_failed'
            ? `Sarvam ${options.productId} rejected server credentials (HTTP ${response.status}).`
            : category === 'insufficient_credits'
              ? `Sarvam ${options.productId} account has insufficient credits or exhausted quota (HTTP ${response.status}).`
              : category === 'rate_limited'
                ? `Sarvam ${options.productId} rate limit reached (HTTP 429). Please retry shortly.`
                : `Sarvam ${options.productId} request failed (HTTP ${response.status}).`;
        throw new SarvamApiError(
          message,
          statusCode,
          category.toUpperCase(),
          category,
          retryAfterSec
        );
      }

      recordVerificationSuccess(options.productId);
      return response;
    } catch (err) {
      if (err instanceof SarvamApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        recordVerificationError(options.productId, 'timeout');
        throw new SarvamApiError(
          `Sarvam ${options.productId} request timed out.`,
          504,
          'TIMEOUT',
          'timeout'
        );
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      recordVerificationError(options.productId, 'network_error');
      throw new SarvamApiError(
        `Sarvam ${options.productId} service is temporarily unreachable.`,
        503,
        'NETWORK_ERROR',
        'network_error'
      );
    } finally {
      clearTimeout(timer);
    }
  }

  throw new SarvamApiError(
    `Sarvam ${options.productId} request failed.`,
    503,
    'UPSTREAM_UNAVAILABLE',
    'upstream_unavailable'
  );
}

/**
 * Separate upload helper for pre-signed storage URLs returned by Sarvam Document AI / Dubbing.
 * - Never attaches Sarvam API keys or Authorization headers.
 * - Validates host against the dedicated signed-transfer allowlist before sending bytes.
 */
export async function uploadToSarvamSignedUrl(params: {
  signedUrl: string;
  body: Uint8Array;
  contentType: string;
  timeoutMs?: number;
}): Promise<void> {
  const safeUrl = validateSarvamSignedTransferUrl(params.signedUrl).href;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 45_000);
  try {
    const res = await fetch(safeUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': params.contentType,
      },
      body: new Uint8Array(params.body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new SarvamApiError(
        `Signed upload failed (HTTP ${res.status}).`,
        502,
        'SIGNED_UPLOAD_FAILED',
        'upstream_unavailable'
      );
    }
  } catch (err) {
    if (err instanceof SarvamApiError) throw err;
    throw new SarvamApiError(
      'Signed upload request failed or timed out.',
      502,
      'SIGNED_UPLOAD_FAILED',
      err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network_error'
    );
  } finally {
    clearTimeout(timer);
  }
}
