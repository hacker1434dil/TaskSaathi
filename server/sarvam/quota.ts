import crypto from 'node:crypto';
import { fileStateStore } from './stateStore.ts';
import type { SarvamQuotaSnapshot, SarvamQuotaTier } from './types.ts';

function parseQuotaLimit(envName: string, fallback: number): number {
  const raw = process.env[envName]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return fallback;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100_000) return fallback;
  return parsed;
}

export function getTierDailyLimit(tier: SarvamQuotaTier): number {
  switch (tier) {
    case 'standard':
      return parseQuotaLimit('SARVAM_QUOTA_STANDARD_PER_DAY', 200);
    case 'media':
      return parseQuotaLimit('SARVAM_QUOTA_MEDIA_PER_DAY', 60);
    case 'doc':
      return parseQuotaLimit('SARVAM_QUOTA_DOC_PER_DAY', 20);
    case 'agent':
      return parseQuotaLimit('SARVAM_QUOTA_AGENT_PER_DAY', 30);
  }
}

function currentUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

const QUOTA_STORE_NAME = 'quota-usage';
const MAX_USAGE_BUCKETS = 10_000;
const usageStore = new Map<string, number>();
let lastTrackedDay = currentUtcDayKey();

interface PersistedQuotaState {
  day: string;
  counts: Record<string, number>;
}

function hydrateQuotaStore(): void {
  usageStore.clear();
  const today = currentUtcDayKey();
  lastTrackedDay = today;
  const saved = fileStateStore.readJson<PersistedQuotaState>(QUOTA_STORE_NAME);
  if (!saved || saved.day !== today || !saved.counts || typeof saved.counts !== 'object') {
    return;
  }
  for (const [k, v] of Object.entries(saved.counts)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      usageStore.set(k, Math.floor(v));
    }
  }
}

function persistQuotaStore(): void {
  const counts: Record<string, number> = {};
  for (const [k, v] of usageStore.entries()) {
    counts[k] = v;
  }
  fileStateStore.writeJson<PersistedQuotaState>(QUOTA_STORE_NAME, {
    day: lastTrackedDay,
    counts,
  });
}

hydrateQuotaStore();

function ensureDayFresh(): void {
  const today = currentUtcDayKey();
  if (today !== lastTrackedDay) {
    usageStore.clear();
    lastTrackedDay = today;
    persistQuotaStore();
  }
}

function usageKey(uid: string, tier: SarvamQuotaTier): string {
  return `${lastTrackedDay}:${uid}:${tier}`;
}

export function checkAndConsumeQuota(
  uid: string,
  tier: SarvamQuotaTier,
  units = 1
): { allowed: boolean; snapshot: SarvamQuotaSnapshot } {
  ensureDayFresh();
  const limitPerDay = getTierDailyLimit(tier);
  const key = usageKey(uid, tier);
  const used = usageStore.get(key) ?? 0;

  if (used + units > limitPerDay) {
    return {
      allowed: false,
      snapshot: {
        tier,
        usedToday: used,
        limitPerDay,
        remaining: Math.max(0, limitPerDay - used),
      },
    };
  }

  if (usageStore.size >= MAX_USAGE_BUCKETS && !usageStore.has(key)) {
    const oldest = usageStore.keys().next().value;
    if (oldest !== undefined) usageStore.delete(oldest);
  }

  const nextUsed = used + units;
  usageStore.set(key, nextUsed);
  persistQuotaStore();
  return {
    allowed: true,
    snapshot: {
      tier,
      usedToday: nextUsed,
      limitPerDay,
      remaining: Math.max(0, limitPerDay - nextUsed),
    },
  };
}

export function getUserUsageSnapshot(uid: string): SarvamQuotaSnapshot[] {
  ensureDayFresh();
  const tiers: SarvamQuotaTier[] = ['standard', 'media', 'doc', 'agent'];
  return tiers.map((tier) => {
    const usedToday = usageStore.get(usageKey(uid, tier)) ?? 0;
    const limitPerDay = getTierDailyLimit(tier);
    return {
      tier,
      usedToday,
      limitPerDay,
      remaining: Math.max(0, limitPerDay - usedToday),
    };
  });
}

// ---------- Bounded TTL Response Cache for Deterministic Calls ----------

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 500;
const responseCache = new Map<string, CacheEntry<unknown>>();

export function makeCacheKey(namespace: string, payload: unknown): string {
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex');
  return `${namespace}:${hash}`;
}

export function getCachedValue<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.value as T;
}

export function setCachedValue<T>(key: string, value: T, ttlMs = 10 * 60_000): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES && !responseCache.has(key)) {
    const oldest = responseCache.keys().next().value;
    if (oldest !== undefined) responseCache.delete(oldest);
  }
  responseCache.set(key, {
    value,
    expiresAt: Date.now() + Math.max(1_000, ttlMs),
  });
}

export function reloadQuotaStoreFromDisk(): void {
  hydrateQuotaStore();
}

export function resetQuotaAndCacheForTests(): void {
  usageStore.clear();
  responseCache.clear();
  lastTrackedDay = currentUtcDayKey();
  fileStateStore.delete(QUOTA_STORE_NAME);
}
