export type NavTab =
  | 'dashboard'
  | 'capture'
  | 'tasks'
  | 'planner'
  | 'voice'
  | 'focus'
  | 'insights'
  | 'settings';

export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'completed';
export type TaskCategory = 'Study' | 'Work' | 'Personal' | 'Health' | 'Other';
export type ReminderStatus = 'none' | 'scheduled' | 'delivered';
export type FocusModeType = 'focus' | 'short_break' | 'long_break';

export type MissionStage =
  | 'captured'
  | 'reviewed'
  | 'planned'
  | 'in_progress'
  | 'completed';

export type CaptureSourceType =
  | 'voice'
  | 'pdf'
  | 'notes'
  | 'syllabus'
  | 'assignment'
  | 'timetable'
  | 'project'
  | 'text';

export type SupportedLanguageCode =
  | 'en-IN'
  | 'hi-IN'
  | 'bn-IN'
  | 'gu-IN'
  | 'kn-IN'
  | 'ml-IN'
  | 'mr-IN'
  | 'od-IN'
  | 'pa-IN'
  | 'ta-IN'
  | 'te-IN';

export type BulbulSpeakerId =
  | 'shubh_enhi_ads'
  | 'simran_en_customer'
  | 'kavya_hi_conversational'
  | 'ishita_hi_devotional';

export const LIMITS = {
  titleMax: 160,
  descriptionMax: 1000,
  notesMax: 2000,
  subtaskTitleMax: 200,
  subtasksMax: 25,
  planTitleMax: 160,
  planSummaryMax: 1200,
  planSlotsMax: 30,
  slotStepMax: 240,
  displayNameMax: 120,
} as const;

export const TASK_CATEGORIES: TaskCategory[] = ['Study', 'Work', 'Personal', 'Health', 'Other'];
export const TASK_PRIORITIES: TaskPriority[] = ['high', 'medium', 'low'];

export const LANGUAGE_OPTIONS: Array<{ code: SupportedLanguageCode; label: string }> = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi-IN', label: 'Hindi (हिन्दी)' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)' },
  { code: 'gu-IN', label: 'Gujarati (ગુજરાતી)' },
  { code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ml-IN', label: 'Malayalam (മലയാളം)' },
  { code: 'mr-IN', label: 'Marathi (मराठी)' },
  { code: 'od-IN', label: 'Odia (ଓଡ଼ିଆ)' },
  { code: 'pa-IN', label: 'Punjabi (ਪੰਜਾਬੀ)' },
  { code: 'ta-IN', label: 'Tamil (தமிழ்)' },
  { code: 'te-IN', label: 'Telugu (తెలుగు)' },
];

export const VERIFIED_SPEAKERS: Array<{ id: BulbulSpeakerId; label: string; description: string }> = [
  {
    id: 'shubh_enhi_ads',
    label: 'Shubh (Default)',
    description: 'Clear, upbeat tone · English / Hindi code-mix friendly',
  },
  {
    id: 'simran_en_customer',
    label: 'Simran',
    description: 'Warm, conversational assistant tone · English focused',
  },
  {
    id: 'kavya_hi_conversational',
    label: 'Kavya',
    description: 'Natural everyday tone · Hindi focused',
  },
  {
    id: 'ishita_hi_devotional',
    label: 'Ishita',
    description: 'Calm, expressive narration · Hindi focused',
  },
];

export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export interface TaskItem {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  notes: string;
  priority: TaskPriority;
  status: TaskStatus;
  category: TaskCategory;
  dueDate: string;
  dueTime: string;
  reminderTime: string;
  reminderStatus: ReminderStatus;
  estimatedMinutes: number;
  subtasks: Subtask[];
  completedDateKey: string;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlanSlot {
  id: string;
  title: string;
  type: 'task' | 'break';
  priority: TaskPriority;
  estimatedMinutes: number;
  scheduledStart: string;
  scheduledEnd: string;
  steps: string[];
}

export interface DailyPlanItem {
  id: string;
  ownerId: string;
  planTitle: string;
  summary: string;
  targetDate: string;
  availableStart: string;
  availableEnd: string;
  slots: PlanSlot[];
  accepted: boolean;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FocusSessionItem {
  id: string;
  ownerId: string;
  taskId: string;
  taskTitle: string;
  mode: FocusModeType;
  durationMinutes: number;
  completedMinutes: number;
  dateKey: string;
  createdAt?: unknown;
}

export interface ReminderItem {
  id: string;
  ownerId: string;
  taskId: string;
  title: string;
  scheduledFor: string;
  dateKey: string;
  status: 'scheduled' | 'delivered' | 'dismissed';
  channel: 'in_app' | 'browser_active' | 'fcm_pending';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPreferences {
  ownerId: string;
  preferredLanguage: SupportedLanguageCode;
  ttsSpeaker: BulbulSpeakerId;
  ttsAutoSpeak: boolean;
  theme: 'light' | 'dark';
  notificationsEnabled: boolean;
  defaultFocusMinutes: number;
  defaultShortBreakMinutes: number;
  defaultLongBreakMinutes: number;
  workdayStart: string;
  workdayEnd: string;
  preferredBreakMinutes: number;
}

export interface HealthStatus {
  status: string;
  sarvamConfigured: boolean;
  firebaseConfigPresent: boolean;
  firebaseAuthVerifierReady: boolean;
  models: {
    llm: string;
    stt: string;
    tts: string;
  };
}

export type FirestoreConnectionState =
  | 'checking'
  | 'reachable'
  | 'offline'
  | 'unconfigured'
  | 'not_found'
  | 'error';

export interface FirestoreConnectionStatus {
  state: FirestoreConnectionState;
  message: string;
  checkedAt: string | null;
}

export interface CoachResponse {
  encouragement: string;
  guidance: string;
  fiveMinuteAction: string;
  microSteps: string[];
}

export interface VoiceInterpretation {
  intent: 'add_task' | 'complete_task' | 'view_schedule' | 'check_progress' | 'general';
  spokenReply: string;
  requiresConfirmation: boolean;
  proposedTask?: {
    title: string;
    category: TaskCategory;
    priority: TaskPriority;
    dueDate: string;
    dueTime: string;
    estimatedMinutes: number;
    reminderTime: string;
  } | null;
  targetTaskId?: string | null;
  targetTaskTitle?: string | null;
}

export interface TaskMissionMeta {
  stage: MissionStage;
  aiReason: string;
  sourceLabel: string;
  sourceType: CaptureSourceType | null;
  plannedStart?: string;
  plannedEnd?: string;
  updatedAt: string;
}

export interface ExtractedMissionCandidate {
  id: string;
  title: string;
  description: string;
  priority: TaskPriority;
  category: TaskCategory;
  dueDate: string;
  dueTime: string;
  estimatedMinutes: number;
  aiReason: string;
  subtasks: string[];
  suggestedStage: 'captured' | 'reviewed';
  approved?: boolean;
}

export interface CaptureItem {
  id: string;
  title: string;
  sourceType: CaptureSourceType;
  sourceLabel: string;
  rawText: string;
  summary: string;
  status: 'unprocessed' | 'extracted' | 'archived';
  candidates: ExtractedMissionCandidate[];
  createdAt: string;
  isDemo?: boolean;
}

export interface MissionBriefingResponse {
  headline: string;
  briefing: string;
  focusTip: string;
  topThree: Array<{
    taskId: string;
    reason: string;
  }>;
}

