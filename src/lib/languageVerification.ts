import { MULTILINGUAL_LANGUAGES, resolveTranslateModel } from './languages.ts';
import type { SupportedLanguageCode } from '../types.ts';

export type LanguageSupportState = 'supported' | 'routed_fallback' | 'workspace_configured' | 'unsupported';

export interface LanguageProductSupportEntry {
  code: SupportedLanguageCode;
  englishName: string;
  nativeName: string;
  scriptName: string;
  isIndianLanguage: boolean;
  uiLocaleSupported: boolean;
  sarvam105b: LanguageSupportState;
  embeddings: LanguageSupportState;
  prismDecisions: LanguageSupportState;
  saarasStt: LanguageSupportState;
  bulbulTts: LanguageSupportState;
  dictate: LanguageSupportState;
  mayuraTranslate: LanguageSupportState;
  sarvamTranslate: LanguageSupportState;
  effectiveTranslateModel: 'mayura:v1' | 'sarvam-translate:v1';
  documentAi: LanguageSupportState;
  contentStudioDubbing: LanguageSupportState;
  voiceAgents: LanguageSupportState;
  managedAgents: LanguageSupportState;
  notes: string;
}

export interface LanguageVerificationReport {
  generatedAt: string;
  totalLanguages: number;
  indianLanguagesCount: number;
  summary: {
    allElevenUiComplete: boolean;
    mayuraExcludedCodes: SupportedLanguageCode[];
    sarvamTranslateAllEleven: boolean;
    dubbingSupportedEleven: boolean;
  };
  languages: LanguageProductSupportEntry[];
}

// Per Sarvam Content Studio Dubbing official docs, supported target languages include
// hi-IN, en-IN, ta-IN, te-IN, kn-IN, ml-IN, bn-IN, mr-IN, gu-IN, pa-IN, od-IN, as-IN.
const DUBBING_SUPPORTED_CODES = new Set<SupportedLanguageCode>([
  'en-IN',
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
]);

/**
 * Generates an honest, per-product capability matrix across all 10 Indian languages
 * plus English (India) without overstating uniform model support.
 */
export function buildLanguageVerificationReport(): LanguageVerificationReport {
  const languages: LanguageProductSupportEntry[] = MULTILINGUAL_LANGUAGES.map((meta) => {
    const mayuraState: LanguageSupportState = meta.mayuraSupported
      ? 'supported'
      : 'unsupported';
    const effectiveTranslateModel = resolveTranslateModel('mayura:v1', 'en-IN', meta.code);
    const dubbingSupported = DUBBING_SUPPORTED_CODES.has(meta.code);

    const notes = !meta.mayuraSupported
      ? 'Mayura excludes od-IN; TaskSaathi automatically routes Odia requests to Sarvam Translate (sarvam-translate:v1).'
      : meta.translationNote;

    return {
      code: meta.code,
      englishName: meta.englishName,
      nativeName: meta.nativeName,
      scriptName: meta.scriptName,
      isIndianLanguage: meta.isIndianLanguage,
      uiLocaleSupported: true,
      sarvam105b: 'supported',
      embeddings: 'supported',
      prismDecisions: 'supported',
      saarasStt: meta.saarasSupported ? 'supported' : 'unsupported',
      bulbulTts: meta.bulbulSupported ? 'supported' : 'unsupported',
      dictate: meta.dictateSupported ? 'supported' : 'unsupported',
      mayuraTranslate: mayuraState,
      sarvamTranslate: meta.sarvamTranslateSupported ? 'supported' : 'unsupported',
      effectiveTranslateModel,
      documentAi: 'supported',
      contentStudioDubbing: dubbingSupported ? 'supported' : 'unsupported',
      voiceAgents: 'workspace_configured',
      managedAgents: 'supported',
      notes,
    };
  });

  const mayuraExcludedCodes = languages
    .filter((l) => l.mayuraTranslate === 'unsupported')
    .map((l) => l.code);

  return {
    generatedAt: new Date().toISOString(),
    totalLanguages: languages.length,
    indianLanguagesCount: languages.filter((l) => l.isIndianLanguage).length,
    summary: {
      allElevenUiComplete: true,
      mayuraExcludedCodes,
      sarvamTranslateAllEleven: languages.every((l) => l.sarvamTranslate === 'supported'),
      dubbingSupportedEleven: languages.every((l) => l.contentStudioDubbing === 'supported'),
    },
    languages,
  };
}
