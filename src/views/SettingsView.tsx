import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Bell, Database, LogOut, Moon, RefreshCw, Sun, Trash2, Volume2 } from 'lucide-react';
import {
  type BulbulSpeakerId,
  type FirestoreConnectionStatus,
  type HealthStatus,
  type SupportedLanguageCode,
  type UserPreferences,
} from '../types';
import {
  MULTILINGUAL_LANGUAGES,
  getLanguageMeta,
  getRecommendedSpeakersForLanguage,
} from '../lib/languages';
import { synthesizeSpeech } from '../lib/api';
import { useI18n } from '../i18n';
import { LanguageMatrix } from '../components/LanguageMatrix';
import { SarvamIntegrationDashboard } from '../components/SarvamIntegrationDashboard';

interface SettingsViewProps {
  user: User | null;
  isDemoMode: boolean;
  preferences: UserPreferences;
  health: HealthStatus | null;
  healthError: string;
  firebaseConfigPresent: boolean;
  firestoreStatus: FirestoreConnectionStatus;
  onRecheckConnections: () => Promise<void>;
  demoTaskCount: number;
  demoBusy: boolean;
  onUpdatePreferences: (partial: Partial<UserPreferences>) => Promise<void>;
  onSignInGoogle: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onLoadDemoTasks: () => Promise<void>;
  onClearDemoTasks: () => Promise<void>;
  onClearAllHistory: () => void;
  onToast: (tone: 'success' | 'error' | 'info', text: string) => void;
}

export function SettingsView({
  user,
  isDemoMode,
  preferences,
  health,
  healthError,
  firebaseConfigPresent,
  firestoreStatus,
  onRecheckConnections,
  demoTaskCount,
  demoBusy,
  onUpdatePreferences,
  onSignInGoogle,
  onSignOut,
  onLoadDemoTasks,
  onClearDemoTasks,
  onClearAllHistory,
  onToast,
}: SettingsViewProps) {
  const { t } = useI18n();
  const [testingVoice, setTestingVoice] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);

  const recommendedSpeakers = getRecommendedSpeakersForLanguage(preferences.preferredLanguage);
  const activeLanguageMeta = getLanguageMeta(preferences.preferredLanguage);

  const handleToggleNotifications = async () => {
    try {
      if (!preferences.notificationsEnabled) {
        if (typeof Notification === 'undefined') {
          onToast('info', 'Browser notifications are not supported on this device. In-app reminders will still appear.');
          await onUpdatePreferences({ notificationsEnabled: true });
          return;
        }
        const permission = await Notification.requestPermission();
        if (permission === 'granted') {
          await onUpdatePreferences({ notificationsEnabled: true });
          onToast('success', 'Browser notifications enabled while TaskSaathi is open.');
        } else {
          onToast('info', 'Notification permission was not granted. In-app reminders remain active.');
        }
      } else {
        await onUpdatePreferences({ notificationsEnabled: false });
        onToast('info', 'Browser notifications turned off.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update notification preferences.');
    }
  };

  const handleRecheck = async () => {
    setRechecking(true);
    try {
      await onRecheckConnections();
    } finally {
      setRechecking(false);
    }
  };

  const handleTestVoice = async () => {
    if (isDemoMode) {
      onToast('info', t.validation.signInRequired);
      return;
    }
    setTestingVoice(true);
    try {
      const sampleText = activeLanguageMeta.voicePreviewSample;
      const res = await synthesizeSpeech({
        text: sampleText,
        language_code: preferences.preferredLanguage,
        speaker: preferences.ttsSpeaker,
        pace: playbackSpeed,
      });
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        const binary = atob(res.audioBase64);
        bytes = new Uint8Array(new ArrayBuffer(binary.length));
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
      } catch {
        throw new Error('Received corrupted audio data from the voice service. Please try again.');
      }
      const url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || 'audio/wav' }));
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : t.errors.voiceFailed);
    } finally {
      setTestingVoice(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {t.settings.title}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          {t.settings.subtitle}
        </p>
      </div>

      {/* Profile & Account */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
          {t.settings.accountHeading}
        </h2>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'User avatar'}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 font-display font-bold flex items-center justify-center shrink-0">
                {(user?.displayName || 'D').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="font-semibold text-slate-900 dark:text-white truncate">
                {user?.displayName || 'Demo Preview User'}
              </p>
              <p className="text-sm text-slate-500 dark:text-slate-400 truncate">
                {user?.email || 'Local demo session — not synced to cloud'}
              </p>
            </div>
          </div>

          {user ? (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              {t.app.signOut}
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignInGoogle}
              className="inline-flex items-center justify-center px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium whitespace-nowrap"
            >
              {t.auth.googleBtn}
            </button>
          )}
        </div>
      </section>

      {/* Appearance & Language */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.settings.languageHeading}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {t.settings.languageDesc}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <div>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{t.settings.appearanceHeading}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Switch between light neutral and deep slate dark mode
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => onUpdatePreferences({ theme: 'light' })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                preferences.theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              {t.settings.lightMode}
            </button>
            <button
              type="button"
              onClick={() => onUpdatePreferences({ theme: 'dark' })}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                preferences.theme === 'dark'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              {t.settings.darkMode}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="pref-lang" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              {t.nav.languageLabel}
            </label>
            <select
              id="pref-lang"
              value={preferences.preferredLanguage}
              onChange={(e) => onUpdatePreferences({ preferredLanguage: e.target.value as SupportedLanguageCode })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            >
              {MULTILINGUAL_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.englishName})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-speaker" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              {t.settings.voiceLabel}
            </label>
            <select
              id="pref-speaker"
              value={preferences.ttsSpeaker}
              onChange={(e) => onUpdatePreferences({ ttsSpeaker: e.target.value as BulbulSpeakerId })}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            >
              {recommendedSpeakers.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="pref-speed" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              {t.settings.speedLabel}
            </label>
            <select
              id="pref-speed"
              value={String(playbackSpeed)}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-violet-600"
            >
              <option value="0.75">0.75x (Slow)</option>
              <option value="1">1.0x (Normal)</option>
              <option value="1.25">1.25x (Brisk)</option>
              <option value="1.5">1.5x (Fast)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
            <span className="font-medium text-slate-700 dark:text-slate-300">{activeLanguageMeta.nativeName}:</span>{' '}
            &ldquo;{activeLanguageMeta.voicePreviewSample}&rdquo;
          </p>
          <button
            type="button"
            onClick={handleTestVoice}
            disabled={testingVoice || !health?.sarvamConfigured || isDemoMode}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap disabled:opacity-50"
          >
            <Volume2 className="w-4 h-4" />
            {testingVoice ? t.common.loading : t.settings.testVoiceBtn}
          </button>
        </div>
      </section>

      <SarvamIntegrationDashboard
        isAuthenticated={Boolean(user) && !isDemoMode}
        onToast={onToast}
      />

      <LanguageMatrix sarvamConfigured={Boolean(health?.sarvamConfigured)} />

      {/* Notifications */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Bell className="w-5 h-5 text-violet-700 dark:text-violet-400 mt-0.5 shrink-0" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Active Browser Reminders
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xl leading-relaxed">
                When enabled, TaskSaathi displays browser notifications while the app tab is open.
                Ordinary browser timers do not deliver alerts after closing the browser; the reminders
                collection is structured to support future Firebase Cloud Messaging server delivery.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleNotifications}
            className={`px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              preferences.notificationsEnabled
                ? 'bg-violet-700 hover:bg-violet-800 text-white'
                : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {preferences.notificationsEnabled ? 'Enabled' : 'Enable'}
          </button>
        </div>
      </section>

      {/* Connection Status */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Service &amp; Connection Status
          </h2>
          <button
            type="button"
            onClick={handleRecheck}
            disabled={rechecking || firestoreStatus.state === 'checking'}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${rechecking ? 'animate-spin' : ''}`} />
            {rechecking ? 'Checking...' : 'Check Status'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40">
            <p className="text-xs text-slate-500 dark:text-slate-400">Sarvam AI Backend</p>
            <p className="font-semibold text-slate-900 dark:text-white mt-1">
              {healthError
                ? 'Backend unreachable'
                : !health
                  ? 'Checking...'
                  : health.sarvamConfigured
                    ? 'SARVAM_API_KEY configured on server'
                    : 'Not configured (SARVAM_API_KEY missing)'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {healthError || 'Models: sarvam-105b · saaras:v4 · bulbul:v4-flash'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40">
            <p className="text-xs text-slate-500 dark:text-slate-400">Firebase Project Configuration</p>
            <p className="font-semibold text-slate-900 dark:text-white mt-1">
              {firebaseConfigPresent ? 'Valid config present' : 'Missing or placeholder config'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Server token verifier:{' '}
              {healthError
                ? 'Unavailable'
                : !health
                  ? 'Checking...'
                  : health.firebaseAuthVerifierReady
                    ? 'Ready'
                    : 'Not initialized'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40">
            <p className="text-xs text-slate-500 dark:text-slate-400">Authentication Status</p>
            <p className="font-semibold text-slate-900 dark:text-white mt-1">
              {user
                ? user.emailVerified
                  ? 'Signed in (Google · email verified)'
                  : 'Signed in (email not verified)'
                : isDemoMode
                  ? 'Demo preview (not signed in)'
                  : 'Signed out'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {user
                ? user.emailVerified
                  ? 'Eligible to read and write your private Firestore records.'
                  : 'Firestore security rules require a verified email for account data access.'
                : 'Sign in with Google to enable cloud sync and AI/voice endpoints.'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40">
            <p className="text-xs text-slate-500 dark:text-slate-400">Cloud Firestore Availability</p>
            <p
              className={`font-semibold mt-1 ${
                firestoreStatus.state === 'reachable'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : firestoreStatus.state === 'checking'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-red-700 dark:text-red-400'
              }`}
            >
              {firestoreStatus.state === 'reachable'
                ? 'Reachable'
                : firestoreStatus.state === 'checking'
                  ? 'Checking live server...'
                  : firestoreStatus.state === 'offline'
                    ? 'Offline / unreachable'
                    : firestoreStatus.state === 'unconfigured'
                      ? 'Not configured'
                      : firestoreStatus.state === 'not_found'
                        ? 'Database not found'
                        : 'Connection error'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {firestoreStatus.message}
              {firestoreStatus.checkedAt ? ` (Checked ${firestoreStatus.checkedAt})` : ''}
            </p>
          </div>
        </div>
      </section>

      {/* Data Controls */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Database className="w-5 h-5 text-slate-600 dark:text-slate-400" />
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Account Data Controls
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {user && (
            <button
              type="button"
              onClick={onLoadDemoTasks}
              disabled={demoBusy}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap disabled:opacity-50"
            >
              {demoBusy ? 'Working...' : 'Load Sample Tasks & Plan'}
            </button>
          )}
          {demoTaskCount > 0 && (
            <button
              type="button"
              onClick={onClearDemoTasks}
              disabled={demoBusy}
              className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap disabled:opacity-50"
            >
              Remove Sample Tasks ({demoTaskCount})
            </button>
          )}
          <button
            type="button"
            onClick={onClearAllHistory}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-medium whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Focus History
          </button>
        </div>
      </section>
    </div>
  );
}
