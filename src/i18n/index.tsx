import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import type { SupportedLanguageCode } from '../types.ts';
import { bnIN } from './locales/bn-IN.ts';
import { enIN, type LocaleStrings } from './locales/en-IN.ts';
import { guIN } from './locales/gu-IN.ts';
import { hiIN } from './locales/hi-IN.ts';
import { knIN } from './locales/kn-IN.ts';
import { mlIN } from './locales/ml-IN.ts';
import { mrIN } from './locales/mr-IN.ts';
import { odIN } from './locales/od-IN.ts';
import { paIN } from './locales/pa-IN.ts';
import { taIN } from './locales/ta-IN.ts';
import { teIN } from './locales/te-IN.ts';

export type { LocaleStrings };

const STORAGE_KEY = 'tasksaathi:ui-language:v1';

export const LOCALE_RESOURCES: Readonly<Record<SupportedLanguageCode, LocaleStrings>> = {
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
};

export function getLocaleStrings(code: SupportedLanguageCode | string | undefined): LocaleStrings {
  if (code && code in LOCALE_RESOURCES) {
    return LOCALE_RESOURCES[code as SupportedLanguageCode];
  }
  return enIN;
}

export function loadSavedUiLanguage(): SupportedLanguageCode {
  if (typeof window === 'undefined') return 'en-IN';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && raw in LOCALE_RESOURCES) {
      return raw as SupportedLanguageCode;
    }
  } catch {
    // Ignore storage read failures
  }
  return 'en-IN';
}

export function saveUiLanguage(code: SupportedLanguageCode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    // Ignore storage write failures
  }
}

interface I18nContextValue {
  language: SupportedLanguageCode;
  t: LocaleStrings;
}

const I18nContext = createContext<I18nContextValue>({
  language: 'en-IN',
  t: enIN,
});

export function I18nProvider({
  language,
  children,
}: {
  language: SupportedLanguageCode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
    saveUiLanguage(language);
  }, [language]);

  const value = useMemo(
    () => ({
      language,
      t: getLocaleStrings(language),
    }),
    [language]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
