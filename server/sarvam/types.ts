import type { SarvamHostGroup } from '../../src/lib/sarvamConfig.ts';

export type SarvamProductId =
  | 'chat_105b'
  | 'stt_saaras_v4'
  | 'tts_bulbul_v4'
  | 'embeddings'
  | 'decisions_prism'
  | 'dictate'
  | 'mayura'
  | 'sarvam_translate'
  | 'document_ai'
  | 'voice_agents'
  | 'studio_dubbing'
  | 'managed_agents';

export type SarvamQuotaTier = 'standard' | 'media' | 'doc' | 'agent';

export type SarvamConfigState =
  | 'verified'
  | 'configured_unverified'
  | 'setup_required'
  | 'error';

export type SarvamErrorCategory =
  | 'none'
  | 'not_configured'
  | 'auth_failed'
  | 'insufficient_credits'
  | 'rate_limited'
  | 'timeout'
  | 'invalid_request'
  | 'invalid_response'
  | 'upstream_unavailable'
  | 'network_error';

export interface SarvamRegistryEntry {
  id: SarvamProductId;
  productName: string;
  capability: string;
  hostGroup: SarvamHostGroup;
  apiEndpoint: string;
  backendModule: string;
  frontendFeature: string;
  supportedLanguages: string;
  verificationTest: string;
  configRequirements: ReadonlyArray<string>;
  docsUrl: string;
  quotaTier: SarvamQuotaTier;
  model?: string;
}

export interface SarvamProductHealth {
  id: SarvamProductId;
  productName: string;
  capability: string;
  configState: SarvamConfigState;
  configured: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  configRequirements: ReadonlyArray<string>;
  lastVerifiedAt: string | null;
  lastErrorCategory: SarvamErrorCategory;
  quotaTier: SarvamQuotaTier;
  apiEndpoint: string;
  backendModule: string;
  frontendFeature: string;
  supportedLanguages: string;
  verificationTest: string;
  docsUrl: string;
}

export interface SarvamQuotaSnapshot {
  tier: SarvamQuotaTier;
  usedToday: number;
  limitPerDay: number;
  remaining: number;
}

// ---------- Service DTOs ----------

export interface EmbeddingsRequest {
  input: string | string[];
  model?: 'embeddinggemma-2';
}

export interface EmbeddingsResponse {
  model: string;
  embeddings: Array<{ index: number; embedding: number[] }>;
  cached: boolean;
  usage?: { promptTokens?: number; totalTokens?: number };
}

export interface DecisionQuestion {
  type: 'noul' | 'choice' | 'score';
  instructions: string;
  choices?: string[];
  scale?: number;
}

export interface DecisionsRequest {
  state: string;
  questions: Record<string, DecisionQuestion>;
  model?: 'sarvam-prism';
}

export interface DecisionsResponse {
  model: string;
  decisions: Record<string, unknown>;
}

export interface TranslateRequest {
  input: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  model: 'mayura:v1' | 'sarvam-translate:v1';
  mode?: 'formal' | 'modern-colloquial' | 'classic-colloquial' | 'code-mixed';
  numeralsFormat?: 'international' | 'native';
  outputScript?: 'fully-native' | 'roman' | 'spoken-form-in-native';
}

export interface TranslateResponse {
  model: string;
  translatedText: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  cached: boolean;
}

export interface DictateRequest {
  audioBytes: Buffer;
  filename: string;
  mimeType: string;
  languageCode?: string;
  mode?: 'codemix' | 'translit';
  context?: string;
  contextReference?: string;
  style?: string;
  vocabulary?: string[];
  outputRules?: string;
}

export interface DictateResponse {
  requestId: string;
  model: string;
  /** Raw unchanged speech transcript (keeps fillers, repeats, false starts). */
  rawTranscript: string;
  /** Polished, ready-to-use dictated text. */
  text: string;
  languageCode: string | null;
  degraded: boolean;
}

export type DocAiOperation = 'parse' | 'extract' | 'split' | 'classify';

export interface DocAiJobCreateResponse {
  jobId: string;
  operation: DocAiOperation;
  status: string;
}

export interface DocAiJobStatusResponse {
  jobId: string;
  status: string;
  raw: Record<string, unknown>;
}

export type DubbingExportOption = 'video' | 'audio' | 'audio_vocals' | 'srt' | 'vtt';

export interface DubbingJobCreateRequest {
  name: string;
  sourceLanguage: string;
  targetLanguages: string[];
  mediaType?: 'video' | 'audio';
  exportOptions?: DubbingExportOption[];
  rightsAttested: boolean;
  presetSpeaker?: string;
}

export interface DubbingJobCreateResponse {
  jobId: string;
  uploadUrlValidated: boolean;
  /** Returned only after passing strict signed-transfer URL validation. */
  uploadUrl: string | null;
  status: string;
  voiceCloning: false;
}

export interface DubbingLiveStatusNormalized {
  jobId: string;
  status: 'created' | 'uploaded' | 'queued' | 'in_progress' | 'completed' | 'failed' | string;
  progress: number;
  currentStep: string;
  errorMessage: string | null;
  raw: Record<string, unknown>;
}

export interface DubbingExportArtifact {
  targetLanguage: string;
  exportType: string;
  status: string;
  downloadUrl: string | null;
  validated: boolean;
}

export interface ManagedAgentSummary {
  id: string;
  name: string;
  raw: Record<string, unknown>;
}

export interface VoiceAgentHealthSummary {
  orgConfigured: boolean;
  workspaceConfigured: boolean;
  agentIdConfigured: boolean;
  apiKeyConfigured?: boolean;
  ready?: boolean;
  missingEnvVars?: string[];
  endpointBase: string;
}

export type SafeAgentToolName =
  | 'getTodayTasks'
  | 'getUpcomingDeadlines'
  | 'searchUserDocuments'
  | 'generateDailyPlan'
  | 'createTaskDraft'
  | 'proposeScheduleChange'
  | 'getProgressSummary';

export type AgentProposalKind = 'create_task' | 'schedule_change';

export interface AgentProposalRecord {
  id: string;
  ownerId: string;
  kind: AgentProposalKind;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  title: string;
  summary: string;
  requiresConfirmation: true;
  createdAt: string;
  expiresAt: string;
  resolvedAt?: string;
  payload: Record<string, unknown>;
}

export interface AgentToolExecutionResult {
  tool: SafeAgentToolName;
  ok: true;
  ownerId: string;
  requiresConfirmation: boolean;
  summary: string;
  data: Record<string, unknown>;
  proposal?: AgentProposalRecord;
}

export interface VoiceAgentSessionConfigResponse {
  ready: boolean;
  setupRequired: boolean;
  featureEnabled: boolean;
  featureDisabledReason: string | null;
  securityAdvisory: string;
  maxSessionDurationSec: number;
  allowedSampleRates: number[];
  missingEnvVars: string[];
  runtimeProxyBaseUrl: string;
  orgId: string | null;
  workspaceId: string | null;
  appId: string | null;
  embedPackage: string;
  embedDocsUrl: string;
}

export interface ManagedAgentConfigSummary {
  ready: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  apiKeyConfigured: boolean;
  agentIdConfigured: boolean;
  endpointBase: string;
  docsUrl: string;
}

export interface ManagedOperatorTurnResult {
  conversationId: string;
  responseId: string | null;
  status: string;
  assistantText: string;
  events: Array<{ type: string; summary: string }>;
  pendingApprovals: Array<Record<string, unknown>>;
  raw: Record<string, unknown>;
}

export interface ManagedAgentScheduleInput {
  name: string;
  cronExpression: string;
  timezone: string;
  promptTemplate: string;
  overlapPolicy: 'skip' | 'buffer_one' | 'allow';
  maxRuntimeSec: number;
}

