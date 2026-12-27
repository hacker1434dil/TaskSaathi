import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Languages,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  ApiError,
  fetchLanguageVerificationReport,
  fetchSarvamIntegrationHealth,
  verifySarvamIntegration,
  type SarvamIntegrationHealthReport,
  type SarvamProductConfigState,
  type SarvamProductHealthItem,
} from '../lib/api';
import {
  buildLanguageVerificationReport,
  type LanguageSupportState,
  type LanguageVerificationReport,
} from '../lib/languageVerification';

interface SarvamIntegrationDashboardProps {
  isAuthenticated: boolean;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

type StatusFilter = 'all' | SarvamProductConfigState;

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Not verified yet';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function formatErrorCategoryLabel(category: string): string {
  switch (category) {
    case 'auth_failed':
      return 'Invalid credentials';
    case 'insufficient_credits':
      return 'Insufficient credits or quota';
    case 'rate_limited':
      return 'Rate limit / quota reached';
    case 'timeout':
      return 'Temporary upstream timeout';
    case 'network_error':
    case 'upstream_unavailable':
      return 'Temporary upstream failure';
    case 'invalid_request':
      return 'Invalid request';
    case 'invalid_response':
      return 'Unexpected upstream response';
    default:
      return category;
  }
}

export function SarvamIntegrationDashboard({
  isAuthenticated,
  onToast,
}: SarvamIntegrationDashboardProps) {
  const [report, setReport] = useState<SarvamIntegrationHealthReport | null>(null);
  const [langReport, setLangReport] = useState<LanguageVerificationReport>(() =>
    buildLanguageVerificationReport()
  );
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [probeNotes, setProbeNotes] = useState<
    Record<string, { text: string; tone: 'success' | 'error' | 'warning'; latencyMs?: number }>
  >({});
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSubView, setActiveSubView] = useState<'products' | 'languages'>('products');

  const refreshHealth = useCallback(async () => {
    if (!isAuthenticated) {
      setReport(null);
      setLoadError('');
      setLangReport(buildLanguageVerificationReport());
      return;
    }
    setLoading(true);
    setLoadError('');
    try {
      const [healthData, langData] = await Promise.all([
        fetchSarvamIntegrationHealth(),
        fetchLanguageVerificationReport().catch(() => buildLanguageVerificationReport()),
      ]);
      setReport(healthData);
      setLangReport(langData);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load Sarvam integration status.'
      );
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const handleTestProduct = async (product: SarvamProductHealthItem) => {
    if (!isAuthenticated) {
      onToast('info', 'Sign in with Google first to run authenticated server tests.');
      return;
    }
    setTestingId(product.id);
    try {
      const res = await verifySarvamIntegration(product.id);
      setProbeNotes((prev) => ({
        ...prev,
        [product.id]: {
          text: res.probeSummary,
          tone: res.verified ? 'success' : 'warning',
          latencyMs: res.latencyMs,
        },
      }));
      await refreshHealth();
      onToast(
        res.verified ? 'success' : 'info',
        `${product.productName}: ${res.probeSummary}`
      );
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Verification failed.';
      setProbeNotes((prev) => ({
        ...prev,
        [product.id]: {
          text: message,
          tone: err instanceof ApiError && err.code === 'SETUP_REQUIRED' ? 'warning' : 'error',
        },
      }));
      await refreshHealth();
      onToast(
        err instanceof ApiError && err.code === 'SETUP_REQUIRED' ? 'info' : 'error',
        `${product.productName}: ${message}`
      );
    } finally {
      setTestingId(null);
    }
  };

  const filteredProducts = useMemo(() => {
    const items = report?.products ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((p) => {
      if (statusFilter !== 'all' && p.configState !== statusFilter) return false;
      if (!q) return true;
      return (
        p.productName.toLowerCase().includes(q) ||
        p.frontendFeature.toLowerCase().includes(q) ||
        p.apiEndpoint.toLowerCase().includes(q) ||
        p.supportedLanguages.toLowerCase().includes(q)
      );
    });
  }, [report, statusFilter, searchQuery]);

  return (
    <section
      id="sarvam-integration-dashboard"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-violet-700 dark:text-violet-400 shrink-0" />
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Sarvam AI Ecosystem Integration Dashboard
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-2xl leading-relaxed">
            Real-time server readiness across all 11 Sarvam AI capabilities (12 API &amp; SDK integrations).
            Statuses never show <span className="font-medium text-emerald-700 dark:text-emerald-400">Verified</span>{' '}
            merely because API keys exist — each product turns Verified only after a live upstream test or feature call succeeds.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex p-0.5 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => setActiveSubView('products')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                activeSubView === 'products'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Products (12)
            </button>
            <button
              type="button"
              onClick={() => setActiveSubView('languages')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                activeSubView === 'languages'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Languages className="w-3.5 h-3.5" />
              11 Languages
            </button>
          </div>

          <button
            type="button"
            onClick={refreshHealth}
            disabled={loading || !isAuthenticated}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Unauthenticated Notice */}
      {!isAuthenticated && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Sign in with Google to inspect live server integration status &amp; run manual tests
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              All Sarvam API keys and integration test routes require an authenticated Firebase session. You can still inspect the 11-language coverage matrix below.
            </p>
          </div>
        </div>
      )}

      {/* Summary Strip */}
      {isAuthenticated && report && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <SummaryStat
            label="Verified"
            value={report.summary.verified}
            total={report.summary.total}
            tone="emerald"
          />
          <SummaryStat
            label="Configured · Unverified"
            value={report.summary.configuredUnverified}
            total={report.summary.total}
            tone="violet"
          />
          <SummaryStat
            label="Setup Required"
            value={report.summary.setupRequired}
            total={report.summary.total}
            tone="amber"
          />
          <SummaryStat
            label="Errored"
            value={report.summary.errored}
            total={report.summary.total}
            tone="crimson"
          />
        </div>
      )}

      {/* Quota strip */}
      {isAuthenticated && report && report.usage.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {report.usage.map((q) => (
            <div
              key={q.tier}
              className="rounded-xl border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs"
            >
              <span className="capitalize font-medium text-slate-600 dark:text-slate-400">
                {q.tier} quota
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {q.usedToday}/{q.limitPerDay}
              </span>
            </div>
          ))}
        </div>
      )}

      {loadError && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
          {loadError}
        </div>
      )}

      {/* Products View */}
      {activeSubView === 'products' && isAuthenticated && (
        <>
          {/* Filter + Search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by product, view, or route..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'verified', label: 'Verified' },
                  { id: 'configured_unverified', label: 'Unverified' },
                  { id: 'setup_required', label: 'Setup Req.' },
                  { id: 'error', label: 'Error' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg font-medium border transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'border-violet-600 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {loading && !report ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-14 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/30 animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto -mx-2 px-2">
              <table className="w-full text-left border-collapse min-w-[920px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 pr-3">Product</th>
                    <th className="py-2.5 px-2">Inside TaskSaathi</th>
                    <th className="py-2.5 px-2">Backend Route &amp; Languages</th>
                    <th className="py-2.5 px-2">Status</th>
                    <th className="py-2.5 px-2">Last Verified</th>
                    <th className="py-2.5 pl-2 text-right">Test Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs align-top">
                  {filteredProducts.map((product) => {
                    const note = probeNotes[product.id];
                    const busy = testingId === product.id;
                    return (
                      <tr
                        key={product.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                      >
                        <td className="py-3 pr-3 max-w-[200px]">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <span>{product.productName}</span>
                            <a
                              href={product.docsUrl}
                              target="_blank"
                              rel="noreferrer"
                              title="Official Sarvam Docs"
                              className="text-slate-400 hover:text-violet-600 dark:hover:text-violet-400"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                            {product.capability}
                          </p>
                        </td>

                        <td className="py-3 px-2 max-w-[210px]">
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {product.frontendFeature}
                          </p>
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate" title={product.verificationTest}>
                            {product.verificationTest}
                          </p>
                        </td>

                        <td className="py-3 px-2 max-w-[250px]">
                          <p className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-words">
                            {product.apiEndpoint}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                            {product.supportedLanguages}
                          </p>
                        </td>

                        <td className="py-3 px-2 whitespace-nowrap">
                          <ConnectionStatusCell product={product} />
                          {product.missingEnvVars.length > 0 && (
                            <p className="text-[11px] font-mono text-amber-700 dark:text-amber-400 mt-1 whitespace-normal max-w-[160px]">
                              Needs: {product.missingEnvVars.join(', ')}
                            </p>
                          )}
                          {product.lastErrorCategory !== 'none' &&
                            product.lastErrorCategory !== 'not_configured' && (
                              <p className="text-[11px] font-medium text-red-600 dark:text-red-400 mt-1 whitespace-normal max-w-[180px]">
                                {formatErrorCategoryLabel(product.lastErrorCategory)}
                              </p>
                            )}
                          {note && (
                            <p
                              className={`text-[11px] mt-1 whitespace-normal max-w-[180px] leading-snug ${
                                note.tone === 'success'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : note.tone === 'warning'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {note.text}
                              {typeof note.latencyMs === 'number' && note.latencyMs > 0
                                ? ` (${note.latencyMs}ms)`
                                : ''}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-2 whitespace-nowrap font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                          {formatTimestamp(product.lastVerifiedAt)}
                        </td>

                        <td className="py-3 pl-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleTestProduct(product)}
                            disabled={busy || testingId !== null}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3 h-3" />
                            )}
                            {busy ? 'Testing...' : 'Test'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredProducts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                        No Sarvam integrations match the current filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* 11-Language Cross-Product Verification Report */}
      {activeSubView === 'languages' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Total Languages</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-white mt-0.5">
                {langReport.totalLanguages} ({langReport.indianLanguagesCount} Indian + EN)
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">UI Locale Parity</p>
              <p className="font-mono tabular-nums text-lg font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                {langReport.summary.allElevenUiComplete ? '11 / 11 Complete' : 'Incomplete'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Odia (od-IN) Routing</p>
              <p className="text-xs font-medium text-slate-900 dark:text-white mt-1">
                Mayura excludes{' '}
                <span className="font-mono">{langReport.summary.mayuraExcludedCodes.join(', ')}</span> → auto-routes to Sarvam Translate
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3">
              <p className="text-slate-500 dark:text-slate-400">Dubbing &amp; Audio</p>
              <p className="text-xs font-medium text-slate-900 dark:text-white mt-1">
                Saaras, Dictate, Bulbul &amp; Studio cover all 11 languages
              </p>
            </div>
          </div>

          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse min-w-[980px]">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Language</th>
                  <th className="py-2 px-2">UI</th>
                  <th className="py-2 px-2">105B / Prism / Embed</th>
                  <th className="py-2 px-2">Saaras &amp; Dictate</th>
                  <th className="py-2 px-2">Bulbul v4</th>
                  <th className="py-2 px-2">Mayura</th>
                  <th className="py-2 px-2">Sarvam Translate</th>
                  <th className="py-2 px-2">Doc AI &amp; Dubbing</th>
                  <th className="py-2 pl-2">Voice Agents</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {langReport.languages.map((row) => (
                  <tr key={row.code} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {row.nativeName}{' '}
                        <span className="text-slate-500 dark:text-slate-400 font-normal">
                          ({row.englishName})
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">{row.code}</div>
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.uiLocaleSupported ? 'supported' : 'unsupported'} />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.sarvam105b} />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.saarasStt} />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.bulbulTts} />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel
                        state={row.mayuraTranslate}
                        fallbackText="Excl. (auto-routes)"
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.sarvamTranslate} />
                    </td>
                    <td className="py-2.5 px-2">
                      <SupportStateLabel state={row.contentStudioDubbing} />
                    </td>
                    <td className="py-2.5 pl-2">
                      <SupportStateLabel state={row.voiceAgents} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

function SummaryStat({
  label,
  value,
  total,
  tone,
}: {
  label: string;
  value: number;
  total: number;
  tone: 'emerald' | 'violet' | 'amber' | 'crimson';
}) {
  const colorClass =
    tone === 'emerald'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'violet'
        ? 'text-violet-700 dark:text-violet-400'
        : tone === 'amber'
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-red-700 dark:text-red-400';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-3">
      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`text-xl font-display font-bold font-mono tabular-nums mt-0.5 ${colorClass}`}>
        {value}
        <span className="text-xs font-normal text-slate-400">/{total}</span>
      </p>
    </div>
  );
}

function ConnectionStatusCell({ product }: { product: SarvamProductHealthItem }) {
  if (product.configState === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Verified
      </span>
    );
  }
  if (product.configState === 'configured_unverified') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-violet-700 dark:text-violet-300">
        <Clock className="w-3.5 h-3.5 shrink-0" />
        Configured · Unverified
      </span>
    );
  }
  if (product.configState === 'setup_required') {
    return (
      <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Setup Required
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
      Error
    </span>
  );
}

function SupportStateLabel({
  state,
  fallbackText,
}: {
  state: LanguageSupportState;
  fallbackText?: string;
}) {
  if (state === 'supported') {
    return (
      <span className="text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
        Supported
      </span>
    );
  }
  if (state === 'workspace_configured') {
    return (
      <span className="text-slate-600 dark:text-slate-300 whitespace-nowrap">
        Workspace cfg
      </span>
    );
  }
  if (state === 'routed_fallback') {
    return (
      <span className="text-violet-700 dark:text-violet-300 whitespace-nowrap">
        Auto-routed
      </span>
    );
  }
  return (
    <span className="text-amber-700 dark:text-amber-400 whitespace-nowrap">
      {fallbackText ?? 'Unsupported'}
    </span>
  );
}
