export type NavTab =
  | 'dashboard'
  | 'intelligence'
  | 'capture'
  | 'tasks'
  | 'planner'
  | 'voice'
  | 'operator'
  | 'studio'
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
  | 'ishita_enhi_companion'
  | 'simran_en_customer'
  | 'kavya_hi_conversational'
  | 'ishita_hi_devotional'
  | 'shreya_hi_news';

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
  { code: 'te-IN', label: 'Telugu (తెలుగు)' },
  { code: 'ta-IN', label: 'Tamil (தமிழ்)' },
  { code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ml-IN', label: 'Malayalam (മലയാളം)' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)' },
  { code: 'mr-IN', label: 'Marathi (मराठी)' },
  { code: 'gu-IN', label: 'Gujarati (ગુજરાતી)' },
  { code: 'pa-IN', label: 'Punjabi (ਪੰਜਾਬੀ)' },
  { code: 'od-IN', label: 'Odia (ଓଡ଼ିଆ)' },
];

export const VERIFIED_SPEAKERS: Array<{ id: BulbulSpeakerId; label: string; description: string }> = [
  {
    id: 'shubh_enhi_ads',
    label: 'Shubh (Default)',
    description: 'Clear, upbeat tone · Official Bulbul v4 Flash default · All 11 languages',
  },
  {
    id: 'ishita_enhi_companion',
    label: 'Ishita Companion',
    description: 'Warm, friendly assistant tone · Conversational & code-mix · All 11 languages',
  },
  {
    id: 'simran_en_customer',
    label: 'Simran',
    description: 'Crisp, helpful assistant tone · Great for tasks & schedules · All 11 languages',
  },
  {
    id: 'kavya_hi_conversational',
    label: 'Kavya',
    description: 'Natural everyday tone · Great for reminders & check-ins · All 11 languages',
  },
  {
    id: 'ishita_hi_devotional',
    label: 'Ishita Calm',
    description: 'Calm, expressive narration · Great for focus recaps & briefings · All 11 languages',
  },
  {
    id: 'shreya_hi_news',
    label: 'Shreya',
    description: 'Crisp broadcast briefing voice · Great for morning summaries · All 11 languages',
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

// ---------- Document-to-Mission Intelligence Types ----------

export type IntelligenceDocType =
  | 'syllabus'
  | 'assignment'
  | 'timetable'
  | 'exam_schedule'
  | 'project'
  | 'meeting_notes'
  | 'study_material'
  | 'other';

export interface DocumentPageText {
  pageNumber: number;
  text: string;
}

export interface DocumentSourceRecord {
  id: string;
  ownerId: string;
  title: string;
  filename: string;
  docType: IntelligenceDocType;
  subject: string;
  jobId: string;
  status: 'approved' | 'indexed';
  pageCount: number;
  chunkCount: number;
  summary: string;
  topics: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface KnowledgeChunkRecord {
  id: string;
  ownerId: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: 'document' | 'task' | 'note' | 'mission_summary';
  pageNumber: number;
  chunkIndex: number;
  text: string;
  embeddingModel: string;
  embedding: number[];
  createdAt?: unknown;
}

export interface ExtractedDocumentItem {
  id: string;
  title: string;
  subject: string;
  description: string;
  requiredAction: string;
  category: TaskCategory;
  priority: TaskPriority;
  /** Strictly empty string when no explicit date appears in the source document. */
  dueDate: string;
  dueTime: string;
  estimatedMinutes: number;
  pageReferences: number[];
  sourceExcerpt: string;
  itemKind: 'assignment' | 'exam' | 'event' | 'topic' | 'action';
  approved: boolean;
}

export interface DocumentExtractionResult {
  subject: string;
  docType: IntelligenceDocType;
  summary: string;
  topics: string[];
  examDates: Array<{ label: string; date: string; pageReferences: number[] }>;
  importantEvents: Array<{ label: string; date: string; pageReferences: number[] }>;
  items: ExtractedDocumentItem[];
  pageCount: number;
  pages: DocumentPageText[];
}

export interface PrismDecisionEvaluation {
  candidateId: string;
  model: string;
  urgencyScore: number | null; // 1..5 scale from sarvam-prism
  deadlineRiskProbability: number | null; // 0..1 noul
  importanceChoice: 'critical' | 'important' | 'routine' | null;
  importanceProbabilities: Record<string, number>;
  scheduleSuitability: 'deep_focus' | 'quick_win' | 'deferrable' | null;
  duplicateProbability: number | null; // 0..1 noul
  clarificationProbability: number | null; // 0..1 noul
  recommendedPriority: TaskPriority;
  confidence: number; // 0..1
  requiresReview: boolean;
  explanation: string;
}

export interface SemanticSearchHit {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: 'document' | 'task' | 'note' | 'mission_summary';
  pageNumber: number;
  text: string;
  score: number;
}

export interface MissionPlanGenerationResult {
  planTitle: string;
  summary: string;
  targetDate: string;
  availableStart: string;
  availableEnd: string;
  totalScheduledMinutes: number;
  maxAvailableMinutes: number;
  dailySlots: PlanSlot[];
  weeklyPlan: Array<{
    dayLabel: string;
    focusTheme: string;
    tasks: string[];
    estimatedMinutes: number;
  }>;
  priorityExplanations: Array<{
    title: string;
    reason: string;
  }>;
}

// ---------- Talk Mode (Voice Agents) & Mission Operator (Managed Agents) ----------

export type SafeAgentToolName =
  | 'getTodayTasks'
  | 'getUpcomingDeadlines'
  | 'searchUserDocuments'
  | 'generateDailyPlan'
  | 'createTaskDraft'
  | 'proposeScheduleChange'
  | 'getProgressSummary';

export interface AgentProposal {
  id: string;
  ownerId: string;
  kind: 'create_task' | 'schedule_change';
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  title: string;
  summary: string;
  requiresConfirmation: true;
  createdAt: string;
  expiresAt: string;
  resolvedAt?: string;
  payload: Record<string, unknown>;
}

export interface AgentToolResult {
  tool: SafeAgentToolName;
  ok: true;
  ownerId: string;
  requiresConfirmation: boolean;
  summary: string;
  data: Record<string, unknown>;
  proposal?: AgentProposal;
}

export interface VoiceAgentStatus {
  ready: boolean;
  setupRequired: boolean;
  featureEnabled: boolean;
  featureDisabledReason: string | null;
  securityAdvisory: string;
  maxSessionDurationSec: number;
  allowedSampleRates: number[];
  orgConfigured: boolean;
  workspaceConfigured: boolean;
  agentIdConfigured: boolean;
  apiKeyConfigured: boolean;
  missingEnvVars: string[];
  runtimeProxyBaseUrl: string;
  orgId: string | null;
  workspaceId: string | null;
  appId: string | null;
  embedPackage: string;
  embedDocsUrl: string;
}

export interface ManagedAgentStatus {
  ready: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  apiKeyConfigured: boolean;
  agentIdConfigured: boolean;
  endpointBase: string;
  docsUrl: string;
}

export interface OperatorSessionItem {
  id: string;
  title: string;
  createdAt: string;
  status: string;
  source: 'sarvam_managed_agent';
  raw?: Record<string, unknown>;
}

export interface OperatorApprovalItem {
  id: string;
  conversationId?: string;
  toolName: string;
  reason: string;
  status: 'pending' | 'approved' | 'edited' | 'denied';
  argumentsPreview: string;
  raw?: Record<string, unknown>;
}

export interface OperatorScheduleItem {
  id: string;
  name: string;
  cronExpression: string;
  timezone: string;
  promptTemplate: string;
  overlapPolicy: 'skip' | 'buffer_one' | 'allow';
  maxRuntimeSec: number;
  status: string;
}

export interface AgentTranscriptEntry {
  id: string;
  role: 'user' | 'agent' | 'tool' | 'system';
  text: string;
  timestamp: string;
  toolName?: SafeAgentToolName;
  proposal?: AgentProposal;
}

// ---------- Study Capsule & Progress Studio Types ----------

export type StudyCapsuleSourceKind = 'topic' | 'mission' | 'document' | 'weekly_story';

export interface StudyCapsuleRecord {
  id: string;
  ownerId: string;
  sourceKind: StudyCapsuleSourceKind;
  sourceTitle: string;
  title: string;
  language: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
  scriptText: string;
  durationEstimateSec: number;
  isDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DubbingExportArtifact {
  targetLanguage: string;
  exportType: string;
  status: string;
  downloadUrl: string | null;
  validated: boolean;
}

export interface DubbingJobRecord {
  id: string;
  ownerId: string;
  jobId: string;
  jobName: string;
  mediaType: 'video' | 'audio';
  sourceLanguage: string;
  targetLanguages: string[];
  exportOptions: Array<'video' | 'audio' | 'audio_vocals' | 'srt' | 'vtt'>;
  status: 'created' | 'uploaded' | 'queued' | 'in_progress' | 'completed' | 'failed';
  progress: number;
  currentStep: string;
  rightsAttested: true;
  outputCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProgressStoryStats {
  periodLabel: string;
  missionsCompletedThisWeek: number;
  missionsCompletedTotal: number;
  pendingMissionsCount: number;
  overdueCount: number;
  focusMinutesThisWeek: number;
  focusSessionsThisWeek: number;
  subjectsStudied: string[];
  completedTitlesSample: string[];
  upcomingTitlesSample: string[];
  documentsIndexedCount: number;
  hasRealActivity: boolean;
}

