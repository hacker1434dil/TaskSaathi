# Sarvam AI Ecosystem Product Usage in TaskSaathi

This document maps each of the **11 Sarvam AI capabilities** (12 registry entries in `server/sarvam/registry.ts`) to its exact user-facing feature, upstream API/SDK contract, Express proxy routes, frontend UI entry points, security/auth gates, offline test verification, and live credential setup requirements.

> **Verification Honesty Rule:** In the current container runtime, `SARVAM_API_KEY`, `SARVAM_VOICE_*`, and `SARVAM_MANAGED_AGENT_ID` are unset (`false`). All **unit, schema, URL-allowlist, auth (`401`), rate-limit (`429`), and build checks PASSED**, while **live upstream Sarvam API roundtrips are `BLOCKED` pending real credentials**. No integration is marked `Verified` from key presence alone.

---

## 1. Sarvam 105B (`chat_105b`)
- **Feature inside TaskSaathi:** Daily schedule generation, task step breakdown, procrastination coaching, voice intent parsing, dashboard Q&A, capture mission extraction, document-to-mission structured extraction & weekly planning, and Study Capsule narration script authoring.
- **API Endpoint / Model:** `POST https://api.sarvam.ai/v2/chat/completions` (`model: "sarvam-105b"`).
- **Backend Source Files:** `server/sarvam/services/chatService.ts`, `server/sarvam/services/documentIntelligenceService.ts`, `server/sarvam/services/studioService.ts`, `server/sarvam/services/verificationService.ts`, `server.ts`.
- **Express Proxy Routes:** `/api/ai/plan`, `/api/ai/breakdown`, `/api/ai/coach`, `/api/ai/interpret-command`, `/api/ai/assistant`, `/api/ai/weekly-summary`, `/api/ai/extract-missions`, `/api/ai/mission-briefing`, `/api/doc-intelligence/extract-text`, `/api/doc-intelligence/generate-plan`, `/api/studio/capsules/script`, `/api/integrations/sarvam/verify/chat_105b`.
- **Frontend Entry Points:** `DashboardView.tsx`, `CaptureInboxView.tsx`, `DocIntelligenceView.tsx`, `PlannerView.tsx`, `TasksView.tsx`, `InsightsView.tsx`, `CreativeStudioView.tsx`, `ProcrastinationCoachModal.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** Firebase ID Token (`requireAuth`) + pre-auth `aiIpRateLimiter` + per-UID rate limit + `standard` daily quota (`200/day`).
- **Observed Test Status:** Structural/unit/route-401/rate-limit checks **PASS**; live `api.sarvam.ai` roundtrip **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY` (server-side `.env`).

## 2. Token Factory Embeddings (`embeddings`)
- **Feature inside TaskSaathi:** Embeds parsed document chunks (768-dim vectors) and semantic search queries so users can search across syllabuses, assignments, and study material by meaning.
- **API Endpoint / Model:** `POST https://api.sarvam.ai/v2/embeddings` (`model: "embeddinggemma-2"`).
- **Backend Source Files:** `server/sarvam/services/tokenFactoryService.ts`, `server/sarvam/services/documentIntelligenceService.ts`, `src/lib/documentIntelligence.ts`.
- **Express Proxy Routes:** `/api/integrations/sarvam/embeddings`, `/api/doc-intelligence/embeddings`, `/api/doc-intelligence/search`, `/api/integrations/sarvam/verify/embeddings`.
- **Frontend Entry Points:** `DocIntelligenceView.tsx` (Index Document Memory + Semantic Search), `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `aiIpRateLimiter` + SHA-256 15-min cache + `standard` quota (`200/day`). Semantic search (`rankChunksBySimilarity`) filters strictly by `ownerId`.
- **Observed Test Status:** Unit tests for vector similarity, foreign `ownerId` isolation, route auth (`401`), and health truthfulness **PASS**; live embedding generation **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 3. Sarvam Prism Decisions API (`decisions_prism`)
- **Feature inside TaskSaathi:** Calibrated structured classification of extracted tasks: urgency (`score` 1–5), deadline risk (`noul`), importance (`choice`: `critical`/`important`/`routine`), schedule suitability (`choice`), duplicate risk (`noul`), and clarification need (`noul`).
- **API Endpoint / Model:** `POST https://api.sarvam.ai/v2/systemone` (`model: "sarvam-prism"`).
- **Backend Source Files:** `server/sarvam/services/tokenFactoryService.ts`, `server/sarvam/services/documentIntelligenceService.ts`.
- **Express Proxy Routes:** `/api/integrations/sarvam/decisions`, `/api/doc-intelligence/prism-evaluate`, `/api/integrations/sarvam/verify/decisions_prism`.
- **Frontend Entry Points:** `DocIntelligenceView.tsx` ("Evaluate Priority with Sarvam Prism"), `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `aiIpRateLimiter` + `standard` quota (`200/day`).
- **Observed Test Status:** Decision parsing, review-flagging, schema validation, and `401` checks **PASS**; live Prism scoring **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 4. Saaras v4 (`stt_saaras_v4`)
- **Feature inside TaskSaathi:** Multilingual audio transcription (`transcribe`, `translate`, `verbatim`, `translit`, `codemix`) with auto language detection and TaskSaathi keyterms (`<=30s`, `<=10 MB`, in-memory upload).
- **API Endpoint / Model:** `POST https://api.sarvam.ai/speech-to-text` (`model: "saaras:v4"`).
- **Backend Source Files:** `server/sarvam/services/speechService.ts`, `src/lib/audioValidation.ts`, `server.ts`.
- **Express Proxy Routes:** `/api/voice/transcribe`, `/api/integrations/sarvam/verify/stt_saaras_v4`.
- **Frontend Entry Points:** `VoiceView.tsx` (Voice Command Mode), `CaptureInboxView.tsx`, `DashboardView.tsx` (Quick Mic), `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `voiceIpRateLimiter` + audio magic-byte validation (`validateAudioUpload`) + `media` quota (`60/day`).
- **Observed Test Status:** Magic-byte spoofing rejection, duration/size caps, silent WAV probe builder, and `401` checks **PASS**; live transcription **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 5. Bulbul v4 Flash (`tts_bulbul_v4`)
- **Feature inside TaskSaathi:** Spoken multilingual replies in Talk to Saathi, Study Capsule `.wav` audio synthesis (including multi-chunk PCM WAV stitching), Focus & Recap spoken summaries, and Settings voice preview across 6 documented Bulbul v4 Flash speakers.
- **API Endpoint / Model:** `POST https://api.sarvam.ai/text-to-speech` (`model: "bulbul:v4-flash"`).
- **Backend Source Files:** `server/sarvam/services/speechService.ts`, `server/sarvam/services/studioService.ts`, `server.ts`.
- **Express Proxy Routes:** `/api/voice/speak`, `/api/studio/capsules/audio`, `/api/integrations/sarvam/verify/tts_bulbul_v4`.
- **Frontend Entry Points:** `VoiceView.tsx`, `CreativeStudioView.tsx`, `FocusView.tsx`, `SettingsView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `voiceIpRateLimiter` + speaker allowlist + `firestore.rules` speaker allowlist + `media` quota (`60/day`).
- **Observed Test Status:** Speaker list validation, multi-chunk WAV header stitching unit tests, and `401` checks **PASS**; live TTS audio synthesis **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 6. Dictate API (`dictate`)
- **Feature inside TaskSaathi:** Intent-clean clip dictation using TaskSaathi domain vocabulary and style instructions while preserving both the raw transcript (`transcript`) and cleaned output (`text`).
- **API Endpoint / Model:** `POST https://api.sarvam.ai/v2/dictate` (`model: "dictate-v1"`).
- **Backend Source Files:** `server/sarvam/services/speechService.ts`, `server.ts`.
- **Express Proxy Routes:** `/api/voice/dictate`, `/api/integrations/sarvam/dictate`, `/api/integrations/sarvam/verify/dictate`.
- **Frontend Entry Points:** `VoiceView.tsx` (Dictate Task Mode), `CaptureInboxView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `voiceIpRateLimiter` + `validateAudioUpload` + `media` quota (`60/day`).
- **Observed Test Status:** Auth (`401`), RateLimit headers, and audio upload validation **PASS**; live dictation **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 7a. Mayura Translate (`mayura`)
- **Feature inside TaskSaathi:** Conversational, colloquial, and code-mixed translation (`<=1,000` chars) with native/Roman output script options across English and 9 Indian languages (`od-IN` excluded and handled by Sarvam Translate).
- **API Endpoint / Model:** `POST https://api.sarvam.ai/translate` (`model: "mayura:v1"`).
- **Backend Source Files:** `server/sarvam/services/translateService.ts`, `src/lib/languages.ts`.
- **Express Proxy Routes:** `/api/integrations/sarvam/translate`, `/api/integrations/sarvam/verify/mayura`.
- **Frontend Entry Points:** `TranslateControl.tsx` across `DashboardView.tsx`, `CaptureInboxView.tsx`, `VoiceView.tsx`, `CreativeStudioView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `aiIpRateLimiter` + 15-min SHA-256 server cache + client cache + `standard` quota (`200/day`).
- **Observed Test Status:** 1,000-char enforcement, cache key isolation, Odia routing exclusion tests, and `401` checks **PASS**; live translation **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 7b. Sarvam Translate (`sarvam_translate`)
- **Feature inside TaskSaathi:** Formal long-paragraph translation (`<=2,000` chars) covering all 22 scheduled Indian languages including Odia (`od-IN`), serving as automatic fallback whenever `od-IN` is selected.
- **API Endpoint / Model:** `POST https://api.sarvam.ai/translate` (`model: "sarvam-translate:v1"`).
- **Backend Source Files:** `server/sarvam/services/translateService.ts`, `src/lib/languages.ts`, `src/lib/languageVerification.ts`.
- **Express Proxy Routes:** `/api/integrations/sarvam/translate`, `/api/integrations/sarvam/verify/sarvam_translate`.
- **Frontend Entry Points:** `TranslateControl.tsx`, `LanguageMatrix.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `aiIpRateLimiter` + `standard` quota (`200/day`).
- **Observed Test Status:** 2,000-char limit check, Odia routing test, and `401` check **PASS**; live translation **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 8. Document AI (`document_ai`)
- **Feature inside TaskSaathi:** Asynchronous upload, job status polling, and page-grounded parsing/extraction (`parse`, `extract`, `split`, `classify`) for college syllabuses, assignment sheets, timetables, and exam schedules.
- **API Endpoint:** `POST https://api.sarvam.ai/doc-ai/v1/job/{parse|extract|split|classify}`, `GET .../status`, `GET .../results`, `GET .../download-url` (strictly v1 endpoints; legacy endpoints banned and tested against).
- **Backend Source Files:** `server/sarvam/services/documentAiService.ts`, `server/sarvam/services/documentIntelligenceService.ts`, `src/lib/sarvamConfig.ts`.
- **Express Proxy Routes:** `/api/integrations/sarvam/doc-ai/*`, `/api/doc-intelligence/upload`, `/api/doc-intelligence/jobs/:jobId/status`, `/api/doc-intelligence/jobs/:jobId/extract`, `/api/integrations/sarvam/verify/document_ai`.
- **Frontend Entry Points:** `DocIntelligenceView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `heavyJobIpRateLimiter` (`20/min`) + `doc` quota (`20/day`) + strict signed-transfer URL validator (`validateSarvamSignedTransferUrl`).
- **Observed Test Status:** Page chunking, result normalization, deprecated-endpoint guard, minimal PDF fixture builder, and `401` checks **PASS**; live Document AI job processing **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 9. Voice Agents (`voice_agents`)
- **Feature inside TaskSaathi:** Real-time browser conversational voice sessions powered by `@sarvam/voice-agents-sdk/browser` + server-proxied signed `wss://` session URL negotiation and 7 owner-scoped mission tools (`getTodayTasks`, `getUpcomingDeadlines`, `searchUserDocuments`, `generateDailyPlan`, `createTaskDraft`, `proposeScheduleChange`, `getProgressSummary`).
- **SDK & API Origin:** `@sarvam/voice-agents-sdk` + `https://apps.sarvam.ai/api/{app-authoring|analytics}/v1/...`.
- **Backend Source Files:** `server/sarvam/services/voiceAgentsService.ts`, `server/sarvam/services/agentToolsService.ts`, `src/lib/sarvamConfig.ts`.
- **Express Proxy Routes:** `/api/agents/voice/status`, `/api/agents/voice/runtime/*`, `/api/agents/tools`, `/api/agents/tools/execute`, `/api/agents/proposals/*`, `/api/integrations/sarvam/voice-agents/status`, `/api/integrations/sarvam/verify/voice_agents`.
- **Frontend Entry Points:** `VoiceView.tsx` (Live Voice Agent Tab), `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + tenant ID match check (`403` on org/workspace/agent mismatch) + `wss://*.sarvam.ai` validator + `agent` quota (`30/day`). Mutating tools always return confirmation proposals.
- **Observed Test Status:** Tool isolation (`403` cross-user), schedule overlap detection, tenant-mismatch blocking, setup-required reporting, and `401` checks **PASS**; live Voice Agent WebSocket session **BLOCKED** (missing `SARVAM_API_KEY`, `SARVAM_VOICE_ORG_ID`, `SARVAM_VOICE_WORKSPACE_ID`, `SARVAM_VOICE_AGENT_ID`).
- **Setup Required:** `SARVAM_API_KEY`, `SARVAM_VOICE_ORG_ID`, `SARVAM_VOICE_WORKSPACE_ID`, `SARVAM_VOICE_AGENT_ID` + published agent version in Sarvam Voice Agents Console.

## 10. Content Studio (`studio_dubbing`)
- **Feature inside TaskSaathi:** Async multilingual video/audio localization workflow (`create → signed PUT upload → start → /live-status → /export-status`) paired with 105B + Bulbul v4 Flash Study Capsules and Weekly Progress Stories. Locks `voice_cloning: false` and enforces rights attestation (`rightsAttested: true`) plus per-UID ownership.
- **API Endpoint:** `POST https://api.sarvam.ai/dubbing/jobs`, signed storage URL `PUT`, `POST .../start`, `GET .../live-status`, `GET .../export-status`.
- **Backend Source Files:** `server/sarvam/services/dubbingService.ts`, `server/sarvam/services/studioService.ts`, `src/lib/mediaValidation.ts`.
- **Express Proxy Routes:** `/api/studio/capsules/script`, `/api/studio/capsules/audio`, `/api/studio/dubbing/jobs/*`, `/api/integrations/sarvam/dubbing/jobs/*`, `/api/integrations/sarvam/verify/studio_dubbing`.
- **Frontend Entry Points:** `CreativeStudioView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `heavyJobIpRateLimiter` + magic-byte media validator (`50 MB` preview proxy cap) + `media` quota (`60/day`) + signed URL validator.
- **Observed Test Status:** Media validation, `voice_cloning=false` payload enforcement, rights attestation check, verified weekly stats calculation, and `401` checks **PASS**; live Dubbing job execution **BLOCKED** (missing `SARVAM_API_KEY`).
- **Setup Required:** `SARVAM_API_KEY`.

## 11. CoWork / Managed Agents (`managed_agents`)
- **Feature inside TaskSaathi:** Autonomous multi-step Mission Operator workspace supporting conversation sessions, scoped context turns, explicit held tool approvals (`approve`/`edit`/`deny`), and recurring cron briefing schedules.
- **API Origin & Endpoints:** `https://chat.sarvamclaw.sarvam.ai/v2/agents`, `/v1/conversations`, `/v1/responses`, `/v1/approvals/:id`, `/v2/agents/:id/schedules`.
- **Backend Source Files:** `server/sarvam/services/managedAgentsService.ts`, `server/sarvam/services/agentToolsService.ts`, `server.ts`.
- **Express Proxy Routes:** `/api/agents/operator/status`, `/api/agents/operator/sessions/*`, `/api/agents/operator/approvals/*`, `/api/agents/operator/schedules/*`, `/api/integrations/sarvam/managed-agents/*`, `/api/integrations/sarvam/verify/managed_agents`.
- **Frontend Entry Points:** `OperatorView.tsx`, `SarvamIntegrationDashboard.tsx`.
- **Auth & Limits:** `requireAuth` + `Authorization: Bearer <SARVAM_API_KEY>` + `X-Panja-Origin: managed_agents` + strict host group validation + `agent` quota (`30/day`).
- **Observed Test Status:** URL validation, setup-required reporting, safe tool isolation, and `401` checks **PASS**; live CoWork session & cron calls **BLOCKED** (missing `SARVAM_API_KEY` and `SARVAM_MANAGED_AGENT_ID`).
- **Setup Required:** `SARVAM_API_KEY`, `SARVAM_MANAGED_AGENT_ID` provisioned in Sarvam Managed Agents Console.
