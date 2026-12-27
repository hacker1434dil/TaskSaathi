import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  rateLimit,
  type AugmentedRequest,
  type RateLimitExceededEventHandler,
} from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { z } from 'zod';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  ALLOWED_AUDIO_MIMES,
  MAX_AUDIO_BYTES,
  normalizeMimeType,
  sanitizeUploadFilename,
  validateAudioUpload,
} from './src/lib/audioValidation.ts';
import {
  getValidatedSarvamEndpoint,
  sanitizeSarvamPathId,
  type SarvamEndpointKey,
} from './src/lib/sarvamConfig.ts';
import { SARVAM_PRODUCT_REGISTRY } from './server/sarvam/registry.ts';
import {
  getIntegrationHealthReport,
  recordVerificationError,
  recordVerificationSuccess,
} from './server/sarvam/health.ts';
import {
  getSarvamApiKey,
  isSarvamApiKeyConfigured,
} from './server/sarvam/env.ts';
import {
  mapHttpStatusToCategory,
  peekSafeErrorHint,
  SarvamApiError,
} from './server/sarvam/httpClient.ts';
import {
  checkAndConsumeQuota,
  getUserUsageSnapshot,
} from './server/sarvam/quota.ts';
import type { SarvamProductId, SarvamQuotaTier } from './server/sarvam/types.ts';
import { dictateWithSarvam } from './server/sarvam/services/speechService.ts';
import {
  createDecision,
  createEmbeddings,
} from './server/sarvam/services/tokenFactoryService.ts';
import { translateText } from './server/sarvam/services/translateService.ts';
import {
  createDocAiJob,
  getDocAiDownloadUrl,
  getDocAiJobResults,
  getDocAiJobStatus,
} from './server/sarvam/services/documentAiService.ts';
import {
  getVoiceAgentAnalytics,
  getVoiceAgentSessionConfig,
  getVoiceAgentsConfigSummary,
  getVoiceAgentsFeatureStatus,
  listVoiceAgentDeployments,
  releaseVoiceAgentSessionLease,
  requestVoiceAgentSignedWsUrl,
  VOICE_AGENTS_SECURITY_ADVISORY,
} from './server/sarvam/services/voiceAgentsService.ts';
import {
  createDubbingJob,
  getDubbingExportStatus,
  getDubbingLiveStatus,
  getDubbingLiveStatusNormalized,
  startDubbingJob,
  uploadDubbingMediaForOwner,
} from './server/sarvam/services/dubbingService.ts';
import {
  computeVerifiedWeeklyStats,
  generateStudyCapsuleScript,
  synthesizeStudyCapsuleAudio,
} from './server/sarvam/services/studioService.ts';
import {
  ALLOWED_DUBBING_MIMES,
  MAX_STUDIO_MEDIA_BYTES,
  normalizeMediaMime,
  validateDubbingMediaUpload,
} from './src/lib/mediaValidation.ts';
import {
  createManagedAgentSchedule,
  createManagedAgentSession,
  getManagedAgentSessionMessages,
  getManagedAgentsConfigSummary,
  listManagedAgentApprovals,
  listManagedAgentConversations,
  listManagedAgentSchedules,
  listManagedAgents,
  resolveManagedAgentApproval,
  runManagedAgentTurn,
  triggerManagedAgentCron,
} from './server/sarvam/services/managedAgentsService.ts';
import {
  executeSafeAgentTool,
  listUserProposals,
  resolveUserProposal,
  SAFE_AGENT_TOOL_NAMES,
} from './server/sarvam/services/agentToolsService.ts';
import { validateDeploymentModeOrThrow } from './server/sarvam/deploymentMode.ts';
import { getStateStoreDiagnostics } from './server/sarvam/stateStore.ts';
import {
  embedDocumentChunks,
  embedSearchQuery,
  evaluateCandidatesWithPrism,
  extractFromDocAiJob,
  extractStructuredIntelligenceFromPages,
  generateMissionPlanFromIntelligence,
  parsePlainTextToPages,
} from './server/sarvam/services/documentIntelligenceService.ts';
import {
  chunkDocumentPages,
  rankChunksBySimilarity,
} from './src/lib/documentIntelligence.ts';
import { verifySarvamProductConnection } from './server/sarvam/services/verificationService.ts';
import { buildLanguageVerificationReport } from './src/lib/languageVerification.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Read Firebase projectId strictly for verifyIdToken (requires no IAM).
const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
let firebaseProjectId = '';
let firebaseConfigPresent = false;
try {
  if (fs.existsSync(firebaseConfigPath)) {
    const raw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
      projectId?: string;
      apiKey?: string;
      appId?: string;
      firestoreDatabaseId?: string;
    };
    const pid = raw.projectId?.trim() || '';
    const dbId = raw.firestoreDatabaseId?.trim() || '';
    firebaseConfigPresent = Boolean(
      pid &&
        pid !== 'remixed-project-id' &&
        raw.apiKey?.trim() &&
        raw.appId?.trim() &&
        dbId &&
        dbId !== 'remixed-firestore-database-id'
    );
    if (firebaseConfigPresent) {
      firebaseProjectId = pid;
    }
  }
} catch {
  console.error('Failed to read firebase-applet-config.json');
}

const adminApp = firebaseProjectId
  ? getApps().length > 0
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

const SUPPORTED_LANGUAGES = [
  'en-IN',
  'hi-IN',
  'bn-IN',
  'gu-IN',
  'kn-IN',
  'ml-IN',
  'mr-IN',
  'od-IN',
  'pa-IN',
  'ta-IN',
  'te-IN',
] as const;

const VERIFIED_BULBUL_SPEAKERS = [
  'shubh_enhi_ads',
  'ishita_enhi_companion',
  'simran_en_customer',
  'kavya_hi_conversational',
  'ishita_hi_devotional',
  'shreya_hi_news',
] as const;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AUDIO_BYTES, // 10 MB max for 30s audio clip
    files: 1,
    fields: 12,
    fieldSize: 16 * 1024, // Supports JSON context/vocabulary/keyterms up to 16 KB
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = normalizeMimeType(file.mimetype);
    if (ALLOWED_AUDIO_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      const err = new Error('Unsupported audio format. Please record in WebM, WAV, MP3, OGG, M4A, AAC, FLAC, or AMR.') as Error & { statusCode?: number; code?: string };
      err.statusCode = 415;
      err.code = 'UNSUPPORTED_AUDIO_TYPE';
      cb(err);
    }
  },
});

interface AuthedRequest extends Request {
  uid?: string;
}

function parsePositiveIntEnv(
  name: string,
  fallback: number,
  min: number,
  max: number
): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^\d+$/.test(raw)) {
    console.warn(`Invalid integer for ${name}; using default ${fallback}.`);
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    console.warn(`${name} must be between ${min} and ${max}; using default ${fallback}.`);
    return fallback;
  }
  return parsed;
}

/**
 * Parses the TRUST_PROXY env var strictly.
 * - Unset/empty: defaults to 1 (single managed reverse-proxy hop, e.g. Cloud Run / AI Studio).
 * - 'false' or '0': disables proxy trust (use direct socket IP).
 * - Integer 1..5: trusts only the rightmost N proxy hops (prevents spoofed X-Forwarded-For prefixes).
 * Never returns boolean `true` or wildcard hop trust.
 */
function parseTrustProxySetting(raw: string | undefined): number | false {
  const value = raw?.trim().toLowerCase();
  if (!value) return 1;
  if (value === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) {
    const hops = Number.parseInt(value, 10);
    if (hops >= 1 && hops <= 5) return hops;
  }
  console.warn(
    `Unsafe or invalid TRUST_PROXY value "${raw}"; falling back to 1 trusted proxy hop. Use 'false', '0', or an integer from 1 to 5.`
  );
  return 1;
}

// Configurable rate-limit thresholds.
// Defaults account for shared campus, office, and home NAT IP addresses while capping abuse.
//
// Scalability note: Both `express-rate-limit`'s default MemoryStore and `rateLimitStore` below
// are process-local in-memory stores. They enforce limits accurately for single-instance
// deployments (such as AI Studio preview or Cloud Run with max-instances=1). If scaling
// horizontally across multiple server instances, replace both stores with a shared store
// (for example, `rate-limit-redis` backed by Redis / Cloud Memorystore).
const RATE_LIMIT_WINDOW_MS = parsePositiveIntEnv('USER_RATE_LIMIT_WINDOW_MS', 60_000, 1_000, 3_600_000);
const RATE_LIMIT_MAX = parsePositiveIntEnv('USER_RATE_LIMIT_MAX', 20, 1, 1_000);
const RATE_LIMIT_MAX_BUCKETS = 2000;

const AI_IP_RATE_LIMIT_WINDOW_MS = parsePositiveIntEnv('AI_RATE_LIMIT_WINDOW_MS', 60_000, 1_000, 3_600_000);
const AI_IP_RATE_LIMIT_MAX = parsePositiveIntEnv('AI_IP_RATE_LIMIT_MAX', 120, 1, 10_000);

const VOICE_IP_RATE_LIMIT_WINDOW_MS = parsePositiveIntEnv('VOICE_RATE_LIMIT_WINDOW_MS', 60_000, 1_000, 3_600_000);
const VOICE_IP_RATE_LIMIT_MAX = parsePositiveIntEnv('VOICE_IP_RATE_LIMIT_MAX', 90, 1, 10_000);

const SPA_IP_RATE_LIMIT_WINDOW_MS = parsePositiveIntEnv('SPA_RATE_LIMIT_WINDOW_MS', 60_000, 1_000, 3_600_000);
const SPA_IP_RATE_LIMIT_MAX = parsePositiveIntEnv('SPA_IP_RATE_LIMIT_MAX', 300, 1, 50_000);

function createRateLimitHandler(message: string): RateLimitExceededEventHandler {
  return (req, res, _next, options) => {
    const info = (req as AugmentedRequest).rateLimit;
    const resetMs = info?.resetTime ? info.resetTime.getTime() - Date.now() : options.windowMs;
    const retryAfterSec = Math.max(1, Math.ceil(Math.max(0, resetMs) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: 'RATE_LIMITED',
      message,
      retryAfterSec,
    });
  };
}

// Layer 1 (pre-auth): IP-based rate limiters protect Firebase verifyIdToken(), multer uploads,
// upstream Sarvam quota, and SPA fallback file serving.
const aiIpRateLimiter = rateLimit({
  windowMs: AI_IP_RATE_LIMIT_WINDOW_MS,
  limit: AI_IP_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many AI requests from this network. Please wait a moment and try again.'
  ),
});

const voiceIpRateLimiter = rateLimit({
  windowMs: VOICE_IP_RATE_LIMIT_WINDOW_MS,
  limit: VOICE_IP_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many voice requests from this network. Please wait a moment and try again.'
  ),
});

const HEAVY_JOB_IP_RATE_LIMIT_WINDOW_MS = parsePositiveIntEnv(
  'HEAVY_JOB_RATE_LIMIT_WINDOW_MS',
  60_000,
  1_000,
  3_600_000
);
const HEAVY_JOB_IP_RATE_LIMIT_MAX = parsePositiveIntEnv(
  'HEAVY_JOB_IP_RATE_LIMIT_MAX',
  20,
  1,
  5_000
);

const heavyJobIpRateLimiter = rateLimit({
  windowMs: HEAVY_JOB_IP_RATE_LIMIT_WINDOW_MS,
  limit: HEAVY_JOB_IP_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many document or media job requests from this network. Please wait a moment and retry.'
  ),
});

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
]);

const docUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB max for Document AI uploads
    files: 1,
    fields: 10,
    fieldSize: 256,
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = normalizeMimeType(file.mimetype);
    if (ALLOWED_DOC_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      const err = new Error(
        'Unsupported document format. Allowed types: PDF, PNG, JPEG, WebP, or plain text.'
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 415;
      err.code = 'UNSUPPORTED_DOCUMENT_TYPE';
      cb(err);
    }
  },
});

const dubbingUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_STUDIO_MEDIA_BYTES,
    files: 1,
    fields: 12,
    fieldSize: 256,
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = normalizeMediaMime(file.mimetype);
    if (ALLOWED_DUBBING_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      const err = new Error(
        'Unsupported media format. Supported types: MP4, MOV, MKV, WebM, AVI, FLV, WMV, M4A, MP3, WAV.'
      ) as Error & { statusCode?: number; code?: string };
      err.statusCode = 415;
      err.code = 'UNSUPPORTED_MEDIA_TYPE';
      cb(err);
    }
  },
});

const spaRateLimiter = rateLimit({
  windowMs: SPA_IP_RATE_LIMIT_WINDOW_MS,
  limit: SPA_IP_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many page requests from this network. Please wait a moment and refresh.'
  ),
});

// Layer 2 (post-auth): Per-UID sliding-window rate limiter (default 20 AI/voice requests per minute)
// with bounded memory & periodic cleanup. Process-local in-memory store; see scalability note above.
const rateLimitStore = new Map<string, number[]>();

function pruneRateLimitStore(now = Date.now()): void {
  for (const [key, timestamps] of rateLimitStore.entries()) {
    const fresh = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (fresh.length === 0) {
      rateLimitStore.delete(key);
    } else {
      rateLimitStore.set(key, fresh);
    }
  }
  while (rateLimitStore.size > RATE_LIMIT_MAX_BUCKETS) {
    const oldestKey = rateLimitStore.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimitStore.delete(oldestKey);
  }
}

const rateLimitCleanupTimer = setInterval(() => {
  pruneRateLimitStore();
}, 5 * 60_000);
rateLimitCleanupTimer.unref?.();

function checkRateLimit(uid: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (rateLimitStore.size > 500) {
    pruneRateLimitStore(now);
  }
  const prev = rateLimitStore.get(uid) || [];
  const active = prev.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (active.length >= RATE_LIMIT_MAX) {
    rateLimitStore.set(uid, active);
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - (now - oldest)) / 1000));
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  rateLimitStore.set(uid, active);
  return { allowed: true, retryAfterSec: 0 };
}

function parseBoundedRetryAfter(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const parsed = Number(headerVal);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.min(120, Math.max(1, Math.ceil(parsed)));
}

function buildUpstreamError(status: number, serviceLabel: string, retryAfterHeader: string | null): Error {
  if (status === 429) {
    const err = new Error(`${serviceLabel} rate limit reached. Please wait a few seconds and retry.`) as Error & {
      statusCode?: number;
      code?: string;
      retryAfterSec?: number;
    };
    err.statusCode = 429;
    err.code = 'UPSTREAM_RATE_LIMIT';
    err.retryAfterSec = parseBoundedRetryAfter(retryAfterHeader) ?? 10;
    return err;
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    const err = new Error(`${serviceLabel} is temporarily unavailable. Please try again in a moment.`) as Error & {
      statusCode?: number;
      code?: string;
      retryAfterSec?: number;
    };
    err.statusCode = 503;
    err.code = 'UPSTREAM_UNAVAILABLE';
    err.retryAfterSec = parseBoundedRetryAfter(retryAfterHeader) ?? 5;
    return err;
  }
  const err = new Error(`${serviceLabel} request failed (HTTP ${status}).`) as Error & {
    statusCode?: number;
    code?: string;
  };
  err.statusCode = 502;
  err.code = 'UPSTREAM_ERROR';
  return err;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!adminApp) {
    res.status(503).json({
      error: 'AUTH_UNAVAILABLE',
      message: 'Authentication service is not initialized.',
    });
    return;
  }
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Please sign in with Google to use AI and voice features.',
    });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Missing authentication token.',
    });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(idToken);
    if (decoded.email_verified !== true) {
      res.status(403).json({
        error: 'EMAIL_NOT_VERIFIED',
        message: 'Please verify your Google email address before using AI and voice features.',
      });
      return;
    }
    req.uid = decoded.uid;
    const rate = checkRateLimit(decoded.uid);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: 'Too many AI requests in a short time. Please wait a moment and try again.',
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }
    next();
  } catch {
    res.status(401).json({
      error: 'INVALID_TOKEN',
      message: 'Your session expired. Please sign in again.',
    });
  }
}

function getSarvamKey(): string | null {
  return getSarvamApiKey() || null;
}

function sendSarvamMissing(res: Response): void {
  res.status(503).json({
    error: 'SARVAM_NOT_CONFIGURED',
    message:
      'Sarvam AI is not configured yet. Add SARVAM_API_KEY in Settings -> Secrets to enable AI planning, task breakdowns, coaching, and voice features.',
  });
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
      } catch {
        // fall through to typed error
      }
    }
    const err = new Error('Sarvam AI returned a malformed response format. Please retry.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 502;
    (err as Error & { statusCode?: number; code?: string }).code = 'INVALID_AI_JSON';
    throw err;
  }
}

const ENDPOINT_TO_PRODUCT_ID: Record<SarvamEndpointKey, SarvamProductId> = {
  chatCompletions: 'chat_105b',
  speechToText: 'stt_saaras_v4',
  textToSpeech: 'tts_bulbul_v4',
};

async function fetchSarvam(
  endpoint: SarvamEndpointKey,
  apiKey: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
): Promise<globalThis.Response> {
  // Always resolve against the fixed allowlist and verify with the built-in URL parser
  // before attaching the subscription key or issuing the request.
  const endpointUrl = getValidatedSarvamEndpoint(endpoint);
  const productId = ENDPOINT_TO_PRODUCT_ID[endpoint];
  try {
    const response = await fetch(endpointUrl, {
      ...init,
      headers: {
        ...init.headers,
        'api-subscription-key': apiKey,
      },
    });
    if (response.ok) {
      recordVerificationSuccess(productId);
    } else {
      const errorHint =
        response.status === 401 || response.status === 403 || response.status === 429
          ? await peekSafeErrorHint(response)
          : '';
      recordVerificationError(productId, mapHttpStatusToCategory(response.status, errorHint));
    }
    return response;
  } catch (err) {
    recordVerificationError(
      productId,
      err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network_error'
    );
    throw err;
  }
}

async function callSarvamChat(
  systemPrompt: string,
  userPrompt: string,
  maxTokens = 2048,
  temperature = 0.35
): Promise<string> {
  const apiKey = getSarvamKey();
  if (!apiKey) {
    const err = new Error('SARVAM_NOT_CONFIGURED');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'SARVAM_NOT_CONFIGURED';
    throw err;
  }

  const attemptFetch = async (): Promise<globalThis.Response> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35_000);
    try {
      return await fetchSarvam('chatCompletions', apiKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'sarvam-105b',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature,
          max_tokens: maxTokens,
          stream: false,
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    let response: globalThis.Response;
    try {
      response = await attemptFetch();
    } catch (err: unknown) {
      // Single retry for transient network glitches (never on abort/timeout).
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 450));
      response = await attemptFetch();
    }

    // Single retry for transient upstream 503/504 outage.
    if (response.status === 503 || response.status === 504) {
      await new Promise((resolve) => setTimeout(resolve, 450));
      response = await attemptFetch();
    }

    if (!response.ok) {
      if (response.status !== 429) {
        console.error(`Sarvam chat HTTP error: ${response.status}`);
      }
      throw buildUpstreamError(response.status, 'Sarvam AI', response.headers.get('retry-after'));
    }

    let data: { choices?: Array<{ message?: { content?: string | null } }> };
    try {
      data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
    } catch {
      const err = new Error('Sarvam AI returned an unreadable response. Please retry.');
      (err as Error & { statusCode?: number; code?: string }).statusCode = 502;
      (err as Error & { statusCode?: number; code?: string }).code = 'INVALID_AI_JSON';
      throw err;
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      const err = new Error('Sarvam AI returned an empty response. Please try again.');
      (err as Error & { statusCode?: number; code?: string }).statusCode = 502;
      (err as Error & { statusCode?: number; code?: string }).code = 'EMPTY_RESPONSE';
      throw err;
    }
    return content;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      const timeoutErr = new Error('Sarvam AI took too long to respond. Please try again.');
      (timeoutErr as Error & { statusCode?: number; code?: string }).statusCode = 504;
      (timeoutErr as Error & { statusCode?: number; code?: string }).code = 'TIMEOUT';
      throw timeoutErr;
    }
    throw err;
  }
}

function handleApiError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: err.issues[0]?.message || 'Invalid request data.',
    });
    return;
  }
  const typed = err as { statusCode?: number; code?: string; message?: string; retryAfterSec?: number };
  if (typed.code === 'SARVAM_NOT_CONFIGURED') {
    sendSarvamMissing(res);
    return;
  }
  if (typeof typed.retryAfterSec === 'number' && typed.retryAfterSec > 0) {
    res.setHeader('Retry-After', String(typed.retryAfterSec));
  }
  const status = typed.statusCode && typed.statusCode >= 400 && typed.statusCode <= 599 ? typed.statusCode : 500;
  res.status(status).json({
    error: typed.code || 'INTERNAL_ERROR',
    message: typed.message || fallbackMessage,
  });
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(total)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// ---------- Zod Schemas ----------

const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const planRequestSchema = z.object({
  naturalLanguageInput: z.string().trim().min(5, 'Please describe the tasks you want to plan.').max(2000),
  deadlines: z.string().trim().max(800).optional().default(''),
  availableStart: z.string().regex(timeRegex, 'Start time must be HH:MM'),
  availableEnd: z.string().regex(timeRegex, 'End time must be HH:MM'),
  breakMinutes: z.number().int().min(0).max(60).default(10),
  priorityNotes: z.string().trim().max(600).optional().default(''),
  preferredHours: z.string().trim().max(200).optional().default(''),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Target date must be YYYY-MM-DD').optional(),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const planSlotSchema = z.object({
  title: z.string().min(1).max(160),
  type: z.enum(['task', 'break']).default('task'),
  priority: z.enum(['high', 'medium', 'low']).default('medium'),
  estimatedMinutes: z.number().min(5).max(600),
  scheduledStart: z.string().regex(timeRegex),
  scheduledEnd: z.string().regex(timeRegex),
  steps: z.array(z.string().min(1).max(240)).max(12).default([]),
});

const planResponseSchema = z.object({
  planTitle: z.string().min(1).max(160),
  summary: z.string().min(1).max(1200),
  tasks: z.array(planSlotSchema).min(1).max(30),
});

const breakdownRequestSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1000).optional().default(''),
  deadline: z.string().trim().max(64).optional().default(''),
  estimatedMinutes: z.number().min(0).max(1440).optional().default(30),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const breakdownResponseSchema = z.object({
  steps: z.array(z.string().trim().min(2).max(200)).min(3).max(8),
});

const coachRequestSchema = z.object({
  struggle: z.string().trim().min(2, 'Tell us briefly what feels stuck.').max(600),
  feeling: z.enum(['overwhelmed', 'distracted', 'confused', 'unmotivated']),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const coachResponseSchema = z.object({
  encouragement: z.string().min(1).max(500),
  guidance: z.string().min(1).max(800),
  fiveMinuteAction: z.string().min(1).max(300),
  microSteps: z.array(z.string().min(1).max(200)).min(3).max(6),
});

const interpretCommandSchema = z.object({
  transcript: z.string().trim().min(1).max(1000),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tasks: z
    .array(
      z.object({
        id: z.string().max(128),
        title: z.string().max(160),
        status: z.enum(['pending', 'completed']),
        priority: z.enum(['high', 'medium', 'low']),
        dueDate: z.string().max(10),
        dueTime: z.string().max(5),
      })
    )
    .max(50)
    .optional()
    .default([]),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const interpretResponseSchema = z.object({
  intent: z.enum(['add_task', 'complete_task', 'view_schedule', 'check_progress', 'general']),
  spokenReply: z.string().min(1).max(600),
  requiresConfirmation: z.boolean(),
  proposedTask: z
    .object({
      title: z.string().min(1).max(160),
      category: z.enum(['Study', 'Work', 'Personal', 'Health', 'Other']).default('Other'),
      priority: z.enum(['high', 'medium', 'low']).default('medium'),
      dueDate: z.string().max(10).default(''),
      dueTime: z.string().max(5).default(''),
      estimatedMinutes: z.number().min(5).max(480).default(30),
      reminderTime: z.string().max(32).default(''),
    })
    .nullable()
    .optional(),
  targetTaskId: z.string().max(128).nullable().optional(),
  targetTaskTitle: z.string().max(160).nullable().optional(),
});

const assistantSchema = z.object({
  question: z.string().trim().min(2).max(800),
  contextSummary: z.string().trim().max(2500).optional().default(''),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const weeklySummarySchema = z.object({
  metrics: z.object({
    completedThisWeek: z.number().int().min(0),
    pendingTotal: z.number().int().min(0),
    overdueTotal: z.number().int().min(0),
    focusMinutesThisWeek: z.number().int().min(0),
    streakDays: z.number().int().min(0),
    mostProductiveDay: z.string().max(64),
    dailyBreakdown: z
      .array(
        z.object({
          day: z.string().max(20),
          completed: z.number().int().min(0),
          focusMinutes: z.number().int().min(0),
        })
      )
      .max(7),
  }),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const speakSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  language_code: z.enum(SUPPORTED_LANGUAGES),
  speaker: z.enum(VERIFIED_BULBUL_SPEAKERS).optional().default('shubh_enhi_ads'),
  pace: z.number().min(0.5).max(2.0).optional().default(1.0),
});

// Enforce non-overlapping sequential slots strictly within [availableStart, availableEnd].
function normalizeScheduleSlots(
  rawSlots: Array<z.infer<typeof planSlotSchema>>,
  availableStart: string,
  availableEnd: string
) {
  const startMin = timeToMinutes(availableStart);
  const endMin = timeToMinutes(availableEnd);
  if (endMin <= startMin) return [];

  let cursor = startMin;
  const normalized: Array<z.infer<typeof planSlotSchema> & { id: string }> = [];

  for (let i = 0; i < rawSlots.length; i++) {
    const slot = rawSlots[i];
    if (cursor >= endMin) break;

    const requestedStart = timeToMinutes(slot.scheduledStart);
    const slotStart = Number.isFinite(requestedStart) && requestedStart >= cursor && requestedStart < endMin
      ? requestedStart
      : cursor;

    const desiredDur = Math.max(5, Math.round(slot.estimatedMinutes));
    const slotEnd = Math.min(endMin, slotStart + desiredDur);
    if (slotEnd - slotStart < 5) break;

    normalized.push({
      id: `slot-${i + 1}`,
      title: slot.title.slice(0, 160),
      type: slot.type,
      priority: slot.priority,
      estimatedMinutes: slotEnd - slotStart,
      scheduledStart: minutesToTime(slotStart),
      scheduledEnd: minutesToTime(slotEnd),
      steps: slot.steps.slice(0, 12).map((s) => s.slice(0, 240)),
    });
    cursor = slotEnd;
  }

  return normalized;
}

// ---------- Express App ----------

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', parseTrustProxySetting(process.env.TRUST_PROXY));

// Security headers (iframe-safe and Google signInWithPopup compatible)
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (process.env.NODE_ENV === 'production' && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

app.use(express.json({ limit: '1mb' }));

// Health endpoint reports config & auth verifier readiness only (never secrets or fake DB connectivity).
app.get('/api/health', (_req: Request, res: Response) => {
  const persistence = getStateStoreDiagnostics();
  res.json({
    status: 'ok',
    sarvamConfigured: isSarvamApiKeyConfigured(),
    voiceAgentsFeatureEnabled: getVoiceAgentsFeatureStatus().enabled,
    firebaseConfigPresent,
    firebaseAuthVerifierReady: Boolean(adminApp),
    persistence: {
      mode: persistence.mode,
      backend: persistence.backend,
      writable: persistence.writable,
      durableAcrossRestarts: persistence.durableAcrossRestarts,
      durableAcrossInstances: persistence.durableAcrossInstances,
      cloudRunDetected: persistence.cloudRunDetected,
      requiresUpgradeForAdminSdk: persistence.requiresUpgradeForAdminSdk,
      lastErrorCode: persistence.lastErrorCode,
      stores: persistence.stores,
    },
    models: {
      llm: 'sarvam-105b',
      stt: 'saaras:v4',
      tts: 'bulbul:v4-flash',
    },
    supportedLanguages: SUPPORTED_LANGUAGES,
    verifiedSpeakers: VERIFIED_BULBUL_SPEAKERS,
  });
});

// 1. AI Daily Planner
app.post('/api/ai/plan', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = planRequestSchema.parse(req.body);
    const startMin = timeToMinutes(input.availableStart);
    const endMin = timeToMinutes(input.availableEnd);
    if (endMin < startMin + 15) {
      res.status(400).json({
        error: 'INVALID_WINDOW',
        message: 'End time must be at least 15 minutes after start time.',
      });
      return;
    }

    const totalAvailable = endMin - startMin;
    const systemPrompt = [
      'You are TaskSaathi, a practical and supportive daily productivity planner powered by Sarvam AI.',
      'Return ONLY valid JSON with no markdown fences and no extra commentary.',
      'Exact JSON shape:',
      '{',
      '  "planTitle": "concise title",',
      '  "summary": "2 sentences explaining why tasks are ordered this way",',
      '  "tasks": [',
      '    {',
      '      "title": "short task or break title",',
      '      "type": "task" or "break",',
      '      "priority": "high" or "medium" or "low",',
      '      "estimatedMinutes": number,',
      '      "scheduledStart": "HH:MM" (24-hour),',
      '      "scheduledEnd": "HH:MM" (24-hour),',
      '      "steps": ["2-5 small achievable steps for tasks, empty array for breaks"]',
      '    }',
      '  ]',
      '}',
      'Rules:',
      `- Strictly fit all slots inside ${input.availableStart} to ${input.availableEnd} (${totalAvailable} minutes total).`,
      '- Never overlap time slots.',
      '- Include short breaks between heavy blocks based on the user break preference.',
      '- Prioritize urgent deadlines and high-priority items earlier.',
      '- Break large tasks into clear, manageable steps.',
      `- Write text in the user language code context (${input.language}).`,
    ].join('\n');

    const resolvedTargetDate = input.targetDate || new Date().toISOString().slice(0, 10);

    const userPrompt = [
      `Schedule date: ${resolvedTargetDate} (interpret relative deadlines such as "today" or "tomorrow" relative to this date).`,
      `Tasks to schedule: ${input.naturalLanguageInput}`,
      input.deadlines ? `Deadlines: ${input.deadlines}` : '',
      `Available hours: ${input.availableStart} to ${input.availableEnd}`,
      `Preferred break length: ${input.breakMinutes} minutes`,
      input.priorityNotes ? `Priority notes: ${input.priorityNotes}` : '',
      input.preferredHours ? `Preferred working hours: ${input.preferredHours}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const content = await callSarvamChat(systemPrompt, userPrompt, 2400, 0.3);
    const parsedJson = extractJsonObject(content);
    const validated = planResponseSchema.parse(parsedJson);
    const normalizedSlots = normalizeScheduleSlots(validated.tasks, input.availableStart, input.availableEnd);

    if (normalizedSlots.length === 0) {
      res.status(502).json({
        error: 'INVALID_PLAN',
        message: 'The generated schedule did not fit your selected hours. Please adjust your window and retry.',
      });
      return;
    }

    res.json({
      planTitle: validated.planTitle,
      summary: validated.summary,
      targetDate: resolvedTargetDate,
      availableStart: input.availableStart,
      availableEnd: input.availableEnd,
      tasks: normalizedSlots,
    });
  } catch (err) {
    handleApiError(res, err, 'Could not generate your daily plan right now.');
  }
});

// 2. AI Task Breakdown
app.post('/api/ai/breakdown', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = breakdownRequestSchema.parse(req.body);
    const systemPrompt = [
      'You are TaskSaathi, helping users turn overwhelming tasks into 3 to 8 small, concrete, actionable steps.',
      'Return ONLY valid JSON: {"steps": ["step 1", "step 2", ...]}',
      'Rules:',
      '- Include between 3 and 8 steps based on complexity.',
      '- Each step must start with a clear action verb and be practical to execute.',
      `- Keep steps concise (under 140 characters). Respond in language context ${input.language}.`,
    ].join('\n');

    const userPrompt = [
      `Task title: ${input.title}`,
      input.description ? `Description: ${input.description}` : '',
      input.deadline ? `Deadline: ${input.deadline}` : '',
      input.estimatedMinutes ? `Estimated duration: ${input.estimatedMinutes} minutes` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const content = await callSarvamChat(systemPrompt, userPrompt, 800, 0.3);
    const parsed = breakdownResponseSchema.parse(extractJsonObject(content));
    res.json({ steps: parsed.steps });
  } catch (err) {
    handleApiError(res, err, 'Could not break down this task right now.');
  }
});

// 3. Procrastination Coach
app.post('/api/ai/coach', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = coachRequestSchema.parse(req.body);
    const systemPrompt = [
      'You are TaskSaathi, a warm, encouraging, non-judgmental productivity coach.',
      'Never shame or guilt users for delaying work or missing deadlines.',
      'Return ONLY valid JSON with this exact shape:',
      '{',
      '  "encouragement": "1-2 warm encouraging sentences",',
      '  "guidance": "practical advice tailored to how they feel",',
      '  "fiveMinuteAction": "one concrete action doable in 5 minutes right now",',
      '  "microSteps": ["3 to 6 tiny, zero-friction steps"]',
      '}',
      `Respond in language context ${input.language}.`,
    ].join('\n');

    const userPrompt = `Task I am stuck on: ${input.struggle}\nHow I feel right now: ${input.feeling}`;
    const content = await callSarvamChat(systemPrompt, userPrompt, 1000, 0.45);
    const parsed = coachResponseSchema.parse(extractJsonObject(content));
    res.json(parsed);
  } catch (err) {
    handleApiError(res, err, 'Could not reach the coaching assistant right now.');
  }
});

// 4. Voice Command Intent Interpreter
app.post('/api/ai/interpret-command', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = interpretCommandSchema.parse(req.body);
    const taskListText =
      input.tasks.length > 0
        ? input.tasks
            .map((t) => `[id=${t.id}] "${t.title}" (${t.status}, ${t.priority}, due=${t.dueDate || 'none'} ${t.dueTime || ''})`)
            .join('\n')
        : 'No tasks yet.';

    const systemPrompt = [
      'You are TaskSaathi interpreting a user voice command.',
      `Today is ${input.todayDate}.`,
      'Return ONLY valid JSON with this exact shape:',
      '{',
      '  "intent": "add_task" | "complete_task" | "view_schedule" | "check_progress" | "general",',
      '  "spokenReply": "friendly, concise reply suitable for text-to-speech",',
      '  "requiresConfirmation": true or false,',
      '  "proposedTask": { "title": "...", "category": "Study|Work|Personal|Health|Other", "priority": "high|medium|low", "dueDate": "YYYY-MM-DD or empty", "dueTime": "HH:MM or empty", "estimatedMinutes": 30, "reminderTime": "" } or null,',
      '  "targetTaskId": "matching task id or null",',
      '  "targetTaskTitle": "matching task title or null"',
      '}',
      'Rules:',
      '- Set requiresConfirmation=true for add_task and complete_task.',
      '- Convert relative dates like "tomorrow" relative to today.',
      '- Never invent a task ID that is not in the provided list.',
      `- Keep spokenReply concise and natural in ${input.language}.`,
    ].join('\n');

    const userPrompt = `Voice transcript: "${input.transcript}"\n\nExisting user tasks:\n${taskListText}`;
    const content = await callSarvamChat(systemPrompt, userPrompt, 900, 0.2);
    const parsed = interpretResponseSchema.parse(extractJsonObject(content));
    const dateKeyRe = /^\d{4}-\d{2}-\d{2}$/;
    const timeKeyRe = /^([01]\d|2[0-3]):[0-5]\d$/;
    const dateTimeKeyRe = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?Z?)?$/;

    const matchedTask = parsed.targetTaskId
      ? input.tasks.find((t) => t.id === parsed.targetTaskId) || null
      : null;

    const sanitizedProposedTask = parsed.proposedTask
      ? {
          title: parsed.proposedTask.title.trim().slice(0, 160),
          category: parsed.proposedTask.category,
          priority: parsed.proposedTask.priority,
          dueDate: dateKeyRe.test(parsed.proposedTask.dueDate.trim())
            ? parsed.proposedTask.dueDate.trim()
            : '',
          dueTime: timeKeyRe.test(parsed.proposedTask.dueTime.trim())
            ? parsed.proposedTask.dueTime.trim()
            : '',
          estimatedMinutes: Math.max(5, Math.min(480, Math.round(parsed.proposedTask.estimatedMinutes))),
          reminderTime: dateTimeKeyRe.test(parsed.proposedTask.reminderTime.trim().replace(' ', 'T'))
            ? parsed.proposedTask.reminderTime.trim().replace(' ', 'T')
            : '',
        }
      : null;

    const isConsequential = parsed.intent === 'add_task' || parsed.intent === 'complete_task';
    const safeTargetId = parsed.intent === 'complete_task' ? (matchedTask?.id ?? null) : null;
    const safeTargetTitle = parsed.intent === 'complete_task' ? (matchedTask?.title ?? null) : null;
    const safeSpokenReply =
      parsed.intent === 'complete_task' && parsed.targetTaskId && !matchedTask
        ? 'I could not find a matching task in your list. Please check the task title and try again.'
        : parsed.spokenReply;

    res.json({
      intent: parsed.intent,
      spokenReply: safeSpokenReply,
      requiresConfirmation: isConsequential ? true : parsed.requiresConfirmation,
      proposedTask: parsed.intent === 'add_task' ? sanitizedProposedTask : null,
      targetTaskId: safeTargetId,
      targetTaskTitle: safeTargetTitle,
    });
  } catch (err) {
    handleApiError(res, err, 'Could not interpret that voice command right now.');
  }
});

// 5. Ask TaskSaathi AI Assistant (Dashboard)
app.post('/api/ai/assistant', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = assistantSchema.parse(req.body);
    const systemPrompt = [
      'You are TaskSaathi, a friendly and practical daily productivity assistant.',
      'Be concise (2 to 5 sentences max), actionable, and never fabricate statistics.',
      'Use only the task summary provided if referencing counts or deadlines.',
      `Respond clearly in language context ${input.language}.`,
    ].join('\n');

    const userPrompt = [
      input.contextSummary ? `Current user task context:\n${input.contextSummary}\n` : '',
      `Question: ${input.question}`,
    ]
      .filter(Boolean)
      .join('\n');

    const reply = await callSarvamChat(systemPrompt, userPrompt, 600, 0.4);
    res.json({ reply: reply.trim() });
  } catch (err) {
    handleApiError(res, err, 'Could not get a response from TaskSaathi AI right now.');
  }
});

// 6. Weekly Productivity Summary (Insights)
app.post('/api/ai/weekly-summary', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = weeklySummarySchema.parse(req.body);
    const systemPrompt = [
      'You are TaskSaathi writing a brief, encouraging weekly productivity reflection.',
      'Use ONLY the exact metrics provided. Do NOT invent new numbers or percentages.',
      'Write 3-4 concise sentences highlighting momentum and one practical suggestion for next week.',
      `Respond in language context ${input.language}.`,
    ].join('\n');

    const m = input.metrics;
    const userPrompt = [
      `Completed tasks this week: ${m.completedThisWeek}`,
      `Pending tasks total: ${m.pendingTotal}`,
      `Overdue tasks total: ${m.overdueTotal}`,
      `Focus minutes this week: ${m.focusMinutesThisWeek}`,
      `Current streak: ${m.streakDays} days`,
      `Most productive day: ${m.mostProductiveDay}`,
      `Daily breakdown: ${m.dailyBreakdown.map((d) => `${d.day}: ${d.completed} tasks, ${d.focusMinutes}m focus`).join('; ')}`,
    ].join('\n');

    const summary = await callSarvamChat(systemPrompt, userPrompt, 450, 0.4);
    res.json({ summary: summary.trim() });
  } catch (err) {
    handleApiError(res, err, 'Could not generate your weekly summary right now.');
  }
});

// 6b. Extract Structured Missions from Captures (Notes, Syllabus, Timetable, Assignment, Voice Transcript)
const CAPTURE_SOURCE_TYPES = [
  'voice',
  'pdf',
  'notes',
  'syllabus',
  'assignment',
  'timetable',
  'project',
  'text',
] as const;

const extractMissionsSchema = z.object({
  content: z.string().trim().min(10, 'Please provide at least 10 characters to analyze.').max(12000),
  sourceType: z.enum(CAPTURE_SOURCE_TYPES).default('text'),
  sourceLabel: z.string().trim().max(120).optional().default(''),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Today date must be YYYY-MM-DD'),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
});

const extractMissionsResponseSchema = z.object({
  summary: z.string().max(800).default(''),
  candidates: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        description: z.string().max(600).optional().default(''),
        priority: z.enum(['high', 'medium', 'low']).default('medium'),
        category: z.enum(['Study', 'Work', 'Personal', 'Health', 'Other']).default('Study'),
        dueDate: z.string().max(20).optional().default(''),
        dueTime: z.string().max(20).optional().default(''),
        estimatedMinutes: z.number().finite().min(5).max(480).default(30),
        aiReason: z.string().max(240).optional().default(''),
        subtasks: z.array(z.string().max(160)).max(6).optional().default([]),
      })
    )
    .max(12)
    .default([]),
});

app.post('/api/ai/extract-missions', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = extractMissionsSchema.parse(req.body);
    const systemPrompt = [
      'You are TaskSaathi, a multilingual AI mission assistant for Indian students and young professionals.',
      `Today is ${input.todayDate}.`,
      `Source type: ${input.sourceType}${input.sourceLabel ? ` (${input.sourceLabel})` : ''}.`,
      'Extract concrete, actionable missions/tasks from the supplied text (notes, syllabus, assignment brief, timetable, project doc, or voice transcript).',
      'Return ONLY valid JSON with this exact shape:',
      '{',
      '  "summary": "1-2 concise sentences summarizing what was found",',
      '  "candidates": [',
      '    {',
      '      "title": "clear action-oriented title (<= 160 chars)",',
      '      "description": "brief context from the source",',
      '      "priority": "high" | "medium" | "low",',
      '      "category": "Study" | "Work" | "Personal" | "Health" | "Other",',
      '      "dueDate": "YYYY-MM-DD or empty string if unspecified",',
      '      "dueTime": "HH:MM (24h) or empty string if unspecified",',
      '      "estimatedMinutes": 15 to 240,',
      '      "aiReason": "concise factual reason this matters (<= 180 chars)",',
      '      "subtasks": ["0 to 4 concrete starter steps"]',
      '    }',
      '  ]',
      '}',
      'Rules:',
      '- Never invent deadlines or facts that are not supported by the source text.',
      '- Convert relative dates like "tomorrow" or "next Monday" relative to today.',
      '- Include between 1 and 10 high-value missions.',
      `- Respond in language context ${input.language}.`,
    ].join('\n');

    const userPrompt = `Source content:\n${input.content}`;
    const raw = await callSarvamChat(systemPrompt, userPrompt, 2200, 0.25);
    const parsed = extractMissionsResponseSchema.parse(extractJsonObject(raw));
    const dateKeyRe = /^\d{4}-\d{2}-\d{2}$/;
    const timeKeyRe = /^([01]\d|2[0-3]):[0-5]\d$/;

    const candidates = parsed.candidates.map((c, idx) => ({
      id: `ext-${Date.now().toString(36)}-${idx}`,
      title: c.title.trim().slice(0, 160),
      description: c.description.trim().slice(0, 600),
      priority: c.priority,
      category: c.category,
      dueDate: dateKeyRe.test(c.dueDate.trim()) ? c.dueDate.trim() : '',
      dueTime: timeKeyRe.test(c.dueTime.trim()) ? c.dueTime.trim() : '',
      estimatedMinutes: Math.max(5, Math.min(480, Math.round(c.estimatedMinutes))),
      aiReason: c.aiReason.trim().slice(0, 240),
      subtasks: c.subtasks.map((s) => s.trim().slice(0, 160)).filter(Boolean).slice(0, 6),
      suggestedStage: 'captured' as const,
    }));

    res.json({
      summary: parsed.summary.trim().slice(0, 800),
      candidates,
    });
  } catch (err) {
    handleApiError(res, err, 'Could not extract missions from that capture right now.');
  }
});

// 6c. Daily Mission Briefing (Mission Control + Focus & Recap Studio)
const missionBriefingSchema = z.object({
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Today date must be YYYY-MM-DD'),
  language: z.enum(SUPPORTED_LANGUAGES).optional().default('en-IN'),
  unprocessedCapturesCount: z.number().int().min(0).max(500).default(0),
  focusMinutesToday: z.number().int().min(0).max(1440).default(0),
  planSummary: z.string().trim().max(800).optional().default(''),
  tasks: z
    .array(
      z.object({
        id: z.string().min(1).max(120),
        title: z.string().min(1).max(160),
        priority: z.enum(['high', 'medium', 'low']),
        status: z.enum(['pending', 'completed']),
        stage: z.enum(['captured', 'reviewed', 'planned', 'in_progress', 'completed']).optional(),
        dueDate: z.string().max(20).optional().default(''),
        dueTime: z.string().max(20).optional().default(''),
        estimatedMinutes: z.number().finite().min(0).max(1440).optional().default(0),
      })
    )
    .max(40),
});

const missionBriefingResponseSchema = z.object({
  headline: z.string().max(180),
  briefing: z.string().max(900),
  focusTip: z.string().max(320),
  topThree: z
    .array(
      z.object({
        taskId: z.string().min(1).max(120),
        reason: z.string().max(220),
      })
    )
    .max(3)
    .default([]),
});

app.post('/api/ai/mission-briefing', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const input = missionBriefingSchema.parse(req.body);
    const validIds = new Set(input.tasks.filter((t) => t.status === 'pending').map((t) => t.id));
    const taskLines =
      input.tasks.length > 0
        ? input.tasks
            .map(
              (t) =>
                `[id=${t.id}] "${t.title}" | status=${t.status} | stage=${t.stage || 'reviewed'} | priority=${t.priority} | due=${t.dueDate || 'none'} ${t.dueTime || ''} | est=${t.estimatedMinutes}m`
            )
            .join('\n')
        : 'No tasks recorded yet.';

    const systemPrompt = [
      'You are TaskSaathi generating a calm, sharp daily mission briefing.',
      `Today is ${input.todayDate}.`,
      'Use ONLY the exact tasks, counts, and minutes supplied. Never invent numbers or task IDs.',
      'Return ONLY valid JSON with this exact shape:',
      '{',
      '  "headline": "concise 6-12 word mission headline for today",',
      '  "briefing": "2-3 practical sentences summarizing priorities, deadlines, and unprocessed captures",',
      '  "focusTip": "one concrete action to start right now",',
      '  "topThree": [{"taskId": "exact pending task id", "reason": "short factual reason"}]',
      '}',
      `- Respond in language context ${input.language}.`,
    ].join('\n');

    const userPrompt = [
      `Focus logged today: ${input.focusMinutesToday} minutes`,
      `Unprocessed Capture Inbox items: ${input.unprocessedCapturesCount}`,
      input.planSummary ? `Today's active plan: ${input.planSummary}` : '',
      'Tasks:',
      taskLines,
    ]
      .filter(Boolean)
      .join('\n');

    const raw = await callSarvamChat(systemPrompt, userPrompt, 750, 0.35);
    const parsed = missionBriefingResponseSchema.parse(extractJsonObject(raw));
    const safeTopThree = parsed.topThree
      .filter((item) => validIds.has(item.taskId))
      .slice(0, 3)
      .map((item) => ({ taskId: item.taskId, reason: item.reason.trim().slice(0, 220) }));

    res.json({
      headline: parsed.headline.trim().slice(0, 180),
      briefing: parsed.briefing.trim().slice(0, 900),
      focusTip: parsed.focusTip.trim().slice(0, 320),
      topThree: safeTopThree,
    });
  } catch (err) {
    handleApiError(res, err, 'Could not generate your mission briefing right now.');
  }
});

// 7. Saaras v4 Speech-to-Text
app.post(
  '/api/voice/transcribe',
  voiceIpRateLimiter,
  requireAuth,
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const multerCode = (err as { code?: string; statusCode?: number }).code;
        if (multerCode === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: 'AUDIO_TOO_LARGE',
            message: 'Audio file exceeds the 10 MB maximum size. Please record a shorter clip (max 30 seconds).',
          });
          return;
        }
        const status = (err as { statusCode?: number }).statusCode;
        const message = err instanceof Error ? err.message : 'Invalid audio upload.';
        res.status(status && status >= 400 && status <= 499 ? status : 400).json({
          error: multerCode || 'UPLOAD_ERROR',
          message,
        });
        return;
      }
      next();
    });
  },
  async (req: AuthedRequest, res: Response) => {
    const file = req.file;
    const rawDuration = req.body?.duration_seconds;
    const parsedDuration =
      typeof rawDuration === 'string' && rawDuration.trim() !== '' ? Number(rawDuration) : null;

    const validation = validateAudioUpload({
      bytes: file?.buffer,
      mimetype: file?.mimetype,
      durationSeconds: parsedDuration,
    });
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.code, message: validation.message });
      return;
    }

    const apiKey = getSarvamKey();
    if (!apiKey) {
      sendSarvamMissing(res);
      return;
    }

    const modeRaw = typeof req.body?.mode === 'string' ? req.body.mode : 'transcribe';
    const validModes = new Set(['transcribe', 'translate', 'verbatim', 'translit', 'codemix']);
    const mode = validModes.has(modeRaw) ? modeRaw : 'transcribe';
    const languageRaw = typeof req.body?.language_code === 'string' ? req.body.language_code : 'unknown';

    const formData = new FormData();
    const safeFilename = sanitizeUploadFilename(file?.originalname, validation.format);
    const blob = new Blob([new Uint8Array(file!.buffer)], { type: validation.safeMime });
    formData.append('file', blob, safeFilename);
    formData.append('model', 'saaras:v4');
    formData.append('mode', mode);
    if (languageRaw && languageRaw !== 'unknown' && (SUPPORTED_LANGUAGES as readonly string[]).includes(languageRaw)) {
      formData.append('language_code', languageRaw);
    } else {
      formData.append('language_code', 'unknown');
    }

    if (typeof req.body?.keyterms === 'string' && req.body.keyterms.trim()) {
      try {
        const parsedTerms = JSON.parse(req.body.keyterms);
        if (Array.isArray(parsedTerms)) {
          const cleanTerms = Array.from(
            new Set(
              parsedTerms
                .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
                .map((t) => t.trim().slice(0, 64))
            )
          ).slice(0, 50);
          if (cleanTerms.length > 0) {
            formData.append('keyterms', JSON.stringify(cleanTerms));
          }
        }
      } catch {
        // Ignore malformed optional keyterms JSON
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetchSarvam('speechToText', apiKey, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        if (response.status !== 429) {
          console.error(`Sarvam STT HTTP error: ${response.status}`);
        }
        const upstreamErr = buildUpstreamError(
          response.status,
          'Speech transcription',
          response.headers.get('retry-after')
        );
        handleApiError(res, upstreamErr, 'Speech transcription failed.');
        return;
      }

      const data = (await response.json()) as {
        request_id?: string;
        transcript?: string;
        language_code?: string | null;
        language_probability?: number | null;
      };

      res.json({
        requestId: data.request_id || '',
        transcript: typeof data.transcript === 'string' ? data.transcript : '',
        languageCode: data.language_code || null,
        languageProbability: typeof data.language_probability === 'number' ? data.language_probability : null,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        res.status(504).json({
          error: 'TIMEOUT',
          message: 'Audio transcription timed out. Please try a shorter clip.',
        });
        return;
      }
      console.error('Sarvam STT request exception');
      res.status(503).json({
        error: 'STT_UNAVAILABLE',
        message: 'Speech-to-text service is temporarily unreachable. Please retry shortly.',
      });
    } finally {
      clearTimeout(timeout);
    }
  }
);

// 8. Bulbul v4 Flash Text-to-Speech
app.post('/api/voice/speak', voiceIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  const apiKey = getSarvamKey();
  if (!apiKey) {
    sendSarvamMissing(res);
    return;
  }

  let input: z.infer<typeof speakSchema>;
  try {
    input = speakSchema.parse(req.body);
  } catch (err) {
    handleApiError(res, err, 'Invalid text-to-speech parameters.');
    return;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const response = await fetchSarvam('textToSpeech', apiKey, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text: input.text,
        language_code: input.language_code,
        target_language_code: input.language_code,
        model: 'bulbul:v4-flash',
        speaker: input.speaker,
        pace: input.pace,
        speech_sample_rate: 24000,
        output_audio_codec: 'wav',
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status !== 429) {
        console.error(`Sarvam TTS HTTP error: ${response.status}`);
      }
      const upstreamErr = buildUpstreamError(
        response.status,
        'Voice synthesis',
        response.headers.get('retry-after')
      );
      handleApiError(res, upstreamErr, 'Voice synthesis failed.');
      return;
    }

    const data = (await response.json()) as {
      request_id?: string;
      audios?: string[];
    };

    const audioBase64 = data?.audios?.[0];
    if (typeof audioBase64 !== 'string' || !audioBase64) {
      res.status(502).json({
        error: 'EMPTY_AUDIO',
        message: 'Sarvam text-to-speech did not return audio data.',
      });
      return;
    }

    res.json({
      requestId: data.request_id || '',
      audioBase64,
      mimeType: 'audio/wav',
      languageCode: input.language_code,
      speaker: input.speaker,
      pace: input.pace,
    });
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      res.status(504).json({
        error: 'TIMEOUT',
        message: 'Voice synthesis timed out. Try shorter text.',
      });
      return;
    }
    console.error('Sarvam TTS request exception');
    res.status(503).json({
      error: 'TTS_UNAVAILABLE',
      message: 'Voice synthesis service is temporarily unreachable. Please retry shortly.',
    });
  } finally {
    clearTimeout(timeout);
  }
});

// =====================================================================
// Sarvam AI Ecosystem Routes (Authenticated, Rate-Limited, Quota-Gated)
// =====================================================================

function enforceQuota(req: AuthedRequest, res: Response, tier: SarvamQuotaTier): boolean {
  const uid = req.uid;
  if (!uid) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
    return false;
  }
  const result = checkAndConsumeQuota(uid, tier);
  if (!result.allowed) {
    res.status(429).json({
      error: 'QUOTA_EXCEEDED',
      message: `Daily ${tier} integration quota reached (${result.snapshot.limitPerDay}/day). Try again tomorrow.`,
      quota: result.snapshot,
    });
    return false;
  }
  return true;
}

function handleSarvamEcosystemError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof SarvamApiError) {
    if (err.retryAfterSec) {
      res.setHeader('Retry-After', String(err.retryAfterSec));
    }
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      category: err.category,
    });
    return;
  }
  if (err instanceof z.ZodError) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: 'Request parameters failed validation.',
      issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }
  if (err instanceof Error && /Invalid Sarvam/i.test(err.message)) {
    res.status(400).json({
      error: 'INVALID_IDENTIFIER',
      message: err.message,
    });
    return;
  }
  res.status(500).json({
    error: 'INTEGRATION_ERROR',
    message: fallbackMessage,
  });
}

const embeddingsBodySchema = z.object({
  input: z.union([
    z.string().trim().min(1).max(8000),
    z.array(z.string().trim().min(1).max(4000)).min(1).max(32),
  ]),
  model: z.literal('embeddinggemma-2').optional(),
});

const decisionQuestionSchema = z
  .object({
    type: z.enum(['noul', 'choice', 'score']),
    instructions: z.string().trim().min(1).max(600),
    choices: z.array(z.string().trim().min(1).max(120)).min(2).max(20).optional(),
    scale: z.number().int().min(2).max(10).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.type === 'choice' && (!q.choices || q.choices.length < 2)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Choice questions require at least 2 choices.',
      });
    }
  });

const decisionsBodySchema = z.object({
  state: z.string().trim().min(1).max(8000),
  questions: z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), decisionQuestionSchema),
  model: z.literal('sarvam-prism').optional(),
});

const translateBodySchema = z.object({
  input: z.string().trim().min(1).max(2000),
  sourceLanguageCode: z.string().trim().min(2).max(16),
  targetLanguageCode: z.string().trim().min(2).max(16),
  model: z.enum(['mayura:v1', 'sarvam-translate:v1']).default('mayura:v1'),
  mode: z.enum(['formal', 'modern-colloquial', 'classic-colloquial', 'code-mixed']).optional(),
  numeralsFormat: z.enum(['international', 'native']).optional(),
  outputScript: z.enum(['fully-native', 'roman', 'spoken-form-in-native']).optional(),
});

const docAiOperationSchema = z.enum(['parse', 'extract', 'split', 'classify']);

const dubbingCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sourceLanguage: z.string().trim().min(2).max(16),
  targetLanguages: z.array(z.string().trim().min(2).max(16)).min(1).max(12),
  mediaType: z.enum(['video', 'audio']).optional(),
  exportOptions: z.array(z.enum(['video', 'audio', 'audio_vocals', 'srt', 'vtt'])).min(1).max(5).optional(),
  rightsAttested: z.literal(true),
  voiceCloning: z.literal(false).optional(),
  presetSpeaker: z.string().trim().min(1).max(64).optional(),
});

// Registry & Integration Health (read-only; makes zero upstream Sarvam API calls)
app.get('/api/integrations/sarvam/registry', aiIpRateLimiter, requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    products: SARVAM_PRODUCT_REGISTRY,
    total: SARVAM_PRODUCT_REGISTRY.length,
  });
});

app.get('/api/integrations/sarvam/health', aiIpRateLimiter, requireAuth, (req: AuthedRequest, res: Response) => {
  const report = getIntegrationHealthReport();
  const usage = req.uid ? getUserUsageSnapshot(req.uid) : [];
  res.json({
    ...report,
    usage,
  });
});

app.get('/api/integrations/sarvam/language-report', aiIpRateLimiter, requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json(buildLanguageVerificationReport());
});

const verifyProductParamsSchema = z.enum([
  'chat_105b',
  'stt_saaras_v4',
  'tts_bulbul_v4',
  'embeddings',
  'decisions_prism',
  'dictate',
  'mayura',
  'sarvam_translate',
  'document_ai',
  'voice_agents',
  'studio_dubbing',
  'managed_agents',
]);

app.post(
  '/api/integrations/sarvam/verify/:productId',
  aiIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const productId = verifyProductParamsSchema.parse(String(req.params.productId ?? ''));
      if (!enforceQuota(req, res, 'standard')) return;
      const result = await verifySarvamProductConnection(productId, req.uid);
      if (result.setupRequired) {
        res.status(400).json({
          error: 'SETUP_REQUIRED',
          message: result.probeSummary,
          ...result,
        });
        return;
      }
      res.json(result);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not verify Sarvam integration.');
    }
  }
);

// Token Factory Embeddings API
app.post('/api/integrations/sarvam/embeddings', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = embeddingsBodySchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const result = await createEmbeddings(parsed);
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not generate embeddings.');
  }
});

// Sarvam Prism Decisions API
app.post('/api/integrations/sarvam/decisions', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = decisionsBodySchema.parse(req.body);
    if (Object.keys(parsed.questions).length === 0 || Object.keys(parsed.questions).length > 16) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Provide between 1 and 16 decision questions.',
      });
      return;
    }
    if (!enforceQuota(req, res, 'standard')) return;
    const result = await createDecision(parsed);
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not evaluate decision questions.');
  }
});

// Sarvam Dictate API (shared handler for /api/voice/dictate & /api/integrations/sarvam/dictate)
const dictateUploadMiddleware = (req: AuthedRequest, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const status = (err as { statusCode?: number }).statusCode;
      const code = (err as { code?: string }).code;
      res.status(code === 'LIMIT_FILE_SIZE' ? 413 : status ?? 400).json({
        error: code || 'UPLOAD_ERROR',
        message: err instanceof Error ? err.message : 'Invalid audio upload.',
      });
      return;
    }
    next();
  });
};

const handleDictateRequest = async (req: AuthedRequest, res: Response) => {
  try {
    const file = req.file;
    const rawDuration = req.body?.duration_seconds;
    const durationSeconds =
      typeof rawDuration === 'string' && rawDuration.trim() !== '' ? Number(rawDuration) : null;
    const validation = validateAudioUpload({
      bytes: file?.buffer,
      mimetype: file?.mimetype,
      durationSeconds,
    });
    if (!validation.ok) {
      res.status(validation.status).json({ error: validation.code, message: validation.message });
      return;
    }
    if (!enforceQuota(req, res, 'media')) return;

    const rawMode = typeof req.body?.mode === 'string' ? req.body.mode : undefined;
    const mode = rawMode === 'codemix' || rawMode === 'translit' ? rawMode : undefined;
    const languageCode =
      typeof req.body?.language_code === 'string' &&
      (SUPPORTED_LANGUAGES as readonly string[]).includes(req.body.language_code)
        ? req.body.language_code
        : 'auto';
    const context = typeof req.body?.context === 'string' ? req.body.context.slice(0, 2000) : undefined;
    const contextReference =
      typeof req.body?.context_reference === 'string'
        ? req.body.context_reference.slice(0, 2000)
        : undefined;
    const style = typeof req.body?.style === 'string' ? req.body.style.slice(0, 400) : undefined;
    const outputRules =
      typeof req.body?.output_rules === 'string' ? req.body.output_rules.slice(0, 400) : undefined;

    let vocabulary: string[] | undefined;
    if (typeof req.body?.vocabulary === 'string' && req.body.vocabulary.trim()) {
      try {
        const parsedVocab = JSON.parse(req.body.vocabulary);
        if (Array.isArray(parsedVocab)) {
          vocabulary = parsedVocab
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .map((v) => v.trim().slice(0, 64))
            .slice(0, 200);
        }
      } catch {
        // Ignore malformed optional vocabulary JSON
      }
    }

    const result = await dictateWithSarvam({
      audioBytes: file!.buffer,
      filename: sanitizeUploadFilename(file?.originalname, validation.format),
      mimeType: validation.safeMime,
      languageCode,
      mode,
      context,
      contextReference,
      style,
      vocabulary,
      outputRules,
    });
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not run dictation.');
  }
};

app.post('/api/voice/dictate', voiceIpRateLimiter, requireAuth, dictateUploadMiddleware, handleDictateRequest);
app.post('/api/integrations/sarvam/dictate', voiceIpRateLimiter, requireAuth, dictateUploadMiddleware, handleDictateRequest);

// Mayura & Sarvam Translate API
app.post('/api/integrations/sarvam/translate', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = translateBodySchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const result = await translateText(parsed);
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not translate text.');
  }
});

// Document AI v1 Jobs API
app.post(
  '/api/integrations/sarvam/doc-ai/jobs',
  heavyJobIpRateLimiter,
  requireAuth,
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    docUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const status = (err as { statusCode?: number }).statusCode;
        const code = (err as { code?: string }).code;
        res.status(code === 'LIMIT_FILE_SIZE' ? 413 : status ?? 400).json({
          error: code || 'UPLOAD_ERROR',
          message: err instanceof Error ? err.message : 'Invalid document upload.',
        });
        return;
      }
      next();
    });
  },
  async (req: AuthedRequest, res: Response) => {
    try {
      const file = req.file;
      if (!file || file.buffer.length === 0) {
        res.status(400).json({
          error: 'MISSING_DOCUMENT',
          message: 'Please attach a PDF, image, or plain text document.',
        });
        return;
      }
      const operation = docAiOperationSchema.parse(req.body?.operation ?? 'parse');
      const languageCode =
        typeof req.body?.language_code === 'string' && /^[a-z]{2,3}-[A-Z]{2}$/.test(req.body.language_code)
          ? req.body.language_code
          : undefined;
      if (!enforceQuota(req, res, 'doc')) return;

      const safeFilename = path.basename(file.originalname || 'document.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
      const result = await createDocAiJob({
        operation,
        fileBytes: file.buffer,
        filename: safeFilename || 'document.pdf',
        mimeType: normalizeMimeType(file.mimetype),
        languageCode,
      });
      res.status(202).json(result);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not create Document AI job.');
    }
  }
);

app.get('/api/integrations/sarvam/doc-ai/jobs/:jobId/status', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const result = await getDocAiJobStatus(jobId);
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Document AI job status.');
  }
});

app.get('/api/integrations/sarvam/doc-ai/jobs/:jobId/results', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const [results, download] = await Promise.all([
      getDocAiJobResults(jobId),
      getDocAiDownloadUrl(jobId).catch(() => ({ jobId, downloadUrl: null, validated: false })),
    ]);
    res.json({ jobId, results, download });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Document AI results.');
  }
});

// Voice Agents Status & Optional Live Summary
app.get('/api/integrations/sarvam/voice-agents/status', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const config = getVoiceAgentsConfigSummary();
    const shouldQueryLive = req.query.live === 'true';
    if (!shouldQueryLive) {
      res.json({ config, liveChecked: false });
      return;
    }
    if (!enforceQuota(req, res, 'agent')) return;
    const [deployments, analytics] = await Promise.all([
      listVoiceAgentDeployments(),
      getVoiceAgentAnalytics().catch(() => null),
    ]);
    res.json({ config, liveChecked: true, deployments, analytics });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not check Voice Agents status.');
  }
});

// Content Studio Dubbing API
app.post('/api/integrations/sarvam/dubbing/jobs', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = dubbingCreateSchema.parse(req.body);
    if (!enforceQuota(req, res, 'media')) return;
    const created = await createDubbingJob(parsed, req.uid);
    res.status(202).json(created);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not create dubbing job.');
  }
});

app.post('/api/integrations/sarvam/dubbing/jobs/:jobId/start', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    if (!enforceQuota(req, res, 'media')) return;
    const started = await startDubbingJob(jobId, req.uid);
    res.json(started);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not start dubbing job.');
  }
});

app.get('/api/integrations/sarvam/dubbing/jobs/:jobId/status', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const status = await getDubbingLiveStatus(jobId, req.uid);
    res.json(status);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch dubbing job status.');
  }
});

app.get('/api/integrations/sarvam/dubbing/jobs/:jobId/exports', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const exports = await getDubbingExportStatus(jobId, req.uid);
    res.json(exports);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch dubbing exports.');
  }
});

// Managed Agents / CoWork API
app.get('/api/integrations/sarvam/managed-agents', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (!enforceQuota(req, res, 'agent')) return;
    const agents = await listManagedAgents();
    res.json({ agents });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not list managed agents.');
  }
});

app.get('/api/integrations/sarvam/managed-agents/conversations', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 20;
    if (!enforceQuota(req, res, 'agent')) return;
    const conversations = await listManagedAgentConversations(limit);
    res.json(conversations);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not list managed agent conversations.');
  }
});

// =====================================================================
// Document-to-Mission Intelligence Pipeline Routes
// =====================================================================

const docTypeEnumSchema = z.enum([
  'syllabus',
  'assignment',
  'timetable',
  'exam_schedule',
  'project',
  'meeting_notes',
  'study_material',
  'other',
]);

const docLanguageSchema = z.enum(SUPPORTED_LANGUAGES).default('en-IN');

const docExtractTextSchema = z.object({
  text: z.string().trim().min(10).max(24_000),
  filename: z.string().trim().min(1).max(160).default('notes.txt'),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  language: docLanguageSchema,
  hintDocType: docTypeEnumSchema.optional(),
});

const docExtractJobSchema = z.object({
  filename: z.string().trim().min(1).max(160).default('document.pdf'),
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  language: docLanguageSchema,
  hintDocType: docTypeEnumSchema.optional(),
});

const docEmbedSchema = z.object({
  items: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        text: z.string().trim().min(1).max(1500),
        pageNumber: z.number().int().min(0).max(500).default(1),
        chunkIndex: z.number().int().min(0).max(500).default(0),
      })
    )
    .min(1)
    .max(40),
});

const docSearchSchema = z.object({
  query: z.string().trim().min(2).max(500),
  topK: z.number().int().min(1).max(12).default(6),
  chunks: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        ownerId: z.string().min(1).max(128),
        sourceId: z.string().min(1).max(128),
        sourceTitle: z.string().min(1).max(160),
        sourceKind: z.enum(['document', 'task', 'note', 'mission_summary']),
        pageNumber: z.number().int().min(0).max(500),
        text: z.string().min(1).max(1500),
        embedding: z.array(z.number()).max(768),
      })
    )
    .max(300),
});

const docPrismSchema = z.object({
  todayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  workdayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  workdayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  existingTaskTitles: z.array(z.string().max(160)).max(50).default([]),
  candidates: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        title: z.string().trim().min(1).max(160),
        description: z.string().max(800).default(''),
        dueDate: z.string().max(20).default(''),
        estimatedMinutes: z.number().min(5).max(480).default(45),
        category: z.string().max(40).default('Study'),
      })
    )
    .min(1)
    .max(12),
});

const docMissionPlanSchema = z.object({
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  availableStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  availableEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  breakMinutes: z.number().int().min(0).max(60).default(10),
  language: docLanguageSchema,
  approvedTasks: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(160),
        priority: z.enum(['high', 'medium', 'low']).default('medium'),
        dueDate: z.string().max(20).default(''),
        estimatedMinutes: z.number().min(5).max(480).default(45),
        requiredAction: z.string().max(400).default(''),
        prismNote: z.string().max(300).optional(),
      })
    )
    .min(1)
    .max(25),
  semanticContext: z
    .array(
      z.object({
        sourceTitle: z.string().max(160),
        pageNumber: z.number().int().min(0).max(500),
        text: z.string().max(1500),
      })
    )
    .max(10)
    .default([]),
});

// 1. Upload document -> submits async Sarvam Document AI v1 job (or parses plain text synchronously)
app.post(
  '/api/doc-intelligence/upload',
  heavyJobIpRateLimiter,
  requireAuth,
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    docUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const status = (err as { statusCode?: number }).statusCode;
        const code = (err as { code?: string }).code;
        res.status(code === 'LIMIT_FILE_SIZE' ? 413 : status ?? 400).json({
          error: code || 'UPLOAD_ERROR',
          message: err instanceof Error ? err.message : 'Invalid document upload.',
        });
        return;
      }
      next();
    });
  },
  async (req: AuthedRequest, res: Response) => {
    try {
      const file = req.file;
      if (!file || file.buffer.length === 0) {
        res.status(400).json({
          error: 'MISSING_DOCUMENT',
          message: 'Please choose a PDF, image (PNG/JPEG/WebP), or text/markdown file.',
        });
        return;
      }

      const safeMime = normalizeMimeType(file.mimetype);
      const safeFilename =
        path.basename(file.originalname || 'document').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) ||
        'document';

      // Plain text and markdown can be parsed immediately with page markers preserved.
      if (safeMime === 'text/plain' || safeMime === 'text/markdown') {
        const rawText = file.buffer.toString('utf-8');
        const pages = parsePlainTextToPages(rawText);
        if (pages.length === 0) {
          res.status(422).json({
            error: 'EMPTY_DOCUMENT',
            message: 'The uploaded text file is empty.',
          });
          return;
        }
        res.status(200).json({
          mode: 'text_ready',
          filename: safeFilename,
          pages,
          chunks: chunkDocumentPages(pages),
        });
        return;
      }

      if (!enforceQuota(req, res, 'doc')) return;
      const operationRaw = typeof req.body?.operation === 'string' ? req.body.operation : 'parse';
      const operation = docAiOperationSchema.parse(operationRaw);
      const languageCode =
        typeof req.body?.language_code === 'string' && /^[a-z]{2,3}-[A-Z]{2}$/.test(req.body.language_code)
          ? req.body.language_code
          : 'en-IN';

      const job = await createDocAiJob({
        operation,
        fileBytes: file.buffer,
        filename: safeFilename,
        mimeType: safeMime,
        languageCode,
      });

      res.status(202).json({
        mode: 'doc_ai_job',
        jobId: job.jobId,
        status: job.status,
        operation: job.operation,
        filename: safeFilename,
      });
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not submit document for processing.');
    }
  }
);

// 2. Poll Document AI job status
app.get('/api/doc-intelligence/jobs/:jobId/status', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const status = await getDocAiJobStatus(jobId);
    res.json(status);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not check Document AI job status.');
  }
});

// 3. Extract structured mission intelligence from a completed Document AI job
app.post('/api/doc-intelligence/jobs/:jobId/extract', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const parsed = docExtractJobSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const extraction = await extractFromDocAiJob({
      jobId,
      ...parsed,
    });
    const chunks = chunkDocumentPages(extraction.pages);
    res.json({ extraction, chunks });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not extract missions from document job results.');
  }
});

// 4. Extract structured mission intelligence directly from text/markdown pages
app.post('/api/doc-intelligence/extract-text', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = docExtractTextSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const pages = parsePlainTextToPages(parsed.text);
    const extraction = await extractStructuredIntelligenceFromPages({
      pages,
      filename: parsed.filename,
      todayDate: parsed.todayDate,
      language: parsed.language,
      hintDocType: parsed.hintDocType,
    });
    const chunks = chunkDocumentPages(extraction.pages);
    res.json({ extraction, chunks });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not extract missions from the provided text.');
  }
});

// 5. Embed approved chunks via EmbeddingGemma 2 (POST /v2/embeddings)
app.post('/api/doc-intelligence/embeddings', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = docEmbedSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const { model, vectors } = await embedDocumentChunks(parsed.items);
    res.json({
      model,
      vectors,
      count: vectors.length,
    });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not generate semantic embeddings.');
  }
});

// 6. Semantic search strictly enforcing caller ownerId isolation
app.post('/api/doc-intelligence/search', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = docSearchSchema.parse(req.body);
    const callerUid = req.uid;
    if (!callerUid) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }
    if (!enforceQuota(req, res, 'standard')) return;

    // Strictly discard any chunk that does not match the authenticated caller UID.
    const ownedChunks = parsed.chunks.filter((c) => c.ownerId === callerUid);
    if (ownedChunks.length === 0) {
      res.json({ query: parsed.query, hits: [] });
      return;
    }

    const queryEmbedding = await embedSearchQuery(parsed.query);
    const hits = rankChunksBySimilarity(queryEmbedding, ownedChunks, {
      ownerId: callerUid,
      topK: parsed.topK,
      minScore: 0.1,
    });
    res.json({ query: parsed.query, hits });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not search semantic memory.');
  }
});

// 7. Sarvam Prism Priority Engine (POST /v2/systemone, sarvam-prism)
app.post('/api/doc-intelligence/prism-evaluate', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = docPrismSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const evaluations = await evaluateCandidatesWithPrism(parsed);
    res.json({ evaluations });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not run Prism priority evaluation.');
  }
});

// 8. Sarvam 105B Mission Plan Generation (capped strictly to available working hours)
app.post('/api/doc-intelligence/generate-plan', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = docMissionPlanSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;
    const plan = await generateMissionPlanFromIntelligence(parsed);
    res.json({ plan });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not generate mission plan.');
  }
});

// =====================================================================
// Talk Mode (Voice Agents), Safe Task Tools & Mission Operator Routes
// =====================================================================

const safeAgentToolExecuteSchema = z.object({
  toolName: z.enum([
    'getTodayTasks',
    'getUpcomingDeadlines',
    'searchUserDocuments',
    'generateDailyPlan',
    'createTaskDraft',
    'proposeScheduleChange',
    'getProgressSummary',
  ]),
  args: z.record(z.string(), z.unknown()).optional().default({}),
  context: z.unknown().optional(),
});

const proposalResolveSchema = z.object({
  decision: z.enum(['approve', 'reject']),
});

const operatorCreateSessionSchema = z.object({
  title: z.string().trim().min(2).max(140).optional().default('Mission Operator Session'),
  workflow: z
    .enum(['weekly_review', 'conflict_audit', 'two_hour_triage', 'doc_to_week', 'custom'])
    .optional()
    .default('weekly_review'),
});

const operatorTurnSchema = z.object({
  prompt: z.string().trim().min(2).max(4000),
  context: z.unknown().optional(),
});

const operatorApprovalResolveSchema = z.object({
  decision: z.enum(['approve', 'edit', 'deny']),
  editedArguments: z.record(z.string(), z.unknown()).optional(),
});

const operatorScheduleCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  cronExpression: z.string().trim().min(5).max(80),
  timezone: z.string().trim().min(2).max(64).default('Asia/Kolkata'),
  promptTemplate: z.string().trim().min(5).max(2000),
  overlapPolicy: z.enum(['skip', 'buffer_one', 'allow']).default('skip'),
  maxRuntimeSec: z.number().int().min(30).max(1800).default(300),
});

// Voice Agents config (never exposes SARVAM_API_KEY)
app.get('/api/agents/voice/status', aiIpRateLimiter, requireAuth, (_req: AuthedRequest, res: Response) => {
  const health = getVoiceAgentsConfigSummary();
  const session = getVoiceAgentSessionConfig();
  res.json({
    ...session,
    orgConfigured: health.orgConfigured,
    workspaceConfigured: health.workspaceConfigured,
    agentIdConfigured: health.agentIdConfigured,
    apiKeyConfigured: Boolean(health.apiKeyConfigured),
  });
});

// Server-side proxy for @sarvam/voice-agents-sdk signed WebSocket URL request
app.get(
  '/api/agents/voice/runtime/orgs/:orgId/workspaces/:workspaceId/apps/:appId/url',
  aiIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!enforceQuota(req, res, 'agent')) return;
      const orgId = sanitizeSarvamPathId(String(req.params.orgId ?? ''), 'orgId');
      const workspaceId = sanitizeSarvamPathId(String(req.params.workspaceId ?? ''), 'workspaceId');
      const appId = sanitizeSarvamPathId(String(req.params.appId ?? ''), 'appId');
      const interactionTypeRaw = req.query.interaction_type;
      const interactionType =
        interactionTypeRaw === 'call' || interactionTypeRaw === 'text'
          ? interactionTypeRaw
          : undefined;
      const versionNum = typeof req.query.version === 'string' ? Number(req.query.version) : undefined;
      const version =
        versionNum !== undefined && Number.isInteger(versionNum) && versionNum > 0
          ? versionNum
          : undefined;

      const signed = await requestVoiceAgentSignedWsUrl({
        orgId,
        workspaceId,
        appId,
        ownerUid: req.uid,
        interactionType,
        version,
      });
      res.json(signed);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not initialize live voice agent session.');
    }
  }
);

// Release the authenticated user's own active Voice Agent session lease on hangup/timeout
app.post('/api/agents/voice/session/end', aiIpRateLimiter, requireAuth, (req: AuthedRequest, res: Response) => {
  if (req.uid) {
    releaseVoiceAgentSessionLease(req.uid);
  }
  res.json({ ok: true });
});

// Safe Task Actions tool registry & authenticated executor
app.get('/api/agents/tools', aiIpRateLimiter, requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json({
    tools: SAFE_AGENT_TOOL_NAMES,
    policies: {
      getTodayTasks: 'read_only',
      getUpcomingDeadlines: 'read_only',
      searchUserDocuments: 'read_only',
      getProgressSummary: 'read_only',
      generateDailyPlan: 'requires_confirmation',
      createTaskDraft: 'requires_confirmation',
      proposeScheduleChange: 'requires_confirmation',
    },
  });
});

app.post('/api/agents/tools/execute', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.uid;
    if (!uid) {
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
      return;
    }
    const parsed = safeAgentToolExecuteSchema.parse(req.body);
    if (parsed.toolName === 'generateDailyPlan' && !enforceQuota(req, res, 'standard')) return;

    const result = await executeSafeAgentTool({
      authenticatedUid: uid,
      toolName: parsed.toolName,
      rawArgs: parsed.args,
      rawContext: parsed.context,
    });
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not execute requested assistant tool.');
  }
});

app.get('/api/agents/proposals', aiIpRateLimiter, requireAuth, (req: AuthedRequest, res: Response) => {
  const uid = req.uid;
  if (!uid) {
    res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
    return;
  }
  res.json({ proposals: listUserProposals(uid) });
});

app.post(
  '/api/agents/proposals/:proposalId/resolve',
  aiIpRateLimiter,
  requireAuth,
  (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.uid;
      if (!uid) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
        return;
      }
      const proposalId = sanitizeSarvamPathId(String(req.params.proposalId ?? ''), 'proposalId');
      const parsed = proposalResolveSchema.parse(req.body);
      const updated = resolveUserProposal({
        authenticatedUid: uid,
        proposalId,
        decision: parsed.decision,
      });
      res.json({ proposal: updated });
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not resolve action proposal.');
    }
  }
);

// Managed Agents / CoWork Mission Operator routes
app.get('/api/agents/operator/status', aiIpRateLimiter, requireAuth, (_req: AuthedRequest, res: Response) => {
  res.json(getManagedAgentsConfigSummary());
});

app.get('/api/agents/operator/sessions', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (!enforceQuota(req, res, 'agent')) return;
    const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 20;
    const limit = Number.isFinite(limitRaw) ? limitRaw : 20;
    const data = await listManagedAgentConversations(limit);
    res.json(data);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Mission Operator sessions.');
  }
});

app.post('/api/agents/operator/sessions', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const uid = req.uid;
    if (!uid) {
      res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
      return;
    }
    if (!enforceQuota(req, res, 'agent')) return;
    const parsed = operatorCreateSessionSchema.parse(req.body ?? {});
    const session = await createManagedAgentSession({
      ownerId: uid,
      title: parsed.title,
      workflow: parsed.workflow,
    });
    res.status(201).json(session);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not create Mission Operator session.');
  }
});

app.get(
  '/api/agents/operator/sessions/:conversationId',
  aiIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const conversationId = sanitizeSarvamPathId(String(req.params.conversationId ?? ''), 'conversationId');
      const [messages, approvals] = await Promise.all([
        getManagedAgentSessionMessages(conversationId),
        listManagedAgentApprovals(conversationId).catch(() => ({ approvals: [] })),
      ]);
      res.json({ conversationId, messages, approvals });
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not fetch Mission Operator session details.');
    }
  }
);

app.post(
  '/api/agents/operator/sessions/:conversationId/turns',
  aiIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.uid;
      if (!uid) {
        res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Authentication required.' });
        return;
      }
      if (!enforceQuota(req, res, 'agent')) return;
      const conversationId = sanitizeSarvamPathId(String(req.params.conversationId ?? ''), 'conversationId');
      const parsed = operatorTurnSchema.parse(req.body);

      // Build read-only snapshot using safe authenticated tools so the agent never sees foreign data
      const [todayRes, deadlinesRes, progressRes] = await Promise.all([
        executeSafeAgentTool({
          authenticatedUid: uid,
          toolName: 'getTodayTasks',
          rawContext: parsed.context,
        }),
        executeSafeAgentTool({
          authenticatedUid: uid,
          toolName: 'getUpcomingDeadlines',
          rawContext: parsed.context,
        }),
        executeSafeAgentTool({
          authenticatedUid: uid,
          toolName: 'getProgressSummary',
          rawContext: parsed.context,
        }),
      ]);

      const scopedSummary = [
        todayRes.summary,
        deadlinesRes.summary,
        progressRes.summary,
        `Today tasks: ${JSON.stringify((todayRes.data.tasks as unknown[]) ?? []).slice(0, 1800)}`,
        `Upcoming deadlines: ${JSON.stringify((deadlinesRes.data.deadlines as unknown[]) ?? []).slice(0, 1800)}`,
      ].join('\n');

      const turn = await runManagedAgentTurn({
        ownerId: uid,
        conversationId,
        prompt: parsed.prompt,
        scopedSummary,
      });
      res.json(turn);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not execute Mission Operator turn.');
    }
  }
);

app.post(
  '/api/agents/operator/approvals/:approvalId',
  aiIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!enforceQuota(req, res, 'agent')) return;
      const approvalId = sanitizeSarvamPathId(String(req.params.approvalId ?? ''), 'approvalId');
      const parsed = operatorApprovalResolveSchema.parse(req.body);
      const updated = await resolveManagedAgentApproval({
        approvalId,
        decision: parsed.decision,
        editedArguments: parsed.editedArguments,
      });
      res.json(updated);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not resolve Mission Operator approval.');
    }
  }
);

app.get('/api/agents/operator/schedules', aiIpRateLimiter, requireAuth, async (_req: AuthedRequest, res: Response) => {
  try {
    const schedules = await listManagedAgentSchedules();
    res.json(schedules);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Mission Operator schedules.');
  }
});

app.post('/api/agents/operator/schedules', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    if (!enforceQuota(req, res, 'agent')) return;
    const parsed = operatorScheduleCreateSchema.parse(req.body);
    const created = await createManagedAgentSchedule(parsed);
    res.status(201).json(created);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not create Mission Operator schedule.');
  }
});

app.post(
  '/api/agents/operator/schedules/:cronId/trigger',
  heavyJobIpRateLimiter,
  requireAuth,
  async (req: AuthedRequest, res: Response) => {
    try {
      if (!enforceQuota(req, res, 'agent')) return;
      const cronId = sanitizeSarvamPathId(String(req.params.cronId ?? ''), 'cronId');
      const result = await triggerManagedAgentCron(cronId);
      res.json(result);
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not trigger Mission Operator schedule.');
    }
  }
);

// =====================================================================
// Study Capsule & Progress Studio API (`/api/studio/*`)
// =====================================================================

const studioCapsuleScriptSchema = z.object({
  sourceKind: z.enum(['topic', 'mission', 'document', 'weekly_story']),
  sourceTitle: z.string().trim().min(1).max(160),
  sourceContext: z.string().trim().max(4000).default(''),
  language: z.enum(SUPPORTED_LANGUAGES).default('en-IN'),
  tone: z.enum(['concise', 'storytelling', 'exam_revision']).optional(),
  tasks: z
    .array(
      z.object({
        id: z.string().max(128),
        title: z.string().max(160),
        status: z.enum(['pending', 'completed']),
        category: z.enum(['Study', 'Work', 'Personal', 'Health', 'Other']),
        dueDate: z.string().max(16).default(''),
        dueTime: z.string().max(8).default(''),
        completedDateKey: z.string().max(16).default(''),
      })
    )
    .max(250)
    .optional(),
  focusSessions: z
    .array(
      z.object({
        mode: z.enum(['focus', 'short_break', 'long_break']),
        completedMinutes: z.number().min(0).max(180),
        dateKey: z.string().max(16),
      })
    )
    .max(300)
    .optional(),
  documentsCount: z.number().int().min(0).max(500).optional(),
});

const studioCapsuleAudioSchema = z.object({
  scriptText: z.string().trim().min(1).max(4000),
  language: z.enum(SUPPORTED_LANGUAGES).default('en-IN'),
  speaker: z.enum([
    'shubh_enhi_ads',
    'ishita_enhi_companion',
    'simran_en_customer',
    'kavya_hi_conversational',
    'ishita_hi_devotional',
    'shreya_hi_news',
  ]).default('shubh_enhi_ads'),
  pace: z.number().min(0.5).max(2.0).optional(),
});

const dubbingUploadMiddleware = (req: AuthedRequest, res: Response, next: NextFunction) => {
  dubbingUpload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const status = (err as { statusCode?: number }).statusCode;
      const code = (err as { code?: string }).code;
      res.status(code === 'LIMIT_FILE_SIZE' ? 413 : status ?? 400).json({
        error: code || 'UPLOAD_ERROR',
        message: err instanceof Error ? err.message : 'Invalid media upload.',
      });
      return;
    }
    next();
  });
};

app.post('/api/studio/capsules/script', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = studioCapsuleScriptSchema.parse(req.body);
    if (!enforceQuota(req, res, 'standard')) return;

    const weeklyStats =
      parsed.sourceKind === 'weekly_story'
        ? computeVerifiedWeeklyStats({
            tasks: parsed.tasks ?? [],
            focusSessions: parsed.focusSessions ?? [],
            documentsCount: parsed.documentsCount ?? 0,
          })
        : undefined;

    if (parsed.sourceKind !== 'weekly_story' && !parsed.sourceContext.trim()) {
      res.status(400).json({
        error: 'MISSING_CONTEXT',
        message: 'Provide a topic description, mission note, or document summary to generate a script.',
      });
      return;
    }

    const result = await generateStudyCapsuleScript({
      sourceKind: parsed.sourceKind,
      sourceTitle: parsed.sourceTitle,
      sourceContext: parsed.sourceContext,
      language: parsed.language,
      tone: parsed.tone,
      weeklyStats,
    });

    res.json({
      ...result,
      weeklyStats: weeklyStats ?? null,
    });
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not generate Study Capsule script.');
  }
});

app.post('/api/studio/capsules/audio', voiceIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = studioCapsuleAudioSchema.parse(req.body);
    if (!enforceQuota(req, res, 'media')) return;
    const result = await synthesizeStudyCapsuleAudio(parsed);
    res.json(result);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not synthesize Study Capsule narration audio.');
  }
});

app.post('/api/studio/dubbing/jobs', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const parsed = dubbingCreateSchema.parse(req.body);
    if (!enforceQuota(req, res, 'media')) return;
    const created = await createDubbingJob(parsed, req.uid);
    res.status(202).json(created);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not create Content Studio dubbing job.');
  }
});

app.post(
  '/api/studio/dubbing/jobs/:jobId/upload',
  heavyJobIpRateLimiter,
  requireAuth,
  dubbingUploadMiddleware,
  async (req: AuthedRequest, res: Response) => {
    try {
      const uid = req.uid;
      if (!uid) {
        res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required.' });
        return;
      }
      const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
      if (req.body?.rightsAttested !== 'true') {
        res.status(400).json({
          error: 'RIGHTS_ATTESTATION_REQUIRED',
          message: 'You must confirm ownership or permission to localize this media before uploading.',
        });
        return;
      }

      const file = req.file;
      const validation = validateDubbingMediaUpload({
        bytes: file?.buffer,
        mimetype: file?.mimetype,
        filename: file?.originalname,
      });
      if (!validation.ok) {
        res.status(validation.status).json({ error: validation.code, message: validation.message });
        return;
      }

      const uploaded = await uploadDubbingMediaForOwner({
        ownerId: uid,
        jobId,
        bytes: new Uint8Array(file!.buffer),
        contentType: validation.safeMime,
      });
      res.json({
        ...uploaded,
        format: validation.format,
        mediaType: validation.mediaType,
        safeFilename: validation.safeFilename,
      });
    } catch (err) {
      handleSarvamEcosystemError(res, err, 'Could not upload media to Content Studio.');
    }
  }
);

app.post('/api/studio/dubbing/jobs/:jobId/start', heavyJobIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    if (!enforceQuota(req, res, 'media')) return;
    const started = await startDubbingJob(jobId, req.uid);
    res.json(started);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not start Content Studio dubbing job.');
  }
});

app.get('/api/studio/dubbing/jobs/:jobId/status', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const status = await getDubbingLiveStatusNormalized(jobId, req.uid);
    res.json(status);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Content Studio dubbing progress.');
  }
});

app.get('/api/studio/dubbing/jobs/:jobId/exports', aiIpRateLimiter, requireAuth, async (req: AuthedRequest, res: Response) => {
  try {
    const jobId = sanitizeSarvamPathId(String(req.params.jobId ?? ''), 'jobId');
    const exports = await getDubbingExportStatus(jobId, req.uid);
    res.json(exports);
  } catch (err) {
    handleSarvamEcosystemError(res, err, 'Could not fetch Content Studio dubbing deliverables.');
  }
});

// Handle malformed JSON request bodies cleanly
app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'INVALID_JSON', message: 'Request body must be valid JSON.' });
    return;
  }
  next(err);
});

// Unknown API routes return clean JSON 404
app.use('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found.' });
});

async function startServer() {
  const deployment = validateDeploymentModeOrThrow();
  if (deployment.cloudRunDetected && deployment.mode === 'demo') {
    console.warn(
      '[persistence] Cloud Run detected in DEMO MODE: local `.data/` files are ephemeral across restarts/instances. Do not treat them as permanent storage.'
    );
  }

  const distCandidates = [
    path.resolve(__dirname, 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  const distPath =
    distCandidates.find((dir) => fs.existsSync(path.resolve(dir, 'index.html'))) || distCandidates[0];
  const hasDistBuild = fs.existsSync(path.resolve(distPath, 'index.html'));
  const isCloudRun = Boolean(process.env.K_SERVICE || process.env.K_REVISION);
  const isExplicitDev = process.env.NODE_ENV === 'development';
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (!isExplicitDev && (isCloudRun || hasDistBuild));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    if (!hasDistBuild) {
      throw new Error(
        `Production build missing at dist/index.html (checked: ${distCandidates.join(', ')}). Run "npm run build" before starting in production.`
      );
    }
    app.use(express.static(distPath));
    app.get('*', spaRateLimiter, (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const rawPort = process.env.PORT?.trim();
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : NaN;
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;

  const server = app.listen(port, '0.0.0.0', () => {
    const mode = isProd ? `static (${distPath})` : 'vite-dev';
    console.log(
      `TaskSaathi server listening on http://0.0.0.0:${port} (NODE_ENV=${process.env.NODE_ENV || 'unset'}, mode=${mode})`
    );
    const voiceFeature = getVoiceAgentsFeatureStatus();
    if (!voiceFeature.enabled) {
      console.log(
        `Voice Agents live runtime is disabled (${VOICE_AGENTS_SECURITY_ADVISORY} mitigation). Set VOICE_AGENTS_ENABLED=true only if you explicitly accept the upstream optional-dependency risk.`
      );
    } else if (process.env.TASKSAATHI_DEPLOYMENT_MODE?.trim().toLowerCase() === 'production' && voiceFeature.explicitOverride === 'true') {
      console.warn(
        `[SECURITY WARNING] VOICE_AGENTS_ENABLED=true overrides the production default while upstream advisory ${VOICE_AGENTS_SECURITY_ADVISORY} remains unpatched in optional dependency speaker@0.5.5.`
      );
    }
  });

  server.on('error', (err) => {
    console.error(`TaskSaathi server failed to listen on 0.0.0.0:${port}:`, err);
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down server...`);
    clearInterval(rateLimitCleanupTimer);
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start TaskSaathi server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
