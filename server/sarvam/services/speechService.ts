import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { DictateRequest, DictateResponse } from '../types.ts';

export interface SaarasTranscribeParams {
  audioBytes: Buffer;
  filename: string;
  mimeType: string;
  languageCode?: string;
  mode?: 'transcribe' | 'translate' | 'verbatim' | 'translit' | 'codemix';
}

export interface SaarasTranscribeResult {
  transcript: string;
  languageCode: string | null;
}

export async function transcribeWithSaaras(
  params: SaarasTranscribeParams
): Promise<SaarasTranscribeResult> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.audioBytes)], { type: params.mimeType });
  form.append('file', blob, params.filename);
  form.append('model', 'saaras:v4');
  if (params.languageCode && params.languageCode !== 'unknown') {
    form.append('language_code', params.languageCode);
  }
  if (params.mode) {
    form.append('mode', params.mode);
  }

  const response = await requestSarvamApi({
    productId: 'stt_saaras_v4',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.speechToText,
    method: 'POST',
    body: form,
    timeoutMs: 35_000,
    retryTransient: true,
  });

  const data = (await response.json()) as { transcript?: string; language_code?: string };
  if (typeof data.transcript !== 'string') {
    throw new SarvamApiError(
      'Saaras v4 returned an invalid transcript payload.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return {
    transcript: data.transcript,
    languageCode: data.language_code ?? null,
  };
}

export interface BulbulSynthesizeParams {
  text: string;
  targetLanguageCode: string;
  speaker?: string;
  pace?: number;
}

export interface BulbulSynthesizeResult {
  audios: string[];
}

export async function synthesizeWithBulbul(
  params: BulbulSynthesizeParams
): Promise<BulbulSynthesizeResult> {
  const response = await requestSarvamApi({
    productId: 'tts_bulbul_v4',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.textToSpeech,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: params.text,
      target_language_code: params.targetLanguageCode,
      model: 'bulbul:v4-flash',
      speaker: params.speaker,
      pace: params.pace ?? 1.0,
    }),
    timeoutMs: 25_000,
    retryTransient: true,
  });

  const data = (await response.json()) as { audios?: string[] };
  if (!Array.isArray(data.audios) || data.audios.length === 0) {
    throw new SarvamApiError(
      'Bulbul v4 Flash returned no audio data.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return { audios: data.audios };
}

/**
 * Sarvam Dictate API (`POST /v2/dictate`).
 * Optimized for short voice dictation (<= 30s) with optional context, style, vocabulary, and output rules.
 */
export async function dictateWithSarvam(params: DictateRequest): Promise<DictateResponse> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.audioBytes)], { type: params.mimeType });
  form.append('file', blob, params.filename);
  form.append('model', 'dictate');

  if (params.languageCode && params.languageCode !== 'unknown') {
    form.append('language_code', params.languageCode);
  }
  if (params.mode) {
    form.append('mode', params.mode);
  }
  if (params.context?.trim()) {
    form.append('context', params.context.trim());
  }
  if (params.style?.trim()) {
    form.append('style', params.style.trim());
  }
  if (params.vocabulary && params.vocabulary.length > 0) {
    form.append('vocabulary', JSON.stringify(params.vocabulary.slice(0, 50)));
  }
  if (params.outputRules?.trim()) {
    form.append('output_rules', params.outputRules.trim());
  }

  const response = await requestSarvamApi({
    productId: 'dictate',
    hostGroup: 'api',
    url: SARVAM_ECOSYSTEM_ENDPOINTS.dictate,
    method: 'POST',
    body: form,
    timeoutMs: 25_000,
    retryTransient: true,
  });

  const data = (await response.json()) as {
    request_id?: string;
    text?: string;
    transcript?: string;
    language_code?: string;
  };

  const text = typeof data.text === 'string' ? data.text : data.transcript;
  if (typeof text !== 'string') {
    throw new SarvamApiError(
      'Sarvam Dictate returned an invalid response payload.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  return {
    requestId: data.request_id ?? '',
    text,
    languageCode: data.language_code ?? null,
  };
}
