import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import { getCachedValue, makeCacheKey, setCachedValue } from '../quota.ts';
import type {
  DecisionsRequest,
  DecisionsResponse,
  EmbeddingsRequest,
  EmbeddingsResponse,
} from '../types.ts';

const EMBEDDINGS_CACHE_TTL_MS = 15 * 60_000;

/**
 * Token Factory Embeddings API (`POST /v2/embeddings`, default model `embeddinggemma-2`).
 * Deterministic input vectors are cached in memory by SHA-256 hash.
 */
export async function createEmbeddings(
  params: EmbeddingsRequest
): Promise<EmbeddingsResponse> {
  const model = params.model ?? 'embeddinggemma-2';
  const cacheKey = makeCacheKey('sarvam:embeddings', { model, input: params.input });
  const cached = getCachedValue<Omit<EmbeddingsResponse, 'cached'>>(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const response = await requestSarvamApi({
    productId: 'embeddings',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.embeddings,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: params.input,
    }),
    timeoutMs: 25_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    model?: string;
    data?: Array<{ index?: number; embedding?: number[] }>;
    usage?: { prompt_tokens?: number; total_tokens?: number };
  };

  if (!Array.isArray(data.data)) {
    throw new SarvamApiError(
      'Token Factory Embeddings returned an invalid payload.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  const result: Omit<EmbeddingsResponse, 'cached'> = {
    model: data.model || model,
    embeddings: data.data.map((item, idx) => ({
      index: typeof item.index === 'number' ? item.index : idx,
      embedding: Array.isArray(item.embedding) ? item.embedding : [],
    })),
    usage: data.usage
      ? {
          promptTokens: data.usage.prompt_tokens,
          totalTokens: data.usage.total_tokens,
        }
      : undefined,
  };

  setCachedValue(cacheKey, result, EMBEDDINGS_CACHE_TTL_MS);
  return { ...result, cached: false };
}

/**
 * Sarvam Prism Decisions API (`POST /v2/systemone`, default model `sarvam-prism`).
 * Evaluates typed `noul`, `choice`, or `score` questions against a provided state text.
 */
export async function createDecision(
  params: DecisionsRequest
): Promise<DecisionsResponse> {
  const model = params.model ?? 'sarvam-prism';

  const response = await requestSarvamApi({
    productId: 'decisions_prism',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.decisions,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      state: params.state,
      questions: params.questions,
    }),
    timeoutMs: 25_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    model?: string;
    decisions?: Record<string, unknown>;
    answers?: Record<string, unknown>;
    results?: Record<string, unknown>;
  };

  const decisions = data.decisions ?? data.answers ?? data.results;
  if (!decisions || typeof decisions !== 'object') {
    throw new SarvamApiError(
      'Sarvam Prism returned an invalid decisions payload.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return {
    model: data.model || model,
    decisions,
  };
}
