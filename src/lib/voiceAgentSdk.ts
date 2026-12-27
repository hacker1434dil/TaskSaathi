/**
 * Lazy-loaded, strictly validated browser wrapper for `@sarvam/voice-agents-sdk/browser`.
 *
 * Security rationale:
 * - Advisory GHSA-w5fc-gj3h-26rx (HIGH, CVSS 7.5, fixAvailable: false) affects the
 *   optional Node.js native dependency `speaker@0.5.5` pulled transitively by
 *   `@sarvam/voice-agents-sdk`.
 * - The `./browser` subpath does not execute or import `speaker` at runtime,
 *   but keeping static imports out of the main bundle ensures zero SDK code is
 *   loaded unless Voice Agents is explicitly enabled, authenticated, and started
 *   by the user.
 * - All configuration fields, language names, speaker IDs, sample rates, proxy
 *   URLs, and session durations are strictly allowlisted here. Arbitrary user-
 *   supplied SDK configuration objects are never forwarded.
 */

import type {
  InteractionConfig,
  ServerEventBase,
  ServerTextChunkMsg,
  ServerTextMsgType,
  ServerTranscriptMsg,
} from '@sarvam/voice-agents-sdk/browser';
import type { SupportedLanguageCode, VoiceAgentStatus } from '../types';

export type VoiceLanguageName = NonNullable<InteractionConfig['initial_language_name']>;

export type {
  InteractionConfig,
  ServerEventBase,
  ServerTextChunkMsg,
  ServerTextMsgType,
  ServerTranscriptMsg,
};

export type VoiceAgentsBrowserModule = typeof import('@sarvam/voice-agents-sdk/browser');

export const VOICE_AGENTS_SECURITY_ADVISORY = 'GHSA-w5fc-gj3h-26rx' as const;
export const VOICE_SESSION_CONNECT_TIMEOUT_SEC = 10;
export const VOICE_SESSION_MAX_DURATION_SEC = 300; // 5 minutes hard cap
export const VOICE_SESSION_MAX_DURATION_MS = VOICE_SESSION_MAX_DURATION_SEC * 1000;
export const VOICE_MAX_TRANSCRIPT_TURNS = 80;
/** Logical PCM 16kHz mono 16-bit audio cap corresponding to ~5 min (32 KB/s * 300s ≈ 9.6 MB). */
export const VOICE_MAX_AUDIO_INPUT_BYTES = 10 * 1024 * 1024;
export const VOICE_RUNTIME_PROXY_BASE_PATH = '/api/agents/voice/runtime/' as const;

export const ALLOWED_VOICE_SAMPLE_RATES = Object.freeze([16000] as const);
export type AllowedVoiceSampleRate = (typeof ALLOWED_VOICE_SAMPLE_RATES)[number];

export const ALLOWED_VOICE_SPEAKERS = Object.freeze([
  'shubh_enhi_ads',
  'ishita_enhi_companion',
  'simran_en_customer',
  'kavya_hi_conversational',
  'ishita_hi_devotional',
  'shreya_hi_news',
] as const);
export type AllowedVoiceSpeaker = (typeof ALLOWED_VOICE_SPEAKERS)[number];

export const ALLOWED_VOICE_LANGUAGE_NAMES: Readonly<
  Record<SupportedLanguageCode, VoiceLanguageName>
> = Object.freeze({
  'en-IN': 'English' as VoiceLanguageName,
  'hi-IN': 'Hindi' as VoiceLanguageName,
  'bn-IN': 'Bengali' as VoiceLanguageName,
  'gu-IN': 'Gujarati' as VoiceLanguageName,
  'kn-IN': 'Kannada' as VoiceLanguageName,
  'ml-IN': 'Malayalam' as VoiceLanguageName,
  'mr-IN': 'Marathi' as VoiceLanguageName,
  'od-IN': 'Odia' as VoiceLanguageName,
  'pa-IN': 'Punjabi' as VoiceLanguageName,
  'ta-IN': 'Tamil' as VoiceLanguageName,
  'te-IN': 'Telugu' as VoiceLanguageName,
});

const ALLOWED_LANGUAGE_SET = new Set<string>(Object.keys(ALLOWED_VOICE_LANGUAGE_NAMES));
const ALLOWED_SAMPLE_RATE_SET = new Set<number>(ALLOWED_VOICE_SAMPLE_RATES);
const ALLOWED_SPEAKER_SET = new Set<string>(ALLOWED_VOICE_SPEAKERS);
const SAFE_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

const ALLOWED_AGENT_VARIABLE_KEYS = Object.freeze([
  'preferred_language',
  'pending_tasks_count',
  'overdue_tasks_count',
  'approved_documents_count',
  'workday_window',
] as const);

let cachedModulePromise: Promise<VoiceAgentsBrowserModule> | null = null;

/**
 * Lazily imports `@sarvam/voice-agents-sdk/browser` only on explicit,
 * authenticated, feature-enabled user action.
 */
export async function loadVoiceAgentSdk(): Promise<VoiceAgentsBrowserModule> {
  if (!cachedModulePromise) {
    cachedModulePromise = import('@sarvam/voice-agents-sdk/browser').catch((err) => {
      cachedModulePromise = null;
      throw err;
    });
  }
  return cachedModulePromise;
}

export function isVoiceAgentsLiveEnabled(status: VoiceAgentStatus | null | undefined): boolean {
  return Boolean(
    status &&
      status.featureEnabled &&
      status.ready &&
      status.orgId &&
      status.workspaceId &&
      status.appId
  );
}

export function validateVoiceLanguageCode(code: string): {
  code: SupportedLanguageCode;
  sarvamLanguageName: VoiceLanguageName;
} {
  if (typeof code !== 'string' || !ALLOWED_LANGUAGE_SET.has(code)) {
    throw new Error(`Unsupported Voice Agent language code: "${String(code)}".`);
  }
  const typed = code as SupportedLanguageCode;
  return {
    code: typed,
    sarvamLanguageName: ALLOWED_VOICE_LANGUAGE_NAMES[typed],
  };
}

export function validateVoiceSampleRate(sampleRate: number): AllowedVoiceSampleRate {
  if (typeof sampleRate !== 'number' || !ALLOWED_SAMPLE_RATE_SET.has(sampleRate)) {
    throw new Error(
      `Unsupported Voice Agent sample rate "${String(sampleRate)}". Allowed: ${ALLOWED_VOICE_SAMPLE_RATES.join(', ')} Hz.`
    );
  }
  return sampleRate as AllowedVoiceSampleRate;
}

export function validateVoiceSpeaker(speaker: string): AllowedVoiceSpeaker {
  if (typeof speaker !== 'string' || !ALLOWED_SPEAKER_SET.has(speaker)) {
    throw new Error(`Unsupported Voice Agent speaker "${String(speaker)}".`);
  }
  return speaker as AllowedVoiceSpeaker;
}

export function validateVoiceIdToken(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !SAFE_ID_PATTERN.test(value)) {
    throw new Error(`Invalid Voice Agent ${fieldName}.`);
  }
  return value;
}

export function validateVoiceRuntimeProxyBaseUrl(baseUrl: unknown): string {
  if (typeof baseUrl !== 'string' || baseUrl !== VOICE_RUNTIME_PROXY_BASE_PATH) {
    throw new Error(
      `Invalid Voice Agent runtime proxy base URL. Must strictly equal "${VOICE_RUNTIME_PROXY_BASE_PATH}".`
    );
  }
  return baseUrl;
}

export function validateVoiceAgentVariables(
  raw: Record<string, unknown> | undefined
): Record<string, string> {
  const safe: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return safe;
  }
  for (const key of ALLOWED_AGENT_VARIABLE_KEYS) {
    const val = raw[key];
    if (val === undefined || val === null) continue;
    const str = String(val).trim().slice(0, 64);
    if (str.length > 0) {
      safe[key] = str;
    }
  }
  return safe;
}

export interface ValidatedVoiceSessionInput {
  userIdentifier: string;
  orgId: string;
  workspaceId: string;
  appId: string;
  language: SupportedLanguageCode;
  sampleRate?: number;
  runtimeProxyBaseUrl: string;
  interactionType: InteractionConfig['interaction_type'];
  agentVariables?: Record<string, unknown>;
}

/**
 * Constructs a strictly allowlisted `InteractionConfig` without forwarding any
 * unexpected or arbitrary user-provided SDK fields.
 */
export function buildValidatedVoiceSessionConfig(input: ValidatedVoiceSessionInput): {
  runtimeProxyBaseUrl: string;
  config: InteractionConfig;
} {
  const runtimeProxyBaseUrl = validateVoiceRuntimeProxyBaseUrl(input.runtimeProxyBaseUrl);
  const { sarvamLanguageName } = validateVoiceLanguageCode(input.language);
  const sampleRate = validateVoiceSampleRate(input.sampleRate ?? 16000);
  const orgId = validateVoiceIdToken(input.orgId, 'orgId');
  const workspaceId = validateVoiceIdToken(input.workspaceId, 'workspaceId');
  const appId = validateVoiceIdToken(input.appId, 'appId');
  const userIdentifier = validateVoiceIdToken(input.userIdentifier || 'tasksaathi_user', 'userIdentifier');

  if (String(input.interactionType) !== 'call') {
    throw new Error('Only interactive "call" voice sessions are permitted.');
  }

  return {
    runtimeProxyBaseUrl,
    config: {
      user_identifier_type: 'custom',
      user_identifier: userIdentifier,
      org_id: orgId,
      workspace_id: workspaceId,
      app_id: appId,
      interaction_type: input.interactionType,
      input_sample_rate: sampleRate,
      output_sample_rate: sampleRate,
      initial_language_name: sarvamLanguageName,
      agent_variables: validateVoiceAgentVariables(input.agentVariables),
    },
  };
}
