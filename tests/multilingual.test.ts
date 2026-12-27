import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BULBUL_V4_SPEAKERS,
  MULTILINGUAL_LANGUAGES,
  getLanguageMeta,
  getRecommendedSpeakersForLanguage,
  resolveTranslateModel,
} from '../src/lib/languages.ts';
import {
  buildTranslationCacheKey,
  getCachedTranslation,
  setCachedTranslation,
  setTranslationCacheScope,
} from '../src/lib/translationCache.ts';
import { enIN } from '../src/i18n/locales/en-IN.ts';
import { hiIN } from '../src/i18n/locales/hi-IN.ts';
import { teIN } from '../src/i18n/locales/te-IN.ts';
import { taIN } from '../src/i18n/locales/ta-IN.ts';
import { knIN } from '../src/i18n/locales/kn-IN.ts';
import { mlIN } from '../src/i18n/locales/ml-IN.ts';
import { bnIN } from '../src/i18n/locales/bn-IN.ts';
import { mrIN } from '../src/i18n/locales/mr-IN.ts';
import { guIN } from '../src/i18n/locales/gu-IN.ts';
import { paIN } from '../src/i18n/locales/pa-IN.ts';
import { odIN } from '../src/i18n/locales/od-IN.ts';

const REQUIRED_LANGUAGES = [
  'hi-IN',
  'te-IN',
  'ta-IN',
  'kn-IN',
  'ml-IN',
  'bn-IN',
  'mr-IN',
  'gu-IN',
  'pa-IN',
  'od-IN',
  'en-IN',
] as const;

const DOCUMENTED_BULBUL_SPEAKERS = [
  'shubh_enhi_ads',
  'ishita_enhi_companion',
  'simran_en_customer',
  'kavya_hi_conversational',
  'ishita_hi_devotional',
  'shreya_hi_news',
] as const;

const LOCALES = {
  'en-IN': enIN,
  'hi-IN': hiIN,
  'te-IN': teIN,
  'ta-IN': taIN,
  'kn-IN': knIN,
  'ml-IN': mlIN,
  'bn-IN': bnIN,
  'mr-IN': mrIN,
  'gu-IN': guIN,
  'pa-IN': paIN,
  'od-IN': odIN,
} as const;

function flattenKeys(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const keyPath = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [nestedKey, nestedVal] of flattenKeys(v as Record<string, unknown>, keyPath)) {
        map.set(nestedKey, nestedVal);
      }
    } else if (typeof v === 'string') {
      map.set(keyPath, v);
    }
  }
  return map;
}

test('MULTILINGUAL_LANGUAGES includes all 10 Indian languages plus English (India)', () => {
  const codes = MULTILINGUAL_LANGUAGES.map((l) => l.code);
  assert.equal(codes.length, 11);
  for (const code of REQUIRED_LANGUAGES) {
    assert.ok(codes.includes(code), `Missing required language code: ${code}`);
    const meta = getLanguageMeta(code);
    assert.ok(meta.nativeName.trim().length > 0, `Missing native name for ${code}`);
    assert.ok(meta.voicePreviewSample.trim().length > 10, `Missing voice preview sample for ${code}`);
    assert.ok(
      DOCUMENTED_BULBUL_SPEAKERS.includes(meta.defaultSpeaker),
      `Default speaker for ${code} must be a documented Bulbul v4 Flash ID`
    );
  }
});

test('all 11 locale resource files have 100% key parity with en-IN and non-empty strings', () => {
  const baseMap = flattenKeys(enIN as unknown as Record<string, unknown>);
  assert.ok(baseMap.size >= 150, `Expected rich locale schema, got ${baseMap.size} keys`);

  for (const code of REQUIRED_LANGUAGES) {
    const locMap = flattenKeys(LOCALES[code] as unknown as Record<string, unknown>);
    const missing = Array.from(baseMap.keys()).filter((k) => !locMap.has(k));
    const extra = Array.from(locMap.keys()).filter((k) => !baseMap.has(k));
    assert.deepEqual(missing, [], `Locale ${code} is missing keys: ${missing.join(', ')}`);
    assert.deepEqual(extra, [], `Locale ${code} has unexpected extra keys: ${extra.join(', ')}`);

    for (const [k, val] of locMap.entries()) {
      assert.ok(val.trim().length > 0, `Locale ${code} has empty string at ${k}`);
    }
  }
});

test('BULBUL_V4_SPEAKERS uses only verbatim documented persona IDs across all 11 languages', () => {
  const ids = BULBUL_V4_SPEAKERS.map((s) => s.id);
  assert.deepEqual([...ids].sort(), [...DOCUMENTED_BULBUL_SPEAKERS].sort());

  for (const code of REQUIRED_LANGUAGES) {
    const list = getRecommendedSpeakersForLanguage(code);
    assert.equal(list.length, DOCUMENTED_BULBUL_SPEAKERS.length, `Expected all 6 personas for ${code}`);
  }
});

test('resolveTranslateModel routes od-IN to sarvam-translate:v1 and honors explicit choices otherwise', () => {
  assert.equal(resolveTranslateModel('mayura:v1', 'en-IN', 'od-IN', 'code-mixed'), 'sarvam-translate:v1');
  assert.equal(resolveTranslateModel('mayura:v1', 'od-IN', 'en-IN', 'modern-colloquial'), 'sarvam-translate:v1');
  assert.equal(resolveTranslateModel('mayura:v1', 'en-IN', 'hi-IN', 'code-mixed'), 'mayura:v1');
  assert.equal(resolveTranslateModel('sarvam-translate:v1', 'en-IN', 'hi-IN', 'formal'), 'sarvam-translate:v1');
  assert.equal(resolveTranslateModel('auto', 'en-IN', 'ta-IN', 'formal'), 'sarvam-translate:v1');
  assert.equal(resolveTranslateModel('auto', 'en-IN', 'ta-IN', 'modern-colloquial'), 'mayura:v1');
});

test('translationCache builds deterministic keys distinguishing model, mode, outputScript, and targetLanguage', () => {
  const base = {
    model: 'mayura:v1',
    sourceLanguageCode: 'en-IN',
    targetLanguageCode: 'hi-IN',
    mode: 'modern-colloquial',
    outputScript: 'fully-native',
    numeralsFormat: 'international',
    input: 'Finish Java assignment by Friday.',
  };

  const k1 = buildTranslationCacheKey(base);
  const k2 = buildTranslationCacheKey({ ...base });
  const kModel = buildTranslationCacheKey({ ...base, model: 'sarvam-translate:v1' });
  const kMode = buildTranslationCacheKey({ ...base, mode: 'code-mixed' });
  const kScript = buildTranslationCacheKey({ ...base, outputScript: 'roman' });
  const kLang = buildTranslationCacheKey({ ...base, targetLanguageCode: 'ta-IN' });

  assert.equal(k1, k2);
  assert.notEqual(k1, kModel);
  assert.notEqual(k1, kMode);
  assert.notEqual(k1, kScript);
  assert.notEqual(k1, kLang);

  setTranslationCacheScope('uid_multilingual_test');
  try {
    setCachedTranslation(base, {
      translatedText: 'शुक्रवार तक Java असाइनमेंट पूरा करें।',
      model: 'mayura:v1',
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
    });
    const hit = getCachedTranslation(base);
    assert.ok(hit);
    assert.equal(hit.translatedText, 'शुक्रवार तक Java असाइनमेंट पूरा करें।');
    assert.equal(getCachedTranslation({ ...base, targetLanguageCode: 'ta-IN' }), null);
  } finally {
    setTranslationCacheScope(null);
  }
});

test('firestore.rules allowlists all 11 languages and all 6 documented Bulbul v4 Flash speakers', () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
  for (const code of REQUIRED_LANGUAGES) {
    assert.ok(rules.includes(`'${code}'`), `firestore.rules missing language allowlist entry: ${code}`);
  }
  for (const speaker of DOCUMENTED_BULBUL_SPEAKERS) {
    assert.ok(rules.includes(`'${speaker}'`), `firestore.rules missing speaker allowlist entry: ${speaker}`);
  }
});

test('no Sarvam API key literal or VITE_ secret prefix appears in multilingual files', () => {
  const filesToScan = [
    'src/lib/languages.ts',
    'src/lib/translationCache.ts',
    'src/i18n/index.tsx',
    'src/components/LanguageSelector.tsx',
    'src/components/TranslateControl.tsx',
    'src/components/LanguageMatrix.tsx',
    'src/views/VoiceView.tsx',
    'src/views/SettingsView.tsx',
  ];
  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.resolve(rel), 'utf-8');
    assert.ok(!content.includes('VITE_SARVAM'), `Forbidden VITE_SARVAM reference in ${rel}`);
    assert.ok(!/sk_[a-zA-Z0-9_-]{12,}/.test(content), `Potential hardcoded secret key in ${rel}`);
  }
});
