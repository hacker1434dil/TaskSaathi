import { SARVAM_ECOSYSTEM_ENDPOINTS } from '../../../src/lib/sarvamConfig.ts';
import { requestSarvamApi, SarvamApiError } from '../httpClient.ts';
import type { DictateRequest, DictateResponse } from '../types.ts';

export interface SaarasTranscribeParams {
  audioBytes: Buffer;
  filename: string;
  mimeType: string;
  languageCode?: string;
  mode?: 'transcribe' | 'translate' | 'verbatim' | 'translit' | 'codemix';
  keyterms?: string[];
}

export interface SaarasTranscribeResult {
  transcript: string;
  languageCode: string | null;
  languageProbability: number | null;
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
  if (params.keyterms && params.keyterms.length > 0) {
    const cleanTerms = params.keyterms
      .map((t) => t.trim().slice(0, 64))
      .filter((t) => t.length > 0)
      .slice(0, 50);
    if (cleanTerms.length > 0) {
      form.append('keyterms', JSON.stringify(cleanTerms));
    }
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

  const data = (await response.json()) as {
    transcript?: string;
    language_code?: string;
    language_probability?: number;
  };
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
    languageProbability: typeof data.language_probability === 'number' ? data.language_probability : null,
  };
}

export interface BulbulSynthesizeParams {
  text: string;
  targetLanguageCode: string;
  speaker?: string;
  pace?: number;
  speechSampleRate?: number;
}

export interface BulbulSynthesizeResult {
  audios: string[];
}

export async function synthesizeWithBulbul(
  params: BulbulSynthesizeParams
): Promise<BulbulSynthesizeResult> {
  const safePace = Math.max(0.5, Math.min(2.0, Number.isFinite(params.pace) ? (params.pace as number) : 1.0));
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
      pace: safePace,
      speech_sample_rate: params.speechSampleRate ?? 24000,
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
 * Follows official documentation: multipart/form-data clip API (<= 30s, <= 10 MB),
 * returns both unchanged `rawTranscript` (`transcript`) and polished `text`.
 */
export async function dictateWithSarvam(params: DictateRequest): Promise<DictateResponse> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.audioBytes)], { type: params.mimeType });
  form.append('file', blob, params.filename);
  form.append('model', 'dictate-v1');

  if (params.languageCode && params.languageCode !== 'unknown' && params.languageCode !== 'auto') {
    form.append('language_code', params.languageCode);
  } else {
    form.append('language_code', 'auto');
  }

  if (params.context?.trim() || params.contextReference?.trim()) {
    const contextObj: { text?: string; reference?: string } = {};
    if (params.context?.trim()) {
      contextObj.text = params.context.trim().slice(0, 2000);
    }
    if (params.contextReference?.trim()) {
      contextObj.reference = params.contextReference.trim().slice(0, 2000);
    }
    form.append('context', JSON.stringify(contextObj));
  }

  if (params.style?.trim()) {
    const trimmed = params.style.trim().slice(0, 400);
    const stylePayload = trimmed.startsWith('{') ? trimmed : JSON.stringify({ instructions: trimmed });
    form.append('style', stylePayload);
  }

  if (params.vocabulary && params.vocabulary.length > 0) {
    const cleanVocab = Array.from(
      new Set(
        params.vocabulary
          .map((v) => v.trim().slice(0, 64))
          .filter((v) => v.length > 0)
      )
    ).slice(0, 200);
    if (cleanVocab.length > 0) {
      form.append('vocabulary', JSON.stringify(cleanVocab));
    }
  }

  if (params.outputRules?.trim()) {
    form.append('output_rules', params.outputRules.trim().slice(0, 400));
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
    model?: string;
    text?: string;
    transcript?: string;
    language_code?: string | null;
    degraded?: unknown;
  };

  const cleanedText = typeof data.text === 'string' ? data.text : typeof data.transcript === 'string' ? data.transcript : null;
  if (cleanedText === null) {
    throw new SarvamApiError(
      'Sarvam Dictate returned an invalid response payload.',
      502,
      'INVALID_RESPONSE',
      'invalid_response'
    );
  }

  const headerReqId = response.headers.get('x-request-id') || '';
  return {
    requestId: data.request_id || headerReqId,
    model: data.model || 'dictate-v1',
    rawTranscript: typeof data.transcript === 'string' ? data.transcript : cleanedText,
    text: cleanedText,
    languageCode: data.language_code ?? null,
    degraded: Boolean(data.degraded),
  };
}
