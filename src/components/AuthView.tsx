import { CalendarCheck2, CheckSquare, Compass, Mic, Timer } from 'lucide-react';
import { useState } from 'react';

interface AuthViewProps {
  onSignInGoogle: () => Promise<void>;
  onTryDemo: () => void;
  signingIn: boolean;
  authError: string;
}

export function AuthView({ onSignInGoogle, onTryDemo, signingIn, authError }: AuthViewProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
        <div className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          TaskSaathi
        </div>
        <button
          type="button"
          onClick={onSignInGoogle}
          disabled={signingIn}
          className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium hover:bg-slate-800 dark:hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {signingIn ? 'Signing in...' : 'Sign in'}
        </button>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 lg:py-12 grid lg:grid-cols-12 gap-10 items-stretch">
        <section className="lg:col-span-6 flex flex-col justify-center">
          <p className="text-sm font-medium text-violet-700 dark:text-violet-400 mb-3">
            Small steps. Real progress.
          </p>
          <h1
            className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.1] mb-5"
            style={{ textWrap: 'balance' }}
          >
            Your calm daily workspace for tasks, plans, and deep focus.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl mb-8">
            Turn scattered to-dos into realistic schedules, break overwhelming work into actionable steps,
            capture tasks by voice, and stay steady with focused Pomodoro sessions.
          </p>

          <div className="flex flex-wrap items-center gap-3 mb-6">
            <button
              type="button"
              onClick={onSignInGoogle}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-3 px-6 py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.8 10.2h-9.8v3.9h5.6c-.2 1.3-1.5 3.9-5.6 3.9-3.4 0-6.1-2.8-6.1-6.2s2.7-6.2 6.1-6.2c1.9 0 3.2.8 3.9 1.5l2.7-2.6C16.9 2.9 14.7 2 12 2 6.5 2 2 6.5 2 12s4.5 10 10 10c5.8 0 9.6-4.1 9.6-9.8 0-.7-.1-1.3-.2-2z"
                />
              </svg>
              {signingIn ? 'Connecting to Google...' : 'Continue with Google'}
            </button>
            <button
              type="button"
              onClick={onTryDemo}
              className="inline-flex items-center justify-center px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium transition-colors whitespace-nowrap"
            >
              Try Demo Workspace
            </button>
          </div>

          {authError && (
            <p className="text-sm text-red-600 dark:text-red-400 mb-6" role="alert">
              {authError}
            </p>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-500">
            Demo mode previews sample tasks locally without saving to the cloud. Sign in with Google to sync
            your tasks, plans, and focus history securely.
          </p>

          <div className="mt-10 pt-8 border-t border-slate-200 dark:border-slate-800 grid sm:grid-cols-2 gap-4 text-sm">
            <div className="flex items-start gap-3">
              <CalendarCheck2 className="w-4 h-4 text-violet-700 dark:text-violet-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">Realistic AI schedules</div>
                <div className="text-slate-500 dark:text-slate-400 text-xs">Fits cleanly inside your available hours</div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <CheckSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">Actionable breakdowns</div>
                <div className="text-slate-500 dark:text-slate-400 text-xs">Turn big tasks into 3 to 8 clear steps</div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Timer className="w-4 h-4 text-violet-700 dark:text-violet-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">Pomodoro focus timer</div>
                <div className="text-slate-500 dark:text-slate-400 text-xs">Accurate clock tracking with history</div>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Mic className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-medium text-slate-900 dark:text-slate-100">Multilingual voice</div>
                <div className="text-slate-500 dark:text-slate-400 text-xs">Indian languages via Sarvam AI</div>
              </div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 flex items-stretch">
          <div className="relative w-full rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 min-h-[320px] lg:min-h-[480px]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/tasksaathi_workspace_hero_1798205202969.jpg"
                alt="Minimalist calm study desk at morning daylight"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-slate-200 p-8">
                <Compass className="w-12 h-12 mb-3 text-violet-300" />
                <span className="font-display text-lg font-medium">TaskSaathi Workspace</span>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent p-6 sm:p-8 text-white">
              <p className="text-xs text-slate-200 mb-1">Daily rhythm</p>
              <p className="font-display text-lg sm:text-xl font-semibold leading-snug max-w-md">
                Plan realistically, start with one small action, and finish the day with clarity.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
