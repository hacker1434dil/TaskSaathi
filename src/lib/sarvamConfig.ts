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

// =====================================================================
// Extended Sarvam AI Ecosystem Configuration (Official Multi-Host Map)
// =====================================================================

export const SARVAM_APPS_HOSTNAME = 'apps.sarvam.ai' as const;
export const SARVAM_APPS_ORIGIN = `${SARVAM_ALLOWED_PROTOCOL}//${SARVAM_APPS_HOSTNAME}` as const;

export const SARVAM_MANAGED_AGENTS_HOSTNAME = 'chat.sarvamclaw.sarvam.ai' as const;
export const SARVAM_MANAGED_AGENTS_ORIGIN =
  `${SARVAM_ALLOWED_PROTOCOL}//${SARVAM_MANAGED_AGENTS_HOSTNAME}` as const;

export type SarvamHostGroup = 'api' | 'apps' | 'managed_agents';

const HOST_GROUP_ALLOWLIST: Record<SarvamHostGroup, string> = {
  api: SARVAM_ALLOWED_HOSTNAME,
  apps: SARVAM_APPS_HOSTNAME,
  managed_agents: SARVAM_MANAGED_AGENTS_HOSTNAME,
};

/**
 * Exact static endpoints across the Sarvam AI ecosystem.
 * Dynamic job/org/workspace IDs are always sanitized with sanitizeSarvamPathId().
 */
export const SARVAM_ECOSYSTEM_ENDPOINTS = Object.freeze({
  chatCompletions: `${SARVAM_ALLOWED_ORIGIN}/v2/chat/completions`,
  speechToText: `${SARVAM_ALLOWED_ORIGIN}/speech-to-text`,
  textToSpeech: `${SARVAM_ALLOWED_ORIGIN}/text-to-speech`,
  embeddings: `${SARVAM_ALLOWED_ORIGIN}/v2/embeddings`,
  decisions: `${SARVAM_ALLOWED_ORIGIN}/v2/systemone`,
  dictate: `${SARVAM_ALLOWED_ORIGIN}/v2/dictate`,
  translate: `${SARVAM_ALLOWED_ORIGIN}/translate`,
  docAiUpload: `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/upload`,
  docAiParse: `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/parse`,
  docAiExtract: `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/extract`,
  docAiSplit: `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/split`,
  docAiClassify: `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/classify`,
  dubbingJobs: `${SARVAM_ALLOWED_ORIGIN}/dubbing/jobs`,
  managedAgentsList: `${SARVAM_MANAGED_AGENTS_ORIGIN}/v2/agents`,
  managedAgentsConversations: `${SARVAM_MANAGED_AGENTS_ORIGIN}/v1/conversations`,
  managedAgentsResponses: `${SARVAM_MANAGED_AGENTS_ORIGIN}/v1/responses`,
  managedAgentsApprovals: `${SARVAM_MANAGED_AGENTS_ORIGIN}/v1/approvals`,
  managedAgentsCrons: `${SARVAM_MANAGED_AGENTS_ORIGIN}/v1/crons`,
} as const);

export const SARVAM_SERVICE_PATH_PATTERNS: Record<SarvamHostGroup, ReadonlyArray<RegExp>> = {
  api: [
    /^\/v2\/chat\/completions$/,
    /^\/speech-to-text$/,
    /^\/text-to-speech$/,
    /^\/v2\/embeddings$/,
    /^\/v2\/systemone$/,
    /^\/v2\/dictate$/,
    /^\/translate$/,
    /^\/doc-ai\/v1\/job\/(upload|parse|extract|split|classify)$/,
    /^\/doc-ai\/v1\/job\/[a-zA-Z0-9_-]{1,128}\/(status|results|download-url)$/,
    /^\/dubbing\/jobs$/,
    /^\/dubbing\/jobs\/[a-zA-Z0-9_-]{1,128}\/(start|live-status|export-status)$/,
  ],
  apps: [
    /^\/api\/(app-authoring|sarvam-kb|scheduling|outbounds|analytics|evals)\/v1\/orgs\/[a-zA-Z0-9_-]{1,128}\/workspaces\/[a-zA-Z0-9_-]{1,128}(\/[a-zA-Z0-9_-]{1,128})*$/,
    /^\/api\/app-runtime\/orgs\/[a-zA-Z0-9_-]{1,128}\/workspaces\/[a-zA-Z0-9_-]{1,128}\/apps\/[a-zA-Z0-9_-]{1,128}\/url$/,
  ],
  managed_agents: [
    /^\/v2\/agents(\/[a-zA-Z0-9_-]{1,128}(\/schedules(\/[a-zA-Z0-9_-]{1,128})?)?)?$/,
    /^\/v1\/conversations(\/[a-zA-Z0-9_-]{1,128}(\/(messages|approvals|turns))?)?$/,
    /^\/v1\/responses$/,
    /^\/v1\/approvals\/[a-zA-Z0-9_-]{1,128}$/,
    /^\/v1\/crons(\/[a-zA-Z0-9_-]{1,128}(\/(trigger|pause|resume))?)?$/,
  ],
};

const SAFE_PATH_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function sanitizeSarvamPathId(rawId: string, label = 'ID'): string {
  const trimmed = rawId.trim();
  if (!SAFE_PATH_ID_RE.test(trimmed)) {
    throw new Error(`Invalid Sarvam ${label} format.`);
  }
  return trimmed;
}

/**
 * Validates any Sarvam service URL against its exact host group and allowed path pattern.
 * Query strings are allowed strictly on read endpoints when explicitly opted in.
 */
export function parseAndValidateSarvamServiceUrl(
  rawUrl: string,
  hostGroup: SarvamHostGroup,
  options: { allowQuery?: boolean } = {}
): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl !== rawUrl.trim()) {
    throw new Error('Sarvam service URL must be a non-empty trimmed string.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Sarvam service URL is malformed.');
  }
  if (parsed.protocol !== SARVAM_ALLOWED_PROTOCOL) {
    throw new Error(`Sarvam service URL must use HTTPS, got "${parsed.protocol}".`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Sarvam service URL must not include embedded credentials.');
  }
  if (parsed.port !== '') {
    throw new Error(`Sarvam service URL must not specify a non-default port, got "${parsed.port}".`);
  }
  const expectedHost = HOST_GROUP_ALLOWLIST[hostGroup];
  if (parsed.hostname !== expectedHost) {
    throw new Error(`Sarvam service hostname must strictly equal "${expectedHost}".`);
  }
  if (parsed.hash !== '') {
    throw new Error('Sarvam service URL must not include fragments.');
  }
  if (!options.allowQuery && parsed.search !== '') {
    throw new Error('Sarvam service URL must not include unexpected query strings.');
  }
  if (parsed.pathname.includes('..') || parsed.pathname.includes('//')) {
    throw new Error('Sarvam service URL path must not contain traversal segments.');
  }
  const patterns = SARVAM_SERVICE_PATH_PATTERNS[hostGroup];
  if (!patterns.some((re) => re.test(parsed.pathname))) {
    throw new Error(`Unexpected Sarvam ${hostGroup} endpoint path: "${parsed.pathname}".`);
  }
  return parsed;
}

export function isTrustedSarvamServiceUrl(
  rawUrl: string,
  hostGroup: SarvamHostGroup,
  options: { allowQuery?: boolean } = {}
): boolean {
  try {
    parseAndValidateSarvamServiceUrl(rawUrl, hostGroup, options);
    return true;
  } catch {
    return false;
  }
}

export function buildDocAiJobUrl(
  jobId: string,
  suffix: 'status' | 'results' | 'download-url'
): string {
  const safeId = sanitizeSarvamPathId(jobId, 'jobId');
  return parseAndValidateSarvamServiceUrl(
    `${SARVAM_ALLOWED_ORIGIN}/doc-ai/v1/job/${safeId}/${suffix}`,
    'api'
  ).href;
}

export function buildDubbingJobUrl(
  jobId: string,
  suffix: 'start' | 'live-status' | 'export-status'
): string {
  const safeId = sanitizeSarvamPathId(jobId, 'jobId');
  return parseAndValidateSarvamServiceUrl(
    `${SARVAM_ALLOWED_ORIGIN}/dubbing/jobs/${safeId}/${suffix}`,
    'api'
  ).href;
}

export function buildVoiceAgentsUrl(
  service: 'app-authoring' | 'sarvam-kb' | 'scheduling' | 'outbounds' | 'analytics' | 'evals',
  orgId: string,
  workspaceId: string,
  resourcePath = ''
): string {
  const safeOrg = sanitizeSarvamPathId(orgId, 'orgId');
  const safeWorkspace = sanitizeSarvamPathId(workspaceId, 'workspaceId');
  const trimmedResource = resourcePath.replace(/^\/+/, '');
  if (trimmedResource) {
    for (const seg of trimmedResource.split('/')) {
      sanitizeSarvamPathId(seg, 'resource');
    }
  }
  const full = `${SARVAM_APPS_ORIGIN}/api/${service}/v1/orgs/${safeOrg}/workspaces/${safeWorkspace}${
    trimmedResource ? `/${trimmedResource}` : ''
  }`;
  return parseAndValidateSarvamServiceUrl(full, 'apps').href;
}

/**
 * Builds the official Sarvam Voice Agents runtime signed-WebSocket URL endpoint
 * used by `@sarvam/voice-agents-sdk` (`GET /api/app-runtime/orgs/{org}/workspaces/{ws}/apps/{app}/url`).
 */
export function buildVoiceAgentRuntimeUrl(
  orgId: string,
  workspaceId: string,
  appId: string,
  params?: { interactionType?: 'call' | 'text'; version?: number }
): string {
  const safeOrg = sanitizeSarvamPathId(orgId, 'orgId');
  const safeWorkspace = sanitizeSarvamPathId(workspaceId, 'workspaceId');
  const safeApp = sanitizeSarvamPathId(appId, 'appId');
  const qs = new URLSearchParams();
  if (params?.interactionType === 'call' || params?.interactionType === 'text') {
    qs.set('interaction_type', params.interactionType);
  }
  if (typeof params?.version === 'number' && Number.isInteger(params.version) && params.version > 0) {
    qs.set('version', String(params.version));
  }
  const suffix = qs.toString();
  const full = `${SARVAM_APPS_ORIGIN}/api/app-runtime/orgs/${safeOrg}/workspaces/${safeWorkspace}/apps/${safeApp}/url${
    suffix ? `?${suffix}` : ''
  }`;
  return parseAndValidateSarvamServiceUrl(full, 'apps', { allowQuery: Boolean(suffix) }).href;
}

/**
 * Validates a signed WebSocket URL returned by the Voice Agents runtime endpoint.
 * Rejects non-WSS protocols, embedded credentials, non-default ports, and non-Sarvam hosts.
 */
export function validateSarvamVoiceWsUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl !== rawUrl.trim()) {
    throw new Error('Signed Voice Agent WebSocket URL must be a non-empty trimmed string.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Signed Voice Agent WebSocket URL is malformed.');
  }
  if (parsed.protocol !== 'wss:') {
    throw new Error(`Signed Voice Agent WebSocket URL must use WSS protocol, got "${parsed.protocol}".`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Signed Voice Agent WebSocket URL must not contain embedded credentials.');
  }
  if (parsed.port !== '') {
    throw new Error(`Signed Voice Agent WebSocket URL must use default port, got "${parsed.port}".`);
  }
  if (parsed.hash !== '') {
    throw new Error('Signed Voice Agent WebSocket URL must not contain fragments.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'apps.sarvam.ai' && host !== 'api.sarvam.ai' && !host.endsWith('.sarvam.ai')) {
    throw new Error(`Unexpected Voice Agent WebSocket hostname: "${host}".`);
  }
  return parsed;
}

export function buildManagedAgentUrl(
  path: string,
  options: { allowQuery?: boolean } = {}
): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return parseAndValidateSarvamServiceUrl(
    `${SARVAM_MANAGED_AGENTS_ORIGIN}${normalized}`,
    'managed_agents',
    options
  ).href;
}


/**
 * Separate validator exclusively for pre-signed upload/download URLs returned by Sarvam APIs
 * (such as Document AI and Dubbing). NEVER use this for API calls carrying Sarvam credentials,
 * and NEVER weaken parseAndValidateSarvamUrl.
 */
const TRUSTED_SIGNED_HOST_EXACT = new Set<string>([
  'storage.googleapis.com',
  'api.sarvam.ai',
]);

const TRUSTED_SIGNED_HOST_SUFFIXES = [
  '.blob.core.windows.net',
  '.amazonaws.com',
  '.sarvam.ai',
] as const;

const IPV4_LITERAL_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

export function validateSarvamSignedTransferUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl !== rawUrl.trim()) {
    throw new Error('Signed transfer URL must be a non-empty trimmed string.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Signed transfer URL is malformed.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Signed transfer URL must use HTTPS.');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('Signed transfer URL must not contain embedded credentials.');
  }
  if (parsed.port !== '') {
    throw new Error('Signed transfer URL must use the default HTTPS port.');
  }
  if (parsed.hash !== '') {
    throw new Error('Signed transfer URL must not contain fragments.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes(':') ||
    IPV4_LITERAL_RE.test(host)
  ) {
    throw new Error('Signed transfer URL hostname is not permitted.');
  }

  const matchesExact = TRUSTED_SIGNED_HOST_EXACT.has(host);
  const matchesSuffix = TRUSTED_SIGNED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
  if (!matchesExact && !matchesSuffix) {
    throw new Error(`Signed transfer URL hostname "${host}" is not on the trusted storage allowlist.`);
  }

  return parsed;
}

export function isTrustedSignedTransferUrl(rawUrl: string): boolean {
  try {
    validateSarvamSignedTransferUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

