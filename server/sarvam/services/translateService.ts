import { resolveTranslateModel } from '../../../src/lib/languages.ts';
import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import { getCachedValue, makeCacheKey, setCachedValue } from '../quota.ts';
import type { SarvamProductId, TranslateRequest, TranslateResponse } from '../types.ts';

export const TRANSLATE_CHAR_LIMITS: Readonly<Record<TranslateRequest['model'], number>> = Object.freeze({
  'mayura:v1': 1000,
  'sarvam-translate:v1': 2000,
});

const TRANSLATE_CACHE_TTL_MS = 15 * 60_000;

export function getTranslateMaxChars(model: TranslateRequest['model']): number {
  return TRANSLATE_CHAR_LIMITS[model];
}

/**
 * Shared translation service for both Mayura (`mayura:v1`, <= 1,000 chars)
 * and Sarvam Translate (`sarvam-translate:v1`, <= 2,000 chars).
 * Automatically routes Odia (`od-IN`) to `sarvam-translate:v1` for guaranteed coverage.
 */
export async function translateText(params: TranslateRequest): Promise<TranslateResponse> {
  const effectiveModel = resolveTranslateModel(
    params.model,
    params.sourceLanguageCode,
    params.targetLanguageCode,
    params.mode
  );
  const maxChars = getTranslateMaxChars(effectiveModel);
  if (params.input.length > maxChars) {
    throw new SarvamApiError(
      `Input exceeds ${maxChars} character limit for ${effectiveModel}.`,
      400,
      'TRANSLATE_INPUT_TOO_LONG',
      'invalid_request'
    );
  }

  const productId: SarvamProductId =
    effectiveModel === 'mayura:v1' ? 'mayura' : 'sarvam_translate';

  const cacheKey = makeCacheKey('sarvam:translate', {
    model: effectiveModel,
    input: params.input,
    sourceLanguageCode: params.sourceLanguageCode,
    targetLanguageCode: params.targetLanguageCode,
    mode: params.mode ?? 'formal',
    numeralsFormat: params.numeralsFormat ?? 'international',
    outputScript: params.outputScript ?? 'fully-native',
  });

  const cached = getCachedValue<Omit<TranslateResponse, 'cached'>>(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const body: Record<string, string> = {
    input: params.input,
    source_language_code: params.sourceLanguageCode,
    target_language_code: params.targetLanguageCode,
    model: effectiveModel,
  };
  if (effectiveModel === 'mayura:v1') {
    if (params.mode) {
      body.mode = params.mode;
    }
    if (params.outputScript) {
      body.output_script = params.outputScript;
    }
  } else {
    body.mode = 'formal';
  }
  if (params.numeralsFormat) {
    body.numerals_format = params.numeralsFormat;
  }

  const response = await requestSarvamApi({
    productId,
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.translate,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: 25_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    translated_text?: string;
    source_language_code?: string;
    target_language_code?: string;
  };

  if (typeof data.translated_text !== 'string') {
    throw new SarvamApiError(
      `Sarvam ${effectiveModel} returned an invalid translation payload.`,
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  const result: Omit<TranslateResponse, 'cached'> = {
    model: effectiveModel,
    translatedText: data.translated_text,
    sourceLanguageCode: data.source_language_code || params.sourceLanguageCode,
    targetLanguageCode: data.target_language_code || params.targetLanguageCode,
  };

  setCachedValue(cacheKey, result, TRANSLATE_CACHE_TTL_MS);
  return { ...result, cached: false };
}
