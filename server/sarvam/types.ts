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
  lastVerifiedAt: string | null;
  lastErrorCategory: SarvamErrorCategory;
  quotaTier: SarvamQuotaTier;
  apiEndpoint: string;
  backendModule: string;
  frontendFeature: string;
  verificationTest: string;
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
  style?: string;
  vocabulary?: string[];
  outputRules?: string;
}

export interface DictateResponse {
  requestId: string;
  text: string;
  languageCode: string | null;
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

export interface DubbingJobCreateRequest {
  name: string;
  sourceLanguage: string;
  targetLanguages: string[];
  mediaType?: 'video' | 'audio';
}

export interface DubbingJobCreateResponse {
  jobId: string;
  uploadUrlValidated: boolean;
  /** Returned only after passing strict signed-transfer URL validation. */
  uploadUrl: string | null;
  status: string;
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
  endpointBase: string;
}
