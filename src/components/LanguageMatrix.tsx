import { CheckCircle2, Clock } from 'lucide-react';
import { MULTILINGUAL_LANGUAGES } from '../lib/languages';
import { LOCALE_RESOURCES } from '../i18n';
import { useI18n } from '../i18n';

interface LanguageMatrixProps {
  sarvamConfigured: boolean;
}

export function LanguageMatrix({ sarvamConfigured }: LanguageMatrixProps) {
  const { t } = useI18n();
  const baseKeyCount = countKeys(LOCALE_RESOURCES['en-IN']);

  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          {t.settings.matrixHeading}
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
          {t.settings.matrixDesc}{' '}
          {!sarvamConfigured
            ? 'Live Sarvam API checks are currently awaiting SARVAM_API_KEY in Settings → Secrets.'
            : 'SARVAM_API_KEY is detected on the server; test each live voice/translation flow directly in Talk to Saathi.'}
        </p>
      </div>

      <div className="overflow-x-auto -mx-2 px-2">
        <table className="w-full text-left border-collapse min-w-[680px]">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              <th className="py-2.5 pr-3">Language</th>
              <th className="py-2.5 px-2">UI Locale</th>
              <th className="py-2.5 px-2">Saaras v4</th>
              <th className="py-2.5 px-2">Dictate v2</th>
              <th className="py-2.5 px-2">Translation</th>
              <th className="py-2.5 pl-2">Bulbul v4 Flash</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
            {MULTILINGUAL_LANGUAGES.map((lang) => {
              const langKeyCount = countKeys(LOCALE_RESOURCES[lang.code]);
              const uiComplete = langKeyCount === baseKeyCount;

              return (
                <tr key={lang.code} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {lang.nativeName}{' '}
                      <span className="text-slate-500 dark:text-slate-400 font-normal">
                        ({lang.englishName})
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400">{lang.code}</div>
                  </td>
                  <td className="py-2.5 px-2 tabular-nums">
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {uiComplete ? `${langKeyCount}/${baseKeyCount}` : `${langKeyCount}/${baseKeyCount}`}
                    </span>
                  </td>
                  <td className="py-2.5 px-2">
                    <StatusCell ready={sarvamConfigured} label={sarvamConfigured ? 'Wired · Ready' : 'Needs API key'} />
                  </td>
                  <td className="py-2.5 px-2">
                    <StatusCell ready={sarvamConfigured} label={sarvamConfigured ? 'Wired · Ready' : 'Needs API key'} />
                  </td>
                  <td className="py-2.5 px-2">
                    <StatusCell
                      ready={sarvamConfigured}
                      label={
                        lang.mayuraSupported
                          ? sarvamConfigured
                            ? 'Mayura + Formal'
                            : 'Mayura + Formal (key)'
                          : sarvamConfigured
                            ? 'Formal only'
                            : 'Formal only (key)'
                      }
                    />
                  </td>
                  <td className="py-2.5 pl-2">
                    <StatusCell
                      ready={sarvamConfigured}
                      label={sarvamConfigured ? '6 personas' : '6 personas (key)'}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
        Voice output uses the 6 Bulbul v4 Flash persona IDs explicitly documented in Sarvam AI docs
        (all compatible with the 11 BCP-47 language codes listed above). Odia (od-IN) routes automatically
        to Sarvam Translate formal mode for reliable script coverage.
      </p>
    </section>
  );
}

function StatusCell({ ready, label }: { ready: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium ${
        ready ? 'text-violet-700 dark:text-violet-300' : 'text-amber-700 dark:text-amber-400'
      }`}
    >
      {ready ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <Clock className="w-3.5 h-3.5 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}

function countKeys(obj: unknown): number {
  if (!obj || typeof obj !== 'object') return 0;
  let total = 0;
  for (const val of Object.values(obj as Record<string, unknown>)) {
    if (val && typeof val === 'object') {
      total += countKeys(val);
    } else if (typeof val === 'string' && val.trim().length > 0) {
      total += 1;
    }
  }
  return total;
}
