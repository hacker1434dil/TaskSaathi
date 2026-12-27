/**
 * Lightweight client-side cache for Sarvam Mayura & Sarvam Translate outputs.
 * Prevents repeated network requests across React re-renders and tab switches.
 */

const STORAGE_KEY = 'tasksaathi:translation-cache:v1';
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

const memoryCache = new Map<string, CacheEntry>();
let hydrated = false;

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

function hydrateOnce(): void {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.translatedText === 'string') {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore storage quota or corrupt cache errors
  }
}

function persist(): void {
  if (typeof window === 'undefined') return;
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
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedTranslation(params: TranslationCacheKey): CacheEntry | null {
  hydrateOnce();
  const key = buildTranslationCacheKey(params);
  return memoryCache.get(key) ?? null;
}

export function setCachedTranslation(
  params: TranslationCacheKey,
  entry: Omit<CacheEntry, 'savedAt'>
): void {
  hydrateOnce();
  const key = buildTranslationCacheKey(params);
  memoryCache.set(key, { ...entry, savedAt: Date.now() });
  persist();
}
