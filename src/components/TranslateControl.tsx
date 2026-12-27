import { useState } from 'react';
import { Copy, Languages, Loader2, X } from 'lucide-react';
import { translateTextCached } from '../lib/api';
import { MULTILINGUAL_LANGUAGES, resolveTranslateModel } from '../lib/languages';
import type { SupportedLanguageCode } from '../types';
import { useI18n } from '../i18n';

interface TranslateControlProps {
  text: string;
  defaultTargetLanguage?: SupportedLanguageCode;
  sourceLanguage?: SupportedLanguageCode | 'auto';
  isDemoMode: boolean;
  label?: string;
  onApply?: (translatedText: string) => void;
  onToast?: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function TranslateControl({
  text,
  defaultTargetLanguage,
  sourceLanguage = 'auto',
  isDemoMode,
  label,
  onApply,
  onToast,
}: TranslateControlProps) {
  const { language, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<SupportedLanguageCode>(defaultTargetLanguage || language);
  const [model, setModel] = useState<'mayura:v1' | 'sarvam-translate:v1'>('mayura:v1');
  const [mode, setMode] = useState<'formal' | 'modern-colloquial' | 'classic-colloquial' | 'code-mixed'>('modern-colloquial');
  const [script, setScript] = useState<'fully-native' | 'roman' | 'spoken-form-in-native'>('fully-native');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ text: string; model: string; cached: boolean } | null>(null);

  const effectiveModel = resolveTranslateModel(model, sourceLanguage, target, mode);
  const odiaForcedFormal = target === 'od-IN' || sourceLanguage === 'od-IN';

  const handleRun = async () => {
    const clean = text.trim();
    if (!clean) {
      setError('No text available to translate.');
      return;
    }
    if (isDemoMode) {
      setError(t.validation.signInRequired);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await translateTextCached({
        input: clean,
        sourceLanguageCode: sourceLanguage,
        targetLanguageCode: target,
        model: effectiveModel,
        mode: effectiveModel === 'sarvam-translate:v1' ? 'formal' : mode,
        outputScript: effectiveModel === 'mayura:v1' ? script : undefined,
        numeralsFormat: 'international',
      });
      setResult({ text: res.translatedText, model: res.model, cached: res.cached });
    } catch (err) {
      setError(err instanceof Error ? err.message : t.errors.translationFailed);
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.text);
      onToast?.('success', t.notifications.copiedText);
    } catch {
      onToast?.('error', t.errors.generic);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setTarget(defaultTargetLanguage || language);
          setOpen(true);
        }}
        disabled={!text.trim()}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-700 dark:text-violet-400 hover:underline disabled:opacity-40 disabled:no-underline"
      >
        <Languages className="w-3.5 h-3.5" />
        <span>{label || t.common.translate}</span>
      </button>
    );
  }

  return (
    <div className="mt-2 p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
          <Languages className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
          {t.voice.translateHeading}
        </span>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label={t.common.close}
          className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <select
          value={target}
          onChange={(e) => setTarget(e.target.value as SupportedLanguageCode)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
          aria-label={t.voice.targetLangLabel}
        >
          {MULTILINGUAL_LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.nativeName} ({l.shortLabel})
            </option>
          ))}
        </select>

        <select
          value={effectiveModel}
          onChange={(e) => setModel(e.target.value as 'mayura:v1' | 'sarvam-translate:v1')}
          disabled={odiaForcedFormal}
          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:opacity-60"
          aria-label={t.voice.modelLabel}
        >
          <option value="mayura:v1">Mayura (conversational)</option>
          <option value="sarvam-translate:v1">Sarvam Translate (formal)</option>
        </select>

        {effectiveModel === 'mayura:v1' ? (
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            aria-label={t.voice.styleLabel}
          >
            <option value="modern-colloquial">Modern colloquial</option>
            <option value="code-mixed">Code-mixed</option>
            <option value="formal">Formal</option>
            <option value="classic-colloquial">Classic colloquial</option>
          </select>
        ) : (
          <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 text-xs text-slate-500 dark:text-slate-400">
            Formal mode
          </div>
        )}
      </div>

      {effectiveModel === 'mayura:v1' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400">{t.voice.scriptLabel}:</span>
          {(['fully-native', 'roman', 'spoken-form-in-native'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setScript(opt)}
              className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                script === opt
                  ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {opt === 'fully-native' ? 'Native script' : opt === 'roman' ? 'Roman' : 'Spoken native'}
            </button>
          ))}
        </div>
      )}

      {odiaForcedFormal && (
        <p className="text-[11px] text-amber-700 dark:text-amber-300">
          Odia uses Sarvam Translate (formal) for reliable script coverage.
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleRun}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Languages className="w-3.5 h-3.5" />}
          {t.common.translate}
        </button>
        {result && (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {result.model}{result.cached ? ` · ${t.common.cached}` : ''}
          </span>
        )}
      </div>

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      {result && (
        <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2">
          <p className="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
            {result.text}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-violet-700 dark:hover:text-violet-400"
            >
              <Copy className="w-3 h-3" />
              {t.common.copy}
            </button>
            {onApply && (
              <button
                type="button"
                onClick={() => onApply(result.text)}
                className="text-[11px] font-semibold text-violet-700 dark:text-violet-400 hover:underline"
              >
                Use translation
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
