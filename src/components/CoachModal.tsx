import { useState } from 'react';
import { HeartHandshake, Loader2, Timer, X } from 'lucide-react';
import type { CoachResponse, SupportedLanguageCode } from '../types';
import { askProcrastinationCoach } from '../lib/api';

interface CoachModalProps {
  open: boolean;
  language: SupportedLanguageCode;
  sarvamConfigured: boolean;
  onClose: () => void;
  onStartFiveMinFocus: (taskTitle: string) => void;
}

const FEELINGS: Array<{ id: 'overwhelmed' | 'distracted' | 'confused' | 'unmotivated'; label: string }> = [
  { id: 'overwhelmed', label: 'Overwhelmed' },
  { id: 'distracted', label: 'Distracted' },
  { id: 'confused', label: 'Confused' },
  { id: 'unmotivated', label: 'Unmotivated' },
];

export function CoachModal({
  open,
  language,
  sarvamConfigured,
  onClose,
  onStartFiveMinFocus,
}: CoachModalProps) {
  const [struggle, setStruggle] = useState('');
  const [feeling, setFeeling] = useState<'overwhelmed' | 'distracted' | 'confused' | 'unmotivated'>('overwhelmed');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [reply, setReply] = useState<CoachResponse | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!struggle.trim()) {
      setError('Tell me what task you are finding hard to start.');
      return;
    }
    setLoading(true);
    setError('');
    setReply(null);
    try {
      const res = await askProcrastinationCoach({
        struggle: struggle.trim(),
        feeling,
        language,
      });
      setReply(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach the coaching assistant.');
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setReply(null);
    setError('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-modal-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-6">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <HeartHandshake className="w-5 h-5 text-violet-700 dark:text-violet-400" />
            <h2 id="coach-modal-title" className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
              Procrastination Coach
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close coach"
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 max-h-[80vh] overflow-y-auto">
          {!sarvamConfigured && (
            <div className="mb-4 px-4 py-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              Live Sarvam 105B coaching requires <code className="font-mono">SARVAM_API_KEY</code> in Settings &rarr; Secrets.
              You can still start a 5-minute focus sprint anytime.
            </div>
          )}

          {!reply ? (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div>
                <label htmlFor="coach-struggle" className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5">
                  What are you struggling to get started on?
                </label>
                <textarea
                  id="coach-struggle"
                  rows={3}
                  value={struggle}
                  onChange={(e) => setStruggle(e.target.value)}
                  maxLength={600}
                  placeholder="e.g., Studying chapter 5 for my exam tomorrow"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600 resize-none"
                />
              </div>

              <div>
                <span className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-2">
                  How are you feeling about it right now?
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {FEELINGS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFeeling(item.id)}
                      className={`px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-colors whitespace-nowrap ${
                        feeling === item.id
                          ? 'border-violet-700 bg-violet-50 dark:bg-violet-950/50 text-violet-800 dark:text-violet-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onStartFiveMinFocus(struggle.trim() || 'Quick 5-minute start');
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
                >
                  <Timer className="w-4 h-4" />
                  Start 5-Minute Focus
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {loading && <Loader2 className="w-4 h-4 animate-spin" />}
                  {loading ? 'Thinking...' : 'Get Supportive Plan'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="pb-4 border-b border-slate-200 dark:border-slate-800">
                <p className="text-sm font-medium text-violet-700 dark:text-violet-400 mb-1">
                  You have got this
                </p>
                <p className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed">
                  {reply.encouragement}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  A gentler approach
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {reply.guidance}
                </p>
              </div>

              <div className="p-4 rounded-xl bg-violet-50 dark:bg-violet-950/35 border border-violet-200 dark:border-violet-900">
                <p className="text-xs font-semibold text-violet-800 dark:text-violet-300 mb-1">
                  One 5-minute action right now
                </p>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {reply.fiveMinuteAction}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Tiny steps to break the block
                </h3>
                <ol className="space-y-2 list-decimal list-inside text-sm text-slate-700 dark:text-slate-300">
                  {reply.microSteps.map((step, i) => (
                    <li key={i} className="leading-snug">
                      {step}
                    </li>
                  ))}
                </ol>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
                >
                  Ask another
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onStartFiveMinFocus(struggle.trim() || reply.fiveMinuteAction);
                    onClose();
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors whitespace-nowrap"
                >
                  <Timer className="w-4 h-4" />
                  Start 5-Minute Focus
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
