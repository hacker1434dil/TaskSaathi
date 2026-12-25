/**
 * Fixed official Sarvam AI API endpoints and strict URL validation helpers.
 *
 * Security invariants:
 * - Outbound server-side AI/voice requests may only target HTTPS endpoints on exact hostname `api.sarvam.ai`.
 * - Non-default ports, embedded credentials, query strings, fragments, and unexpected paths are rejected.
 * - No user-supplied URL is ever accepted as a server-side fetch destination.
 */

export const SARVAM_ALLOWED_PROTOCOL = 'https:' as const;
export const SARVAM_ALLOWED_HOSTNAME = 'api.sarvam.ai' as const;
export const SARVAM_ALLOWED_ORIGIN = `${SARVAM_ALLOWED_PROTOCOL}//${SARVAM_ALLOWED_HOSTNAME}` as const;

export const SARVAM_ALLOWED_PATHS = Object.freeze([
  '/v2/chat/completions',
  '/speech-to-text',
  '/text-to-speech',
] as const);

export const SARVAM_ENDPOINTS = Object.freeze({
  chatCompletions: `${SARVAM_ALLOWED_ORIGIN}/v2/chat/completions`,
  speechToText: `${SARVAM_ALLOWED_ORIGIN}/speech-to-text`,
  textToSpeech: `${SARVAM_ALLOWED_ORIGIN}/text-to-speech`,
} as const);

export type SarvamEndpointKey = keyof typeof SARVAM_ENDPOINTS;

const ALLOWED_PATH_SET = new Set<string>(SARVAM_ALLOWED_PATHS);

/**
 * Parses and strictly validates a Sarvam API endpoint URL using the built-in URL parser.
 * Throws a descriptive Error if any security invariant is violated.
 */
export function parseAndValidateSarvamUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl !== rawUrl.trim()) {
    throw new Error('Sarvam endpoint URL must be a non-empty trimmed string.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Sarvam endpoint URL is malformed.');
  }

  if (parsed.protocol !== SARVAM_ALLOWED_PROTOCOL) {
    throw new Error(`Sarvam endpoint must use HTTPS protocol, got "${parsed.protocol}".`);
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Sarvam endpoint URL must not contain embedded credentials.');
  }

  if (parsed.port !== '') {
    throw new Error(`Sarvam endpoint URL must not specify an unexpected port, got "${parsed.port}".`);
  }

  if (parsed.hostname !== SARVAM_ALLOWED_HOSTNAME) {
    throw new Error(`Sarvam endpoint hostname must strictly equal "${SARVAM_ALLOWED_HOSTNAME}".`);
  }

  if (parsed.origin !== SARVAM_ALLOWED_ORIGIN) {
    throw new Error(`Sarvam endpoint origin must strictly equal "${SARVAM_ALLOWED_ORIGIN}".`);
  }

  if (!ALLOWED_PATH_SET.has(parsed.pathname)) {
    throw new Error(`Unexpected Sarvam endpoint path: "${parsed.pathname}".`);
  }

  if (parsed.search !== '' || parsed.hash !== '') {
    throw new Error('Sarvam endpoint URL must not contain query parameters or fragments.');
  }

  return parsed;
}

export function isTrustedSarvamUrl(rawUrl: string): boolean {
  try {
    parseAndValidateSarvamUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

export function getValidatedSarvamEndpoint(endpoint: SarvamEndpointKey): string {
  return parseAndValidateSarvamUrl(SARVAM_ENDPOINTS[endpoint]).href;
}
