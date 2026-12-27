import { Globe } from 'lucide-react';
import { MULTILINGUAL_LANGUAGES } from '../lib/languages';
import type { SupportedLanguageCode } from '../types';

interface LanguageSelectorProps {
  value: SupportedLanguageCode;
  onChange: (code: SupportedLanguageCode) => void;
  ariaLabel?: string;
  compact?: boolean;
}

export function LanguageSelector({
  value,
  onChange,
  ariaLabel = 'Select language',
  compact = false,
}: LanguageSelectorProps) {
  return (
    <div className="relative inline-flex items-center">
      <Globe className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 absolute left-2.5 pointer-events-none" />
      <select
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.value as SupportedLanguageCode)}
        className={`pl-8 pr-6 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-600/30 ${
          compact ? 'max-w-[132px]' : 'max-w-[180px]'
        }`}
      >
        {MULTILINGUAL_LANGUAGES.map((lang) => (
          <option key={lang.code} value={lang.code}>
            {compact ? `${lang.shortLabel} · ${lang.nativeName}` : `${lang.nativeName} (${lang.englishName})`}
          </option>
        ))}
      </select>
    </div>
  );
}
