import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getCountFromServer,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BarChart3,
  Bell,
  CalendarRange,
  CheckSquare,
  HeartHandshake,
  Inbox,
  LayoutDashboard,
  Menu,
  Mic,
  Settings,
  Timer,
  X,
} from 'lucide-react';
import {
  auth,
  checkFirestoreConnection,
  db,
  firebaseConfigValid,
  formatFirestoreErrorMessage,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';
import { fetchHealth } from './lib/api';
import { makeSafeId, todayDateKey } from './lib/dates';
import { buildDemoPlan, buildDemoTasks } from './lib/demoData';
import {
  sanitizeDateKey,
  sanitizeReminderTime,
  sanitizeSlots,
  sanitizeString,
  sanitizeSubtasks,
  sanitizeTimeKey,
} from './lib/validation';
import {
  buildReminderDeliveryKey,
  computeReminderTransitionOnToggle,
  findDuePendingReminders,
  getCanonicalReminderId,
  getDisplayableReminderTasks,
  resolveReminderStatusOnSave,
} from './lib/reminders';
import {
  buildDemoCaptureItems,
  loadCaptureInbox,
  loadMissionMetaMap,
  saveCaptureInbox,
  saveMissionMetaMap,
} from './lib/missions';
import type {
  CaptureItem,
  DailyPlanItem,
  ExtractedMissionCandidate,
  FirestoreConnectionStatus,
  FocusModeType,
  FocusSessionItem,
  HealthStatus,
  MissionBriefingResponse,
  MissionStage,
  NavTab,
  PlanSlot,
  ReminderItem,
  TaskCategory,
  TaskItem,
  TaskMissionMeta,
  TaskPriority,
  UserPreferences,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastStack, type ToastMessage } from './components/Toast';
import { ConfirmDialog } from './components/ConfirmDialog';
import { AuthView } from './components/AuthView';
import { TaskModal, type TaskFormPayload } from './components/TaskModal';
import { CoachModal } from './components/CoachModal';
import { DashboardView } from './views/DashboardView';
import { CaptureInboxView } from './views/CaptureInboxView';
import { TasksView } from './views/TasksView';
import { PlannerView } from './views/PlannerView';
import { FocusView } from './views/FocusView';
import { VoiceView } from './views/VoiceView';
import { InsightsView } from './views/InsightsView';
import { SettingsView } from './views/SettingsView';

const DEFAULT_PREFERENCES = (ownerId: string): UserPreferences => ({
  ownerId,
  preferredLanguage: 'en-IN',
  ttsSpeaker: 'shubh_enhi_ads',
  ttsAutoSpeak: false,
  theme: 'light',
  notificationsEnabled: false,
  defaultFocusMinutes: 25,
  defaultShortBreakMinutes: 5,
  defaultLongBreakMinutes: 15,
  workdayStart: '09:00',
  workdayEnd: '18:00',
  preferredBreakMinutes: 10,
});

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Mission Control', icon: LayoutDashboard },
  { id: 'capture', label: 'Capture Inbox', icon: Inbox },
  { id: 'tasks', label: 'Mission Board', icon: CheckSquare },
  { id: 'planner', label: 'Plan Studio', icon: CalendarRange },
  { id: 'voice', label: 'Talk to Saathi', icon: Mic },
  { id: 'focus', label: 'Focus & Recap', icon: Timer },
  { id: 'insights', label: 'Insights', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function TaskSaathiApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [remindersDrawerOpen, setRemindersDrawerOpen] = useState(false);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState('');
  const [firestoreStatus, setFirestoreStatus] = useState<FirestoreConnectionStatus>({
    state: 'checking',
    message: 'Checking live Firestore availability...',
    checkedAt: null,
  });
  const [preferences, setPreferences] = useState<UserPreferences>(DEFAULT_PREFERENCES('guest'));

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [dailyPlans, setDailyPlans] = useState<DailyPlanItem[]>([]);
  const [focusSessions, setFocusSessions] = useState<FocusSessionItem[]>([]);
  const [reminders, setReminders] = useState<ReminderItem[]>([]);

  // Scalable progressive pagination bounds (starts generous, expands on demand with exact server counts)
  const [tasksLimit, setTasksLimit] = useState(200);
  const [plansLimit, setPlansLimit] = useState(50);
  const [focusLimit, setFocusLimit] = useState(250);
  const [remindersLimit, setRemindersLimit] = useState(100);
  const [hasMoreTasks, setHasMoreTasks] = useState(false);
  const [hasMorePlans, setHasMorePlans] = useState(false);
  const [hasMoreFocusSessions, setHasMoreFocusSessions] = useState(false);
  const [totalTaskCount, setTotalTaskCount] = useState<number | null>(null);
  const [totalFocusCount, setTotalFocusCount] = useState<number | null>(null);

  const [dataLoading, setDataLoading] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [savingTask, setSavingTask] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<TaskItem | null>(null);
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [focusPreset, setFocusPreset] = useState<{ minutes: number; title: string } | null>(null);
  const [pendingAudioBlob, setPendingAudioBlob] = useState<Blob | null>(null);
  const [pendingAudioDuration, setPendingAudioDuration] = useState<number | null>(null);
  const [missionMetaMap, setMissionMetaMap] = useState<Record<string, TaskMissionMeta>>({});
  const [captures, setCaptures] = useState<CaptureItem[]>([]);
  const [cachedBriefing, setCachedBriefing] = useState<MissionBriefingResponse | null>(null);
  const [plannerPrefillNonce, setPlannerPrefillNonce] = useState(0);

  const deliveredIdsRef = useRef<Set<string>>(new Set());
  const isDemoModeRef = useRef(false);
  const lastUidRef = useRef<string | null>(null);

  const clearUserScopedState = useCallback(() => {
    setTasks([]);
    setDailyPlans([]);
    setFocusSessions([]);
    setReminders([]);
    setMissionMetaMap({});
    setCaptures([]);
    setCachedBriefing(null);
    setPlannerPrefillNonce(0);
    setPreferences(DEFAULT_PREFERENCES('guest'));
    setHasMoreTasks(false);
    setHasMorePlans(false);
    setHasMoreFocusSessions(false);
    setTotalTaskCount(null);
    setTotalFocusCount(null);
    setTasksLimit(200);
    setPlansLimit(50);
    setFocusLimit(250);
    setRemindersLimit(100);
    setEditingTask(null);
    setTaskModalOpen(false);
    setDeleteTarget(null);
    setClearHistoryOpen(false);
    setFocusPreset(null);
    setPendingAudioBlob(null);
    setPendingAudioDuration(null);
    deliveredIdsRef.current.clear();
  }, []);

  // Load UID-scoped Mission Board metadata & Capture Inbox from localStorage when user changes.
  useEffect(() => {
    if (!user || isDemoMode) return;
    setMissionMetaMap(loadMissionMetaMap(user.uid));
    setCaptures(loadCaptureInbox(user.uid));
  }, [user, isDemoMode]);

  useEffect(() => {
    isDemoModeRef.current = isDemoMode;
  }, [isDemoMode]);

  const pushToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = makeSafeId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshConnectionStatus = useCallback(async () => {
    setFirestoreStatus((prev) => ({
      ...prev,
      state: 'checking',
      message: 'Checking live Firestore availability...',
    }));
    const [healthResult, dbStatus] = await Promise.allSettled([
      fetchHealth(),
      checkFirestoreConnection(),
    ]);

    if (healthResult.status === 'fulfilled') {
      setHealth(healthResult.value);
      setHealthError('');
    } else {
      setHealth(null);
      setHealthError(
        healthResult.reason instanceof Error
          ? healthResult.reason.message
          : 'Could not reach the backend server.'
      );
    }

    if (dbStatus.status === 'fulfilled') {
      setFirestoreStatus(dbStatus.value);
    } else {
      setFirestoreStatus({
        state: 'error',
        message: 'Could not check Firestore connectivity.',
        checkedAt: new Date().toLocaleTimeString(),
      });
    }
  }, []);

  // Sync Tailwind v4 dark class on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', preferences.theme === 'dark');
  }, [preferences.theme]);

  // Run one-time backend health and live Firestore reachability check on mount
  useEffect(() => {
    void refreshConnectionStatus();
  }, [refreshConnectionStatus]);

  // Observe Firebase Auth state (subscribed once) and isolate every account switch / sign-out.
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      const nextUid = nextUser?.uid ?? null;
      if (lastUidRef.current !== null && lastUidRef.current !== nextUid) {
        clearUserScopedState();
      }
      lastUidRef.current = nextUid;

      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        setIsDemoMode(false);
        if (!nextUser.emailVerified) {
          clearUserScopedState();
          pushToast(
            'error',
            'Your Google email is not verified. Firestore security rules require a verified email.'
          );
          return;
        }
        const uid = nextUser.uid;
        try {
          const userDocRef = doc(db, 'users', uid);
          const snap = await getDoc(userDocRef);
          if (lastUidRef.current !== uid) return;
          if (!snap.exists()) {
            await setDoc(userDocRef, {
              uid,
              email: (nextUser.email || 'user@example.com').slice(0, 254),
              displayName: (nextUser.displayName || 'TaskSaathi User').slice(0, 120),
              photoURL: (nextUser.photoURL && nextUser.photoURL.startsWith('https://') ? nextUser.photoURL : '').slice(0, 1024),
              demoSeeded: false,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(userDocRef, {
              email: (nextUser.email || 'user@example.com').slice(0, 254),
              displayName: (nextUser.displayName || 'TaskSaathi User').slice(0, 120),
              photoURL: (nextUser.photoURL && nextUser.photoURL.startsWith('https://') ? nextUser.photoURL : '').slice(0, 1024),
              updatedAt: serverTimestamp(),
            });
          }

          const prefRef = doc(db, 'userPreferences', uid);
          const prefSnap = await getDoc(prefRef);
          if (lastUidRef.current !== uid) return;
          if (!prefSnap.exists()) {
            const initial = DEFAULT_PREFERENCES(uid);
            await setDoc(prefRef, {
              ...initial,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            setPreferences(initial);
          } else {
            const data = prefSnap.data() as Partial<UserPreferences>;
            setPreferences({ ...DEFAULT_PREFERENCES(uid), ...data, ownerId: uid });
          }
        } catch (err) {
          pushToast('error', formatFirestoreErrorMessage(err));
          try {
            handleFirestoreError(err, OperationType.WRITE, 'users');
          } catch {
            // Structured error already logged via handleFirestoreError
          }
        }
      } else if (!isDemoModeRef.current) {
        clearUserScopedState();
      }
    });
    return unsub;
  }, [clearUserScopedState, pushToast]);

  // Attach owner-scoped real-time Firestore listeners with progressive limits & exact count checks
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;
    const uid = user.uid;
    let cancelled = false;
    setDataLoading(true);

    const onListenerError = (err: unknown, path: string) => {
      if (cancelled) return;
      setDataLoading(false);
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Structured error already logged
      }
    };

    const fetchExactCount = async (colName: 'tasks' | 'focusSessions', setter: (n: number | null) => void) => {
      try {
        const countSnap = await getCountFromServer(
          query(collection(db, colName), where('ownerId', '==', uid))
        );
        if (!cancelled) {
          setter(countSnap.data().count);
        }
      } catch {
        // Non-fatal: UI still shows "more records available" indicator
      }
    };

    const tasksQuery = query(collection(db, 'tasks'), where('ownerId', '==', uid), limit(tasksLimit));
    const unsubTasks = onSnapshot(
      tasksQuery,
      (snapshot) => {
        if (cancelled) return;
        const list: TaskItem[] = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<TaskItem, 'id'>),
        }));
        setTasks(list);
        const maybeMore = snapshot.size >= tasksLimit;
        setHasMoreTasks(maybeMore);
        if (maybeMore) {
          void fetchExactCount('tasks', setTotalTaskCount);
        } else {
          setTotalTaskCount(snapshot.size);
        }
        setDataLoading(false);
      },
      (err) => onListenerError(err, 'tasks')
    );

    const plansQuery = query(collection(db, 'dailyPlans'), where('ownerId', '==', uid), limit(plansLimit));
    const unsubPlans = onSnapshot(
      plansQuery,
      (snapshot) => {
        if (cancelled) return;
        setDailyPlans(
          snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<DailyPlanItem, 'id'>) }))
        );
        setHasMorePlans(snapshot.size >= plansLimit);
      },
      (err) => onListenerError(err, 'dailyPlans')
    );

    const focusQuery = query(collection(db, 'focusSessions'), where('ownerId', '==', uid), limit(focusLimit));
    const unsubFocus = onSnapshot(
      focusQuery,
      (snapshot) => {
        if (cancelled) return;
        const rows = snapshot.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FocusSessionItem, 'id'>),
        }));
        rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        setFocusSessions(rows);
        const maybeMore = snapshot.size >= focusLimit;
        setHasMoreFocusSessions(maybeMore);
        if (maybeMore) {
          void fetchExactCount('focusSessions', setTotalFocusCount);
        } else {
          setTotalFocusCount(snapshot.size);
        }
      },
      (err) => onListenerError(err, 'focusSessions')
    );

    const remQuery = query(collection(db, 'reminders'), where('ownerId', '==', uid), limit(remindersLimit));
    const unsubRem = onSnapshot(
      remQuery,
      (snapshot) => {
        if (cancelled) return;
        setReminders(
          snapshot.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ReminderItem, 'id'>) }))
        );
      },
      (err) => onListenerError(err, 'reminders')
    );

    return () => {
      cancelled = true;
      unsubTasks();
      unsubPlans();
      unsubFocus();
      unsubRem();
    };
  }, [authReady, user, tasksLimit, plansLimit, focusLimit, remindersLimit, pushToast]);

  // Active-tab reminder checker (keys delivery by taskId + reminderTime and syncs both records atomically)
  useEffect(() => {
    const checkDueReminders = () => {
      const dueList = findDuePendingReminders(tasks, Date.now(), deliveredIdsRef.current);
      if (dueList.length === 0) return;

      for (const due of dueList) {
        deliveredIdsRef.current.add(due.deliveryKey);
        pushToast('info', `Reminder: ${due.title}`);

        if (
          preferences.notificationsEnabled &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification('TaskSaathi Reminder', { body: due.title });
          } catch {
            // ignore browser sandbox rejection
          }
        }

        if (user && !isDemoMode) {
          const task = tasks.find((t) => t.id === due.taskId);
          const canonicalId = getCanonicalReminderId(due.taskId);
          const localCanonical = reminders.find((r) => r.id === canonicalId);
          const legacyMatches = reminders.filter((r) => r.taskId === due.taskId && r.id !== canonicalId);
          const reminderChannel = preferences.notificationsEnabled ? 'browser_active' : 'in_app';
          const reminderDateKey = task?.dueDate || todayDateKey();
          const reminderTitle = due.title.slice(0, 160);
          const scheduledFor = due.reminderTime.slice(0, 32);

          const commitDelivery = async () => {
            let hasCanonical = Boolean(localCanonical);
            if (!hasCanonical && reminders.length >= remindersLimit) {
              const snap = await getDoc(doc(db, 'reminders', canonicalId));
              hasCanonical = snap.exists();
            }
            const batch = writeBatch(db);
            batch.update(doc(db, 'tasks', due.taskId), {
              reminderStatus: 'delivered',
              updatedAt: serverTimestamp(),
            });
            if (hasCanonical) {
              batch.update(doc(db, 'reminders', canonicalId), {
                title: reminderTitle,
                scheduledFor,
                dateKey: reminderDateKey,
                status: 'delivered',
                channel: reminderChannel,
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(doc(db, 'reminders', canonicalId), {
                ownerId: user.uid,
                taskId: due.taskId,
                title: reminderTitle,
                scheduledFor,
                dateKey: reminderDateKey,
                status: 'delivered',
                channel: reminderChannel,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
            for (const legacy of legacyMatches) {
              batch.delete(doc(db, 'reminders', legacy.id));
            }
            await batch.commit();
          };

          commitDelivery().catch((err) => {
            deliveredIdsRef.current.delete(due.deliveryKey);
            pushToast('error', `Could not record reminder delivery: ${formatFirestoreErrorMessage(err)}`);
          });
        } else {
          const canonicalId = getCanonicalReminderId(due.taskId);
          setTasks((prev) =>
            prev.map((t) => (t.id === due.taskId ? { ...t, reminderStatus: 'delivered' } : t))
          );
          setReminders((prev) => {
            const exists = prev.some((r) => r.id === canonicalId);
            const filtered = prev.filter((r) => r.taskId !== due.taskId || r.id === canonicalId);
            if (exists) {
              return filtered.map((r) =>
                r.id === canonicalId
                  ? { ...r, status: 'delivered', scheduledFor: due.reminderTime.slice(0, 32) }
                  : r
              );
            }
            const task = tasks.find((t) => t.id === due.taskId);
            return [
              ...filtered,
              {
                id: canonicalId,
                ownerId: 'demo',
                taskId: due.taskId,
                title: due.title.slice(0, 160),
                scheduledFor: due.reminderTime.slice(0, 32),
                dateKey: task?.dueDate || todayDateKey(),
                status: 'delivered',
                channel: preferences.notificationsEnabled ? 'browser_active' : 'in_app',
              },
            ];
          });
        }
      }
    };

    const interval = window.setInterval(checkDueReminders, 15_000);
    checkDueReminders();
    return () => window.clearInterval(interval);
  }, [tasks, reminders, remindersLimit, preferences.notificationsEnabled, user, isDemoMode, pushToast]);

  const handleSignInGoogle = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithGoogle();
      setIsDemoMode(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In was canceled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleEnterDemo = () => {
    const sampleTasks = buildDemoTasks('demo').map((t, i) => ({ ...t, id: `demo-task-${i + 1}` }));
    const samplePlan: DailyPlanItem = { ...buildDemoPlan('demo'), id: 'demo-plan-1' };
    setTasks(sampleTasks);
    setDailyPlans([samplePlan]);
    setFocusSessions([
      {
        id: 'demo-focus-1',
        ownerId: 'demo',
        taskId: 'demo-task-1',
        taskTitle: 'Complete Data Structures assignment',
        mode: 'focus',
        durationMinutes: 25,
        completedMinutes: 25,
        dateKey: todayDateKey(),
      },
    ]);
    setReminders([]);
    setCaptures(buildDemoCaptureItems());
    setMissionMetaMap({
      'demo-task-1': {
        stage: 'in_progress',
        aiReason: 'Due today at 5:00 PM · High priority assignment with 1/3 steps complete',
        sourceLabel: 'Sample CS301 assignment',
        sourceType: 'assignment',
        updatedAt: new Date().toISOString(),
      },
      'demo-task-2': {
        stage: 'planned',
        aiReason: 'Due tomorrow · High priority presentation scheduled in sample plan',
        sourceLabel: 'Sample project doc',
        sourceType: 'project',
        updatedAt: new Date().toISOString(),
      },
      'demo-task-3': {
        stage: 'reviewed',
        aiReason: 'Due today at 3:30 PM · 60-minute revision block',
        sourceLabel: 'Sample lecture notes',
        sourceType: 'notes',
        updatedAt: new Date().toISOString(),
      },
    });
    setCachedBriefing(null);
    setIsDemoMode(true);
    setActiveTab('dashboard');
    pushToast('info', 'Viewing Sample Demo workspace. Sign in with Google to save changes to the cloud.');
  };

  const handleSignOut = async () => {
    try {
      if (user) {
        await signOutUser();
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Sign-out encountered an error.');
    } finally {
      setIsDemoMode(false);
      lastUidRef.current = null;
      clearUserScopedState();
    }
  };

  const handleUpdatePreferences = async (partial: Partial<UserPreferences>) => {
    const previous = preferences;
    const next = { ...previous, ...partial };
    setPreferences(next);
    if (!user || isDemoMode) return;
    try {
      await updateDoc(doc(db, 'userPreferences', user.uid), {
        ...partial,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setPreferences(previous);
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.UPDATE, `userPreferences/${user.uid}`);
      } catch {
        // Already surfaced via toast
      }
    }
  };

  const handleSaveTask = async (payload: TaskFormPayload, taskId?: string) => {
    setSavingTask(true);
    try {
      const previousTask = taskId ? tasks.find((t) => t.id === taskId) || null : null;
      const trimmedReminder = sanitizeReminderTime(payload.reminderTime);
      const reminderStatus = resolveReminderStatusOnSave(previousTask, trimmedReminder);
      const reminderChannel = preferences.notificationsEnabled ? 'browser_active' : 'in_app';
      const reminderDateKey = payload.dueDate || todayDateKey();

      // Clear previous delivery lock when a reminder is rescheduled or removed.
      if (previousTask && previousTask.reminderTime.trim() !== trimmedReminder) {
        deliveredIdsRef.current.delete(
          buildReminderDeliveryKey(previousTask.id, previousTask.reminderTime)
        );
      }

      if (isDemoMode || !user) {
        const targetId = taskId || makeSafeId('demo-task');
        const canonicalId = getCanonicalReminderId(targetId);

        if (taskId) {
          setTasks((prev) =>
            prev.map((t) =>
              t.id === taskId
                ? { ...t, ...payload, reminderTime: trimmedReminder, reminderStatus }
                : t
            )
          );
          pushToast('success', 'Demo task updated locally.');
        } else {
          setTasks((prev) => [
            {
              id: targetId,
              ownerId: 'demo',
              ...payload,
              reminderTime: trimmedReminder,
              status: 'pending',
              reminderStatus,
              completedDateKey: '',
              isDemo: true,
            },
            ...prev,
          ]);
          pushToast('success', 'Demo task added locally.');
        }

        setReminders((prev) => {
          const withoutTask = prev.filter((r) => r.taskId !== targetId);
          if (!trimmedReminder) return withoutTask;
          const docStatus =
            reminderStatus === 'delivered'
              ? 'delivered'
              : reminderStatus === 'scheduled'
                ? 'scheduled'
                : 'dismissed';
          return [
            ...withoutTask,
            {
              id: canonicalId,
              ownerId: 'demo',
              taskId: targetId,
              title: payload.title.slice(0, 160),
              scheduledFor: trimmedReminder.slice(0, 32),
              dateKey: reminderDateKey,
              status: docStatus,
              channel: reminderChannel,
            },
          ];
        });

        setTaskModalOpen(false);
        setEditingTask(null);
        return;
      }

      const batch = writeBatch(db);

      if (taskId) {
        const canonicalId = getCanonicalReminderId(taskId);
        let hasCanonical = reminders.some((r) => r.id === canonicalId);
        if (!hasCanonical && reminders.length >= remindersLimit) {
          const snap = await getDoc(doc(db, 'reminders', canonicalId));
          hasCanonical = snap.exists();
        }
        const legacyMatches = reminders.filter((r) => r.taskId === taskId && r.id !== canonicalId);

        batch.update(doc(db, 'tasks', taskId), {
          title: payload.title,
          description: payload.description,
          notes: payload.notes,
          priority: payload.priority,
          category: payload.category,
          dueDate: payload.dueDate,
          dueTime: payload.dueTime,
          reminderTime: trimmedReminder,
          reminderStatus,
          estimatedMinutes: payload.estimatedMinutes,
          subtasks: sanitizeSubtasks(payload.subtasks),
          updatedAt: serverTimestamp(),
        });

        for (const legacy of legacyMatches) {
          batch.delete(doc(db, 'reminders', legacy.id));
        }

        if (!trimmedReminder) {
          if (hasCanonical) {
            batch.delete(doc(db, 'reminders', canonicalId));
          }
        } else {
          const docStatus =
            reminderStatus === 'delivered'
              ? 'delivered'
              : reminderStatus === 'scheduled'
                ? 'scheduled'
                : 'dismissed';

          if (hasCanonical) {
            batch.update(doc(db, 'reminders', canonicalId), {
              title: payload.title.slice(0, 160),
              scheduledFor: trimmedReminder.slice(0, 32),
              dateKey: reminderDateKey,
              status: docStatus,
              channel: reminderChannel,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(doc(db, 'reminders', canonicalId), {
              ownerId: user.uid,
              taskId,
              title: payload.title.slice(0, 160),
              scheduledFor: trimmedReminder.slice(0, 32),
              dateKey: reminderDateKey,
              status: docStatus,
              channel: reminderChannel,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();
        pushToast('success', 'Task updated.');
      } else {
        const taskRef = doc(collection(db, 'tasks'));
        batch.set(taskRef, {
          ownerId: user.uid,
          title: payload.title,
          description: payload.description,
          notes: payload.notes,
          priority: payload.priority,
          status: 'pending',
          category: payload.category,
          dueDate: payload.dueDate,
          dueTime: payload.dueTime,
          reminderTime: trimmedReminder,
          reminderStatus,
          estimatedMinutes: payload.estimatedMinutes,
          subtasks: sanitizeSubtasks(payload.subtasks),
          completedDateKey: '',
          isDemo: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (trimmedReminder) {
          const canonicalId = getCanonicalReminderId(taskRef.id);
          batch.set(doc(db, 'reminders', canonicalId), {
            ownerId: user.uid,
            taskId: taskRef.id,
            title: payload.title.slice(0, 160),
            scheduledFor: trimmedReminder.slice(0, 32),
            dateKey: reminderDateKey,
            status: 'scheduled',
            channel: reminderChannel,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        pushToast('success', 'Task created.');
      }
      setTaskModalOpen(false);
      setEditingTask(null);
    } catch (err) {
      handleFirestoreError(err, taskId ? OperationType.UPDATE : OperationType.CREATE, 'tasks');
    } finally {
      setSavingTask(false);
    }
  };

  const persistMissionMeta = useCallback(
    (updater: (prev: Record<string, TaskMissionMeta>) => Record<string, TaskMissionMeta>) => {
      setMissionMetaMap((prev) => {
        const next = updater(prev);
        if (user && !isDemoMode) {
          saveMissionMetaMap(user.uid, next);
        }
        return next;
      });
    },
    [user, isDemoMode]
  );

  const handleSaveCapture = useCallback(
    (item: CaptureItem) => {
      setCaptures((prev) => {
        const exists = prev.some((c) => c.id === item.id);
        const next = exists ? prev.map((c) => (c.id === item.id ? item : c)) : [item, ...prev];
        if (user && !isDemoMode) {
          saveCaptureInbox(user.uid, next);
        }
        return next;
      });
    },
    [user, isDemoMode]
  );

  const handleDeleteCapture = useCallback(
    (id: string) => {
      setCaptures((prev) => {
        const next = prev.filter((c) => c.id !== id);
        if (user && !isDemoMode) {
          saveCaptureInbox(user.uid, next);
        }
        return next;
      });
      pushToast('info', 'Removed capture from inbox.');
    },
    [user, isDemoMode, pushToast]
  );

  const handleApproveCandidate = async (
    candidate: ExtractedMissionCandidate,
    capture: CaptureItem,
    stage: MissionStage
  ) => {
    const subtasks = candidate.subtasks.map((title) => ({
      id: makeSafeId('st'),
      title: title.slice(0, 200),
      completed: false,
    }));

    if (isDemoMode || !user) {
      const taskId = makeSafeId('demo-task');
      setTasks((prev) => [
        {
          id: taskId,
          ownerId: 'demo',
          title: candidate.title,
          description: candidate.description,
          notes: '',
          priority: candidate.priority,
          status: 'pending',
          category: candidate.category,
          dueDate: candidate.dueDate || todayDateKey(),
          dueTime: candidate.dueTime || '',
          reminderTime: '',
          reminderStatus: 'none',
          estimatedMinutes: candidate.estimatedMinutes || 30,
          subtasks,
          completedDateKey: '',
          isDemo: true,
        },
        ...prev,
      ]);
      persistMissionMeta((prev) => ({
        ...prev,
        [taskId]: {
          stage,
          aiReason: candidate.aiReason,
          sourceLabel: capture.sourceLabel,
          sourceType: capture.sourceType,
          updatedAt: new Date().toISOString(),
        },
      }));
      pushToast('success', `Added "${candidate.title}" to Mission Board.`);
      return;
    }

    const docRef = await addDoc(collection(db, 'tasks'), {
      ownerId: user.uid,
      title: candidate.title.slice(0, 160),
      description: candidate.description.slice(0, 1000),
      notes: '',
      priority: candidate.priority,
      status: 'pending',
      category: candidate.category,
      dueDate: sanitizeDateKey(candidate.dueDate) || todayDateKey(),
      dueTime: sanitizeTimeKey(candidate.dueTime),
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: Math.max(0, Math.min(1440, Math.round(candidate.estimatedMinutes || 30))),
      subtasks: sanitizeSubtasks(subtasks),
      completedDateKey: '',
      isDemo: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    persistMissionMeta((prev) => ({
      ...prev,
      [docRef.id]: {
        stage,
        aiReason: candidate.aiReason,
        sourceLabel: capture.sourceLabel,
        sourceType: capture.sourceType,
        updatedAt: new Date().toISOString(),
      },
    }));
    pushToast('success', `Added "${candidate.title}" to Mission Board.`);
  };

  const handleChangeTaskStage = async (task: TaskItem, stage: MissionStage) => {
    persistMissionMeta((prev) => ({
      ...prev,
      [task.id]: {
        aiReason: prev[task.id]?.aiReason || '',
        sourceLabel: prev[task.id]?.sourceLabel || '',
        sourceType: prev[task.id]?.sourceType ?? null,
        plannedStart: prev[task.id]?.plannedStart,
        plannedEnd: prev[task.id]?.plannedEnd,
        stage,
        updatedAt: new Date().toISOString(),
      },
    }));

    if (stage === 'completed' && task.status !== 'completed') {
      await handleToggleTaskStatus(task);
      return;
    }
    if (stage !== 'completed' && task.status === 'completed') {
      await handleToggleTaskStatus(task);
      return;
    }
    pushToast('info', `Moved "${task.title}" to ${stage.replace('_', ' ')}.`);
  };

  const handleIntelligentReplan = () => {
    setPlannerPrefillNonce((n) => n + 1);
    setActiveTab('planner');
  };

  const handleQuickAddTask = async (title: string) => {
    await handleSaveTask({
      title,
      description: '',
      notes: '',
      priority: 'medium',
      category: 'Personal',
      dueDate: todayDateKey(),
      dueTime: '',
      reminderTime: '',
      estimatedMinutes: 30,
      subtasks: [],
    });
  };

  const handleToggleTaskStatus = async (task: TaskItem) => {
    const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
    const nextCompletedKey = nextStatus === 'completed' ? todayDateKey() : '';
    const { nextTaskReminderStatus, reminderDocAction } = computeReminderTransitionOnToggle(
      task,
      nextStatus
    );
    const canonicalId = getCanonicalReminderId(task.id);
    const reminderChannel = preferences.notificationsEnabled ? 'browser_active' : 'in_app';

    if (reminderDocAction === 'schedule' && task.reminderTime.trim()) {
      deliveredIdsRef.current.delete(buildReminderDeliveryKey(task.id, task.reminderTime));
    }

    if (isDemoMode || !user) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: nextStatus,
                completedDateKey: nextCompletedKey,
                reminderStatus: nextTaskReminderStatus,
              }
            : t
        )
      );
      if (reminderDocAction !== 'none') {
        const nextDocStatus = reminderDocAction === 'dismiss' ? 'dismissed' : 'scheduled';
        setReminders((prev) => {
          const withoutTask = prev.filter((r) => r.taskId !== task.id);
          return [
            ...withoutTask,
            {
              id: canonicalId,
              ownerId: 'demo',
              taskId: task.id,
              title: task.title.slice(0, 160),
              scheduledFor: task.reminderTime.trim().slice(0, 32),
              dateKey: task.dueDate || todayDateKey(),
              status: nextDocStatus,
              channel: reminderChannel,
            },
          ];
        });
      }
      pushToast('success', nextStatus === 'completed' ? 'Task completed!' : 'Task restored to pending.');
      return;
    }

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'tasks', task.id), {
        status: nextStatus,
        completedDateKey: nextCompletedKey,
        reminderStatus: nextTaskReminderStatus,
        updatedAt: serverTimestamp(),
      });

      if (reminderDocAction !== 'none') {
        let hasCanonical = reminders.some((r) => r.id === canonicalId);
        if (!hasCanonical && reminders.length >= remindersLimit) {
          const snap = await getDoc(doc(db, 'reminders', canonicalId));
          hasCanonical = snap.exists();
        }
        const legacyMatches = reminders.filter((r) => r.taskId === task.id && r.id !== canonicalId);
        const nextDocStatus = reminderDocAction === 'dismiss' ? 'dismissed' : 'scheduled';

        for (const legacy of legacyMatches) {
          batch.delete(doc(db, 'reminders', legacy.id));
        }

        if (hasCanonical) {
          batch.update(doc(db, 'reminders', canonicalId), {
            title: task.title.slice(0, 160),
            scheduledFor: task.reminderTime.trim().slice(0, 32),
            dateKey: task.dueDate || todayDateKey(),
            status: nextDocStatus,
            channel: reminderChannel,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'reminders', canonicalId), {
            ownerId: user.uid,
            taskId: task.id,
            title: task.title.slice(0, 160),
            scheduledFor: task.reminderTime.trim().slice(0, 32),
            dateKey: task.dueDate || todayDateKey(),
            status: nextDocStatus,
            channel: reminderChannel,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      pushToast('success', nextStatus === 'completed' ? 'Task completed!' : 'Task restored to pending.');
    } catch (err) {
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.UPDATE, `tasks/${task.id}`);
      } catch {
        // Already surfaced via toast
      }
    }
  };

  const handleUpdateSubtasks = async (task: TaskItem, subtasks: TaskItem['subtasks']) => {
    const clean = sanitizeSubtasks(subtasks);
    if (isDemoMode || !user) {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, subtasks: clean } : t)));
      return;
    }
    try {
      await updateDoc(doc(db, 'tasks', task.id), {
        subtasks: clean,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.UPDATE, `tasks/${task.id}`);
      } catch {
        // Already surfaced via toast
      }
    }
  };

  const confirmDeleteTask = async () => {
    if (!deleteTarget) return;
    setConfirmBusy(true);
    try {
      if (deleteTarget.reminderTime.trim()) {
        deliveredIdsRef.current.delete(
          buildReminderDeliveryKey(deleteTarget.id, deleteTarget.reminderTime)
        );
      }

      if (isDemoMode || !user) {
        setTasks((prev) => prev.filter((t) => t.id !== deleteTarget.id));
        setReminders((prev) => prev.filter((r) => r.taskId !== deleteTarget.id));
        pushToast('success', 'Demo task deleted.');
      } else {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'tasks', deleteTarget.id));

        const canonicalId = getCanonicalReminderId(deleteTarget.id);
        batch.delete(doc(db, 'reminders', canonicalId));
        for (const rem of reminders) {
          if (rem.taskId === deleteTarget.id && rem.id !== canonicalId) {
            batch.delete(doc(db, 'reminders', rem.id));
          }
        }

        await batch.commit();
        pushToast('success', 'Task deleted.');
      }
      setDeleteTarget(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `tasks/${deleteTarget.id}`);
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleAcceptPlan = async (plan: {
    planTitle: string;
    summary: string;
    targetDate: string;
    availableStart: string;
    availableEnd: string;
    slots: PlanSlot[];
    isDemo: boolean;
  }) => {
    const cleanSlots = sanitizeSlots(plan.slots);
    if (isDemoMode || !user) {
      setDailyPlans((prev) => [
        { ...plan, id: makeSafeId('demo-plan'), ownerId: 'demo', slots: cleanSlots, accepted: true },
        ...prev,
      ]);
      return;
    }
    try {
      await addDoc(collection(db, 'dailyPlans'), {
        ownerId: user.uid,
        planTitle: plan.planTitle.slice(0, 160),
        summary: plan.summary.slice(0, 1200),
        targetDate: plan.targetDate,
        availableStart: plan.availableStart,
        availableEnd: plan.availableEnd,
        slots: cleanSlots,
        accepted: true,
        isDemo: plan.isDemo,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'dailyPlans');
    }
  };

  const handleAddSlotsToTasks = async (slots: PlanSlot[], targetDate: string) => {
    if (isDemoMode || !user) {
      const additions: TaskItem[] = slots.map((slot) => ({
        id: makeSafeId('demo-slot-task'),
        ownerId: 'demo',
        title: slot.title.slice(0, 160),
        description: '',
        notes: '',
        priority: slot.priority,
        status: 'pending',
        category: 'Other',
        dueDate: targetDate,
        dueTime: slot.scheduledEnd,
        reminderTime: '',
        reminderStatus: 'none',
        estimatedMinutes: slot.estimatedMinutes,
        subtasks: slot.steps.slice(0, 12).map((step) => ({
          id: makeSafeId('st'),
          title: step.slice(0, 200),
          completed: false,
        })),
        completedDateKey: '',
        isDemo: true,
      }));
      setTasks((prev) => [...additions, ...prev]);
      return;
    }

    try {
      const batch = writeBatch(db);
      for (const slot of slots.slice(0, 15)) {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          ownerId: user.uid,
          title: slot.title.slice(0, 160),
          description: '',
          notes: '',
          priority: slot.priority,
          status: 'pending',
          category: 'Other',
          dueDate: targetDate,
          dueTime: slot.scheduledEnd,
          reminderTime: '',
          reminderStatus: 'none',
          estimatedMinutes: slot.estimatedMinutes,
          subtasks: sanitizeSubtasks(
            slot.steps.map((step) => ({
              id: makeSafeId('st'),
              title: step,
              completed: false,
            }))
          ),
          completedDateKey: '',
          isDemo: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'tasks');
    }
  };

  const handleSaveFocusSession = useCallback(
    async (session: {
      taskId: string;
      taskTitle: string;
      mode: FocusModeType;
      durationMinutes: number;
      completedMinutes: number;
      dateKey: string;
    }) => {
      if (isDemoMode || !user) {
        setFocusSessions((prev) => [
          { ...session, id: makeSafeId('demo-focus'), ownerId: 'demo' },
          ...prev,
        ]);
        return;
      }
      try {
        await addDoc(collection(db, 'focusSessions'), {
          ownerId: user.uid,
          ...session,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'focusSessions');
      }
    },
    [isDemoMode, user]
  );

  const handleLoadDemoTasks = async () => {
    if (!user || demoBusy) return;
    setDemoBusy(true);
    try {
      const batch = writeBatch(db);
      const demoItems = buildDemoTasks(user.uid);
      for (const item of demoItems) {
        const ref = doc(collection(db, 'tasks'));
        batch.set(ref, {
          ...item,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const planRef = doc(collection(db, 'dailyPlans'));
      batch.set(planRef, {
        ...buildDemoPlan(user.uid),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      pushToast('success', 'Loaded 5 sample tasks and 1 sample plan (labeled Sample).');
    } catch (err) {
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.WRITE, 'tasks');
      } catch {
        // Logged above
      }
    } finally {
      setDemoBusy(false);
    }
  };

  const handleClearDemoTasks = async () => {
    if (demoBusy) return;
    const demoOnes = tasks.filter((t) => t.isDemo);
    if (isDemoMode || !user) {
      setTasks((prev) => prev.filter((t) => !t.isDemo));
      pushToast('success', 'Removed sample tasks.');
      return;
    }
    setDemoBusy(true);
    try {
      const batch = writeBatch(db);
      const demoTaskIds = new Set(demoOnes.map((t) => t.id));
      for (const t of demoOnes) {
        batch.delete(doc(db, 'tasks', t.id));
        batch.delete(doc(db, 'reminders', getCanonicalReminderId(t.id)));
      }
      for (const r of reminders) {
        if (demoTaskIds.has(r.taskId)) {
          batch.delete(doc(db, 'reminders', r.id));
        }
      }
      for (const p of dailyPlans.filter((p) => p.isDemo)) {
        batch.delete(doc(db, 'dailyPlans', p.id));
      }
      await batch.commit();
      pushToast('success', `Removed ${demoOnes.length} sample tasks.`);
    } catch (err) {
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.DELETE, 'tasks');
      } catch {
        // Logged above
      }
    } finally {
      setDemoBusy(false);
    }
  };

  const confirmClearFocusHistory = async () => {
    setConfirmBusy(true);
    try {
      if (isDemoMode || !user) {
        setFocusSessions([]);
        pushToast('success', 'Focus session history cleared.');
      } else {
        const BATCH_CHUNK = 450;
        for (let i = 0; i < focusSessions.length; i += BATCH_CHUNK) {
          const chunk = focusSessions.slice(i, i + BATCH_CHUNK);
          const batch = writeBatch(db);
          for (const s of chunk) {
            batch.delete(doc(db, 'focusSessions', s.id));
          }
          await batch.commit();
        }
        pushToast(
          'success',
          hasMoreFocusSessions
            ? `Cleared ${focusSessions.length} loaded focus sessions. Older sessions remain; load them to clear all.`
            : 'Focus session history cleared.'
        );
      }
      setClearHistoryOpen(false);
    } catch (err) {
      pushToast('error', formatFirestoreErrorMessage(err));
      try {
        handleFirestoreError(err, OperationType.DELETE, 'focusSessions');
      } catch {
        // Already surfaced via toast
      }
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleVoiceConfirmAddTask = async (proposed: {
    title: string;
    category: TaskCategory;
    priority: TaskPriority;
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
    reminderTime: string;
  }) => {
    await handleSaveTask({
      title: sanitizeString(proposed.title, 160) || 'Voice task',
      description: '',
      notes: '',
      priority: proposed.priority,
      category: proposed.category,
      dueDate: sanitizeDateKey(proposed.dueDate) || todayDateKey(),
      dueTime: sanitizeTimeKey(proposed.dueTime),
      reminderTime: sanitizeReminderTime(proposed.reminderTime),
      estimatedMinutes: Math.max(0, Math.min(1440, Math.round(proposed.estimatedMinutes || 30))),
      subtasks: [],
    });
  };

  const handleVoiceConfirmCompleteTask = async (taskId: string) => {
    const match = tasks.find((t) => t.id === taskId);
    if (!match) throw new Error('Task could not be found.');
    if (match.status !== 'completed') {
      await handleToggleTaskStatus(match);
    }
  };

  const scheduledReminderTasks = useMemo(
    () => getDisplayableReminderTasks(tasks),
    [tasks]
  );

  const demoTaskCount = useMemo(() => tasks.filter((t) => t.isDemo).length, [tasks]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="text-sm text-slate-500 dark:text-slate-400">Loading TaskSaathi...</div>
      </div>
    );
  }

  if (!user && !isDemoMode) {
    return (
      <>
        <AuthView
          onSignInGoogle={handleSignInGoogle}
          onTryDemo={handleEnterDemo}
          signingIn={signingIn}
          authError={authError}
        />
        <ToastStack
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Dashboard';
  const primaryMobileNav = NAV_ITEMS.slice(0, 4);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Dark Navy Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#0B1224] text-slate-200 border-r border-slate-800/80 shrink-0 sticky top-0 h-screen">
        <div className="px-6 py-6 border-b border-slate-800/80">
          <div className="font-display text-xl font-bold tracking-tight text-white">
            TaskSaathi
          </div>
          <p className="text-[11px] text-violet-300 mt-1">
            Multilingual AI Mission Assistant
          </p>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-gradient-to-r from-violet-700 to-blue-700 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800/80 space-y-2.5">
          <button
            type="button"
            onClick={() => setCoachOpen(true)}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <HeartHandshake className="w-4 h-4 text-violet-400" />
            I&apos;m Procrastinating
          </button>
          <div className="flex items-center gap-3 pt-1 px-1">
            {user?.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Profile'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-violet-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                {(user?.displayName || 'D').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                {user?.displayName || 'Demo Preview'}
              </p>
              <p className="text-[11px] text-slate-400 truncate">
                {user ? user.email : 'Local mode'}
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-display text-base font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              TaskSaathi
            </span>
            <span className="hidden lg:inline text-sm font-medium text-slate-600 dark:text-slate-300 truncate">
              {activeNavLabel}
            </span>
            {isDemoMode && (
              <span className="text-xs font-medium text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0">
                · Demo Preview
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setRemindersDrawerOpen(true)}
              aria-label="Open reminders"
              className="relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reminders</span>
              {scheduledReminderTasks.filter((t) => t.status === 'pending' && t.reminderStatus === 'scheduled').length > 0 && (
                <span className="font-mono text-[11px] font-semibold text-violet-700 dark:text-violet-400 tabular-nums">
                  {scheduledReminderTasks.filter((t) => t.status === 'pending' && t.reminderStatus === 'scheduled').length}
                </span>
              )}
            </button>

            {isDemoMode && (
              <button
                type="button"
                onClick={handleSignInGoogle}
                className="px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold whitespace-nowrap"
              >
                Sign in
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          {dataLoading && tasks.length === 0 ? (
            <div className="space-y-4">
              <div className="h-8 w-64 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="h-28 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-28 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-28 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
              </div>
              <div className="h-64 rounded-2xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <DashboardView
                  userName={user?.displayName || 'Friend'}
                  tasks={tasks}
                  focusSessions={focusSessions}
                  dailyPlans={dailyPlans}
                  captures={captures}
                  missionMetaMap={missionMetaMap}
                  cachedBriefing={cachedBriefing}
                  onUpdateBriefing={setCachedBriefing}
                  hasMoreRecords={hasMoreTasks || hasMoreFocusSessions}
                  totalTaskCount={totalTaskCount}
                  onLoadMoreRecords={() => {
                    if (hasMoreTasks) setTasksLimit((n) => n + 200);
                    if (hasMoreFocusSessions) setFocusLimit((n) => n + 250);
                  }}
                  language={preferences.preferredLanguage}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  onQuickAddTask={handleQuickAddTask}
                  onToggleTaskStatus={handleToggleTaskStatus}
                  onNavigate={setActiveTab}
                  onOpenCoach={() => setCoachOpen(true)}
                  onIntelligentReplan={handleIntelligentReplan}
                  onVoiceCapture={(blob, durationSeconds) => {
                    setPendingAudioBlob(blob);
                    setPendingAudioDuration(durationSeconds ?? null);
                    setActiveTab('voice');
                  }}
                  onError={(msg) => pushToast('error', msg)}
                />
              )}

              {activeTab === 'capture' && (
                <CaptureInboxView
                  captures={captures}
                  language={preferences.preferredLanguage}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  onSaveCapture={handleSaveCapture}
                  onDeleteCapture={handleDeleteCapture}
                  onApproveCandidate={handleApproveCandidate}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'tasks' && (
                <TasksView
                  tasks={tasks}
                  dailyPlans={dailyPlans}
                  missionMetaMap={missionMetaMap}
                  hasMoreTasks={hasMoreTasks}
                  totalTaskCount={totalTaskCount}
                  onLoadMoreTasks={() => setTasksLimit((n) => n + 200)}
                  language={preferences.preferredLanguage}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  onAddNew={() => {
                    setEditingTask(null);
                    setTaskModalOpen(true);
                  }}
                  onEdit={(task) => {
                    setEditingTask(task);
                    setTaskModalOpen(true);
                  }}
                  onDeleteRequest={(task) => setDeleteTarget(task)}
                  onToggleStatus={handleToggleTaskStatus}
                  onChangeStage={handleChangeTaskStage}
                  onUpdateSubtasks={handleUpdateSubtasks}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'planner' && (
                <PlannerView
                  tasks={tasks}
                  prefillNonce={plannerPrefillNonce}
                  language={preferences.preferredLanguage}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  defaultStart={preferences.workdayStart}
                  defaultEnd={preferences.workdayEnd}
                  defaultBreak={preferences.preferredBreakMinutes}
                  savedPlans={dailyPlans}
                  hasMorePlans={hasMorePlans}
                  onLoadMorePlans={() => setPlansLimit((n) => n + 50)}
                  onAcceptPlan={handleAcceptPlan}
                  onAddSlotsToTasks={handleAddSlotsToTasks}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'focus' && (
                <FocusView
                  tasks={tasks}
                  focusSessions={focusSessions}
                  cachedBriefing={cachedBriefing}
                  language={preferences.preferredLanguage}
                  speaker={preferences.ttsSpeaker}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  hasMoreSessions={hasMoreFocusSessions}
                  totalSessionCount={totalFocusCount}
                  onLoadMoreSessions={() => setFocusLimit((n) => n + 250)}
                  defaultFocusMinutes={preferences.defaultFocusMinutes}
                  defaultShortBreakMinutes={preferences.defaultShortBreakMinutes}
                  defaultLongBreakMinutes={preferences.defaultLongBreakMinutes}
                  notificationsEnabled={preferences.notificationsEnabled}
                  presetDurationMinutes={focusPreset?.minutes ?? null}
                  presetTaskTitle={focusPreset?.title ?? null}
                  onClearPreset={() => setFocusPreset(null)}
                  onSaveSession={handleSaveFocusSession}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'voice' && (
                <VoiceView
                  tasks={tasks}
                  language={preferences.preferredLanguage}
                  speaker={preferences.ttsSpeaker}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                  pendingAudioBlob={pendingAudioBlob}
                  pendingAudioDuration={pendingAudioDuration}
                  onClearPendingAudio={() => {
                    setPendingAudioBlob(null);
                    setPendingAudioDuration(null);
                  }}
                  onConfirmAddTask={handleVoiceConfirmAddTask}
                  onConfirmCompleteTask={handleVoiceConfirmCompleteTask}
                  onToast={pushToast}
                />
              )}

              {activeTab === 'insights' && (
                <InsightsView
                  tasks={tasks}
                  focusSessions={focusSessions}
                  missionMetaMap={missionMetaMap}
                  hasMoreRecords={hasMoreTasks || hasMoreFocusSessions}
                  totalTaskCount={totalTaskCount}
                  totalSessionCount={totalFocusCount}
                  onLoadMoreRecords={() => {
                    if (hasMoreTasks) setTasksLimit((n) => n + 200);
                    if (hasMoreFocusSessions) setFocusLimit((n) => n + 250);
                  }}
                  language={preferences.preferredLanguage}
                  sarvamConfigured={Boolean(health?.sarvamConfigured)}
                  isDemoMode={isDemoMode}
                />
              )}

              {activeTab === 'settings' && (
                <SettingsView
                  user={user}
                  isDemoMode={isDemoMode}
                  preferences={preferences}
                  health={health}
                  healthError={healthError}
                  firebaseConfigPresent={firebaseConfigValid}
                  firestoreStatus={firestoreStatus}
                  onRecheckConnections={refreshConnectionStatus}
                  demoTaskCount={demoTaskCount}
                  demoBusy={demoBusy}
                  onUpdatePreferences={handleUpdatePreferences}
                  onSignInGoogle={handleSignInGoogle}
                  onSignOut={handleSignOut}
                  onLoadDemoTasks={handleLoadDemoTasks}
                  onClearDemoTasks={handleClearDemoTasks}
                  onClearAllHistory={() => setClearHistoryOpen(true)}
                  onToast={pushToast}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-5"
        aria-label="Mobile navigation"
      >
        {primaryMobileNav.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
                active ? 'text-violet-700 dark:text-violet-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`flex flex-col items-center justify-center gap-1 text-[10px] font-medium ${
            ['voice', 'focus', 'insights', 'settings'].includes(activeTab)
              ? 'text-violet-700 dark:text-violet-400'
              : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <Menu className="w-4 h-4" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Menu Sheet */}
      {mobileMoreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-slate-950/60 flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full bg-white dark:bg-slate-900 rounded-t-2xl p-5 space-y-2 border-t border-slate-200 dark:border-slate-800"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 mb-1 border-b border-slate-100 dark:border-slate-800">
              <span className="font-display font-semibold text-sm">More Tools</span>
              <button type="button" onClick={() => setMobileMoreOpen(false)} aria-label="Close menu" className="p-1">
                <X className="w-5 h-5" />
              </button>
            </div>
            {NAV_ITEMS.slice(4).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMoreOpen(false);
                  }}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium"
                >
                  <Icon className="w-4 h-4 text-violet-700 dark:text-violet-400" />
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setCoachOpen(true);
                setMobileMoreOpen(false);
              }}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-violet-50 dark:bg-violet-950/40 text-violet-800 dark:text-violet-300 text-sm font-semibold"
            >
              <HeartHandshake className="w-4 h-4" />
              <span>I&apos;m Procrastinating</span>
            </button>
          </div>
        </div>
      )}

      {/* Reminders Drawer */}
      {remindersDrawerOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end"
          onClick={() => setRemindersDrawerOpen(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-slate-900 h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold">Reminders</h2>
              <button
                type="button"
                onClick={() => setRemindersDrawerOpen(false)}
                aria-label="Close reminders"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 flex-1 overflow-y-auto space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Reminders below are checked while TaskSaathi is open in your browser. Status clearly separates
                scheduled vs delivered alerts.
              </p>

              {scheduledReminderTasks.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                  No active task reminders. Add a reminder time when creating or editing a pending task.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {scheduledReminderTasks.map((task) => (
                    <li key={task.id} className="py-3">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {task.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {task.reminderTime.replace('T', ' ')} ·{' '}
                        <span
                          className={
                            task.reminderStatus === 'delivered'
                              ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                              : 'text-amber-700 dark:text-amber-400 font-medium'
                          }
                        >
                          {task.reminderStatus === 'delivered' ? 'Delivered' : 'Scheduled'}
                        </span>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modals & Toasts */}
      <TaskModal
        open={taskModalOpen}
        initialTask={editingTask}
        saving={savingTask}
        onClose={() => {
          setTaskModalOpen(false);
          setEditingTask(null);
        }}
        onSave={handleSaveTask}
      />

      <CoachModal
        open={coachOpen}
        language={preferences.preferredLanguage}
        sarvamConfigured={Boolean(health?.sarvamConfigured)}
        onClose={() => setCoachOpen(false)}
        onStartFiveMinFocus={(taskTitle) => {
          setFocusPreset({ minutes: 5, title: taskTitle });
          setActiveTab('focus');
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete task?"
        message={`"${deleteTarget?.title || ''}" will be permanently removed from your workspace.`}
        confirmLabel="Delete Task"
        destructive
        busy={confirmBusy}
        onConfirm={confirmDeleteTask}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={clearHistoryOpen}
        title="Clear focus session history?"
        message="This will remove all saved Pomodoro focus sessions from your account. Your tasks will not be affected."
        confirmLabel="Clear History"
        destructive
        busy={confirmBusy}
        onConfirm={confirmClearFocusHistory}
        onCancel={() => setClearHistoryOpen(false)}
      />

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TaskSaathiApp />
    </ErrorBoundary>
  );
}
