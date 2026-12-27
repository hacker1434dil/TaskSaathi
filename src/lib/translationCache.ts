/**
 * UID-scoped client-side cache for Sarvam Mayura & Sarvam Translate outputs.
 * Prevents repeated network requests across React re-renders and tab switches
 * while guaranteeing cached translations cannot leak across accounts on a shared browser.
 */

const LEGACY_UNSCOPED_KEY = 'tasksaathi:translation-cache:v1';
const STORAGE_KEY_PREFIX = 'tasksaathi:translation-cache:v2:';
const SAFE_SCOPE_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_ENTRIES = 120;

export interface TranslationCacheKey {
  model: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  mode?: string;
  outputScript?: string;
  numeralsFormat?: string;
  input: string;
}

interface CacheEntry {
  translatedText: string;
  model: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  savedAt: number;
}

let activeScopeId: string | null = null;
const memoryCache = new Map<string, CacheEntry>();
let hydratedScope: string | null = null;
let legacyPurged = false;

function sanitizeScopeId(scopeId: string | null | undefined): string | null {
  if (!scopeId || typeof scopeId !== 'string') return null;
  const trimmed = scopeId.trim();
  if (!SAFE_SCOPE_RE.test(trimmed)) return null;
  return trimmed;
}

function purgeLegacyUnscopedCache(): void {
  if (legacyPurged || typeof window === 'undefined') return;
  legacyPurged = true;
  try {
    window.localStorage.removeItem(LEGACY_UNSCOPED_KEY);
  } catch {
    // Ignore restricted storage environments
  }
}

function storageKeyForScope(scopeId: string): string {
  return `${STORAGE_KEY_PREFIX}${scopeId}`;
}

function hashText(value: string): string {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function buildTranslationCacheKey(params: TranslationCacheKey): string {
  return [
    params.model,
    params.sourceLanguageCode,
    params.targetLanguageCode,
    params.mode || 'formal',
    params.outputScript || 'fully-native',
    params.numeralsFormat || 'international',
    String(params.input.length),
    hashText(params.input),
  ].join('|');
}

/**
 * Switches the active translation cache scope (typically Firebase Auth UID).
 * Clears the in-memory cache immediately whenever the account changes or signs out.
 */
export function setTranslationCacheScope(scopeId: string | null | undefined): void {
  purgeLegacyUnscopedCache();
  const nextScope = sanitizeScopeId(scopeId);
  if (nextScope === activeScopeId) return;
  activeScopeId = nextScope;
  hydratedScope = null;
  memoryCache.clear();
}

export function clearTranslationCache(options: { removePersisted?: boolean } = {}): void {
  purgeLegacyUnscopedCache();
  memoryCache.clear();
  hydratedScope = null;
  if (options.removePersisted && activeScopeId && typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(storageKeyForScope(activeScopeId));
    } catch {
      // Ignore storage removal errors
    }
  }
}

function hydrateActiveScope(): void {
  purgeLegacyUnscopedCache();
  if (!activeScopeId || hydratedScope === activeScopeId || typeof window === 'undefined') return;
  hydratedScope = activeScopeId;
  memoryCache.clear();
  try {
    const raw = window.localStorage.getItem(storageKeyForScope(activeScopeId));
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.translatedText === 'string' && typeof v.savedAt === 'number') {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore storage quota or corrupt cache errors
  }
}

function persistActiveScope(): void {
  if (!activeScopeId || typeof window === 'undefined') return;
  try {
    const entries = Array.from(memoryCache.entries())
      .sort((a, b) => b[1].savedAt - a[1].savedAt)
      .slice(0, MAX_ENTRIES);
    memoryCache.clear();
    const obj: Record<string, CacheEntry> = {};
    for (const [k, v] of entries) {
      memoryCache.set(k, v);
      obj[k] = v;
    }
    window.localStorage.setItem(storageKeyForScope(activeScopeId), JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedTranslation(params: TranslationCacheKey): CacheEntry | null {
  if (!activeScopeId) return null;
  hydrateActiveScope();
  const key = buildTranslationCacheKey(params);
  return memoryCache.get(key) ?? null;
}

export function setCachedTranslation(
  params: TranslationCacheKey,
  entry: Omit<CacheEntry, 'savedAt'>
): void {
  if (!activeScopeId) return;
  hydrateActiveScope();
  const key = buildTranslationCacheKey(params);
  memoryCache.set(key, { ...entry, savedAt: Date.now() });
  persistActiveScope();
}
