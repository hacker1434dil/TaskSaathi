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
  type SarvamEndpointKey,
} from './src/lib/sarvamConfig.ts';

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
  'simran_en_customer',
  'kavya_hi_conversational',
  'ishita_hi_devotional',
] as const;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_AUDIO_BYTES, // 10 MB max for 30s audio clip
    files: 1,
    fields: 10,
    fieldSize: 64,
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
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key || key === 'MY_SARVAM_API_KEY') return null;
  return key;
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

async function fetchSarvam(
  endpoint: SarvamEndpointKey,
  apiKey: string,
  init: Omit<RequestInit, 'headers'> & { headers?: Record<string, string> }
): Promise<globalThis.Response> {
  // Always resolve against the fixed allowlist and verify with the built-in URL parser
  // before attaching the subscription key or issuing the request.
  const endpointUrl = getValidatedSarvamEndpoint(endpoint);
  return fetch(endpointUrl, {
    ...init,
    headers: {
      ...init.headers,
      'api-subscription-key': apiKey,
    },
  });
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
  res.json({
    status: 'ok',
    sarvamConfigured: Boolean(getSarvamKey()),
    firebaseConfigPresent,
    firebaseAuthVerifierReady: Boolean(adminApp),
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
        model: 'bulbul:v4-flash',
        speaker: input.speaker,
        speech_sample_rate: 22050,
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
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (!fs.existsSync(path.resolve(distPath, 'index.html'))) {
      throw new Error('Production build missing at dist/index.html. Run "npm run build" before starting in production.');
    }
    app.use(express.static(distPath));
    app.get('*', spaRateLimiter, (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`TaskSaathi server running on http://localhost:${port}`);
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
