import type { BulbulSpeakerId, SupportedLanguageCode } from '../types.ts';

export interface LanguageMetadata {
  code: SupportedLanguageCode;
  englishName: string;
  nativeName: string;
  shortLabel: string;
  scriptName: string;
  direction: 'ltr';
  isIndianLanguage: boolean;
  saarasSupported: boolean;
  dictateSupported: boolean;
  mayuraSupported: boolean;
  sarvamTranslateSupported: boolean;
  bulbulSupported: boolean;
  recommendedTranslateModel: 'mayura:v1' | 'sarvam-translate:v1';
  defaultSpeaker: BulbulSpeakerId;
  voicePreviewSample: string;
  translationNote: string;
}

/**
 * Only verbatim Bulbul v4 Flash persona IDs confirmed in Sarvam AI official docs.
 * Per docs.sarvam.ai, any documented Bulbul v4 Flash persona can be paired with
 * any supported BCP-47 target_language_code (10 Indian languages + English).
 */
export interface BulbulSpeakerOption {
  id: BulbulSpeakerId;
  label: string;
  genderStyle: string;
  description: string;
  bestForLanguages: ReadonlyArray<SupportedLanguageCode>;
  recommendedStyles: ReadonlyArray<string>;
}

export const BULBUL_V4_SPEAKERS: ReadonlyArray<BulbulSpeakerOption> = [
  {
    id: 'shubh_enhi_ads',
    label: 'Shubh',
    genderStyle: 'Upbeat · Default',
    description: 'Clear, energetic assistant tone. Official Bulbul v4 Flash default across Indian languages & code-mix.',
    bestForLanguages: ['en-IN', 'hi-IN', 'bn-IN', 'gu-IN', 'mr-IN', 'pa-IN'],
    recommendedStyles: ['briefings', 'alerts', 'code-mixed'],
  },
  {
    id: 'ishita_enhi_companion',
    label: 'Ishita Companion',
    genderStyle: 'Warm · Friendly',
    description: 'Approachable conversational persona for daily missions, coaching, and Hinglish/Indian-language speech.',
    bestForLanguages: ['en-IN', 'hi-IN', 'te-IN', 'ta-IN', 'kn-IN', 'ml-IN'],
    recommendedStyles: ['conversational', 'daily-recap'],
  },
  {
    id: 'simran_en_customer',
    label: 'Simran',
    genderStyle: 'Clear · Helpful',
    description: 'Crisp support-style assistant voice suitable for task lists, schedules, and structured summaries.',
    bestForLanguages: ['en-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'od-IN'],
    recommendedStyles: ['tasks', 'schedules', 'support'],
  },
  {
    id: 'kavya_hi_conversational',
    label: 'Kavya',
    genderStyle: 'Natural · Everyday',
    description: 'Relaxed, natural everyday speaking style well suited for spoken check-ins and reminders.',
    bestForLanguages: ['hi-IN', 'mr-IN', 'gu-IN', 'pa-IN', 'bn-IN', 'od-IN'],
    recommendedStyles: ['reminders', 'coaching'],
  },
  {
    id: 'ishita_hi_devotional',
    label: 'Ishita Calm',
    genderStyle: 'Calm · Narrative',
    description: 'Steady, soothing narration ideal for long mission summaries and focus recaps.',
    bestForLanguages: ['hi-IN', 'bn-IN', 'ml-IN', 'te-IN', 'ta-IN', 'kn-IN'],
    recommendedStyles: ['narration', 'focus-recap'],
  },
  {
    id: 'shreya_hi_news',
    label: 'Shreya',
    genderStyle: 'Crisp · Briefing',
    description: 'Broadcast-clarity briefing voice suited for morning mission summaries and study plans.',
    bestForLanguages: ['hi-IN', 'en-IN', 'mr-IN', 'bn-IN', 'gu-IN', 'od-IN'],
    recommendedStyles: ['news', 'briefings'],
  },
];

export const MULTILINGUAL_LANGUAGES: ReadonlyArray<LanguageMetadata> = [
  {
    code: 'en-IN',
    englishName: 'English (India)',
    nativeName: 'English (India)',
    shortLabel: 'EN',
    scriptName: 'Latin',
    direction: 'ltr',
    isIndianLanguage: false,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'simran_en_customer',
    voicePreviewSample: 'Hello! I am TaskSaathi. Small steps lead to real progress today.',
    translationNote: 'Source & target language across Mayura and Sarvam Translate.',
  },
  {
    code: 'hi-IN',
    englishName: 'Hindi',
    nativeName: 'हिन्दी',
    shortLabel: 'HI',
    scriptName: 'Devanagari',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'kavya_hi_conversational',
    voicePreviewSample: 'नमस्ते! मैं टास्कसाथी हूँ। छोटे कदम, असली प्रगति।',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'te-IN',
    englishName: 'Telugu',
    nativeName: 'తెలుగు',
    shortLabel: 'TE',
    scriptName: 'Telugu',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'ishita_enhi_companion',
    voicePreviewSample: 'నమస్కారం! నేను టాస్క్‌సాథిని. చిన్న అడుగులు, నిజమైన పురోగతి.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'ta-IN',
    englishName: 'Tamil',
    nativeName: 'தமிழ்',
    shortLabel: 'TA',
    scriptName: 'Tamil',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'simran_en_customer',
    voicePreviewSample: 'வணக்கம்! நான் டாஸ்க்சாதி. சிறிய அடிகள், உண்மையான முன்னேற்றம்.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'kn-IN',
    englishName: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    shortLabel: 'KN',
    scriptName: 'Kannada',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'ishita_enhi_companion',
    voicePreviewSample: 'ನಮಸ್ಕಾರ! ನಾನು ಟಾಸ್ಕ್‌ಸಾಥಿ. ಸಣ್ಣ ಹೆಜ್ಜೆಗಳು, ನಿಜವಾದ ಪ್ರಗತಿ.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'ml-IN',
    englishName: 'Malayalam',
    nativeName: 'മലയാളം',
    shortLabel: 'ML',
    scriptName: 'Malayalam',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'ishita_hi_devotional',
    voicePreviewSample: 'നമസ്കാരം! ഞാൻ ടാസ്ക്‌സാഥിയാണ്. ചെറിയ ചുവടുകൾ, യഥാർത്ഥ പുരോഗതി.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'bn-IN',
    englishName: 'Bengali',
    nativeName: 'বাংলা',
    shortLabel: 'BN',
    scriptName: 'Bengali',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'shreya_hi_news',
    voicePreviewSample: 'নমস্কার! আমি টাস্কসাথী। ছোট পদক্ষেপ, আসল অগ্রগতি।',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'mr-IN',
    englishName: 'Marathi',
    nativeName: 'मराठी',
    shortLabel: 'MR',
    scriptName: 'Devanagari',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'kavya_hi_conversational',
    voicePreviewSample: 'नमस्कार! मी टास्कसाथी आहे. छोटी पावले, खरी प्रगती.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'gu-IN',
    englishName: 'Gujarati',
    nativeName: 'ગુજરાતી',
    shortLabel: 'GU',
    scriptName: 'Gujarati',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'shubh_enhi_ads',
    voicePreviewSample: 'નમસ્તે! હું ટાસ્કસાથી છું. નાના પગલાં, સાચી પ્રગતિ.',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'pa-IN',
    englishName: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    shortLabel: 'PA',
    scriptName: 'Gurmukhi',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: true,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'mayura:v1',
    defaultSpeaker: 'shubh_enhi_ads',
    voicePreviewSample: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ! ਮੈਂ ਟਾਸਕਸਾਥੀ ਹਾਂ। ਛੋਟੇ ਕਦਮ, ਅਸਲੀ ਤਰੱਕੀ।',
    translationNote: 'Supports Mayura (conversational/code-mixed) & Sarvam Translate (formal).',
  },
  {
    code: 'od-IN',
    englishName: 'Odia',
    nativeName: 'ଓଡ଼ିଆ',
    shortLabel: 'OD',
    scriptName: 'Odia',
    direction: 'ltr',
    isIndianLanguage: true,
    saarasSupported: true,
    dictateSupported: true,
    mayuraSupported: false,
    sarvamTranslateSupported: true,
    bulbulSupported: true,
    recommendedTranslateModel: 'sarvam-translate:v1',
    defaultSpeaker: 'simran_en_customer',
    voicePreviewSample: 'ନମସ୍କାର! ମୁଁ ଟାସ୍କସାଥୀ। ଛୋଟ ପଦକ୍ଷେପ, ପ୍ରକୃତ ପ୍ରଗତି।',
    translationNote: 'Use Sarvam Translate (formal) for Odia; Mayura docs list 11 core languages excluding od-IN.',
  },
];

export const LANGUAGE_BY_CODE: Readonly<Record<SupportedLanguageCode, LanguageMetadata>> =
  Object.fromEntries(MULTILINGUAL_LANGUAGES.map((lang) => [lang.code, lang])) as Record<
    SupportedLanguageCode,
    LanguageMetadata
  >;

export function getLanguageMeta(code: string | undefined | null): LanguageMetadata {
  if (code && code in LANGUAGE_BY_CODE) {
    return LANGUAGE_BY_CODE[code as SupportedLanguageCode];
  }
  return LANGUAGE_BY_CODE['en-IN'];
}

export function getRecommendedSpeakersForLanguage(
  code: SupportedLanguageCode
): BulbulSpeakerOption[] {
  const preferred = BULBUL_V4_SPEAKERS.filter((s) => s.bestForLanguages.includes(code));
  const others = BULBUL_V4_SPEAKERS.filter((s) => !s.bestForLanguages.includes(code));
  return [...preferred, ...others];
}

export function resolveTranslateModel(
  requested: 'mayura:v1' | 'sarvam-translate:v1' | 'auto',
  sourceLanguageCode: string,
  targetLanguageCode: string,
  mode?: 'formal' | 'modern-colloquial' | 'classic-colloquial' | 'code-mixed'
): 'mayura:v1' | 'sarvam-translate:v1' {
  const involvesOdia = sourceLanguageCode === 'od-IN' || targetLanguageCode === 'od-IN';
  if (involvesOdia) return 'sarvam-translate:v1';
  if (requested === 'mayura:v1' || requested === 'sarvam-translate:v1') {
    return requested;
  }
  if (mode === 'formal') return 'sarvam-translate:v1';
  return 'mayura:v1';
}

export const TASKSAATHI_VOCABULARY: ReadonlyArray<string> = [
  'TaskSaathi',
  'Study',
  'Work',
  'Personal',
  'Health',
  'Other',
  'assignment',
  'syllabus',
  'deadline',
  'revision',
  'timetable',
  'exam',
  'Pomodoro',
  'focus session',
  'lecture',
  'notes',
  'project',
  'presentation',
  'lab report',
  'Java',
  'Python',
  'Data Structures',
  'DBMS',
  'algorithms',
  'high priority',
  'medium priority',
  'low priority',
];
