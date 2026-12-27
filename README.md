# TaskSaathi – Your Multilingual AI Mission Assistant

**From voice, documents and ideas to a completed daily plan.**

TaskSaathi is a full-stack multilingual AI productivity platform built for Indian students and young professionals. It turns syllabuses, assignment PDFs, lecture notes, voice commands, and spoken ideas into prioritized, deadline-aware missions and realistic daily schedules across **10 Indian languages plus English (India)**.

---

## 1. Project Introduction

TaskSaathi implements an end-to-end daily execution loop centered around one cohesive workflow:

**CAPTURE → UNDERSTAND → PRIORITIZE → PLAN → EXECUTE → REVIEW**

Instead of acting as a static checklist, TaskSaathi connects **11 Sarvam AI capabilities** (12 API/SDK integrations) behind a verified Express proxy with **Firebase Authentication** and **Cloud Firestore** owner-isolated persistence.

---

## 2. Problem Statement

Students and early-career professionals in India juggle syllabus PDFs, assignment instructions, WhatsApp/voice reminders, class timetables, and scattered lecture notes across English and regional Indian languages. Standard to-do apps require manual data entry and treat every item equally—leaving users overwhelmed without knowing what is truly urgent, what belongs today, or how much fits into realistic study/work hours.

---

## 3. Unique Solution

TaskSaathi solves this by unifying document intelligence, speech-first input, calibrated priority triage, human-approved scheduling, and audio study/localization tools in one multilingual workspace:

- **Document-to-Mission Intelligence:** Async Document AI extraction + EmbeddingGemma 2 semantic memory + Sarvam Prism calibrated urgency/risk decisions + Sarvam 105B non-overlapping schedule generation.
- **Voice-First Capture & Command:** Saaras v4 multilingual STT, Dictate v2 intent-clean clip dictation (retaining raw transcripts), Bulbul v4 Flash spoken briefings, and `@sarvam/voice-agents-sdk` live conversational voice sessions.
- **Autonomous Mission Operator:** Hosted Sarvam Managed Agents / CoWork sessions with strict tool-level confirmation gates and recurring briefing schedules.
- **Study Capsule & Dubbing Studio:** Turn topics, completed missions, uploaded documents, and real weekly stats into narrated multilingual Study Capsules or localized audio/video via Content Studio Dubbing.

---

## 4. Complete Feature List

1. **Mission Control (`DashboardView`):** Personalized daily greeting, Top-3 AI mission briefing (`Sarvam 105B`), active time-blocked plan snapshot, upcoming deadlines, quick voice mic, and TranslateControl.
2. **Doc Intelligence (`DocIntelligenceView`):** Upload syllabus/assignment/timetable PDFs or paste notes; run async Document AI v1 OCR/parse jobs; inspect page citations (`Source: Title (Pages: ...)`), topics, and exam dates; evaluate candidates via **Sarvam Prism**; index 768-dim **EmbeddingGemma 2** vectors; search document memory semantically; approve unique non-duplicate missions into Firestore.
3. **Capture Inbox (`CaptureInboxView`):** Collect raw text, pasted notes, and voice recordings; transcribe/translate/transliterate (`Saaras v4`) or polish (`Dictate v2`); extract structured mission candidates via `Sarvam 105B`.
4. **Mission Board (`TasksView`):** Stage-based workflow (`Captured → Reviewed → Planned → In Progress → Completed`), filters, subtasks, AI Task Breakdown, duplicate prevention, and inline reminders.
5. **Plan Studio (`PlannerView`):** Realistic daily schedule builder inside user work hours with break buffers, chronological non-overlapping slot enforcement (`sanitizeSlots`), and one-click slot-to-task conversion.
6. **Talk to Saathi (`VoiceView`):** 3 modes in one hub:
   - *Live Voice Agent SDK* (`@sarvam/voice-agents-sdk/browser` + server-scoped tools)
   - *Dictate Task Mode* (`POST /v2/dictate` with TaskSaathi vocabulary + raw/cleaned comparison)
   - *Multilingual Voice Command* (`Saaras v4` + `Sarvam 105B` intent parsing + `Bulbul v4 Flash` audio playback, requiring confirmation before mutations)
7. **Mission Operator (`OperatorView`):** Hosted **Sarvam CoWork / Managed Agents** sessions, real-time turns with strictly owner-filtered user task snapshots, held tool approvals (`approve` / `edit` / `deny`), and recurring cron schedules.
8. **Study Capsule & Dubbing Studio (`CreativeStudioView`):** Generate & edit narration scripts (`Sarvam 105B`), synthesize audio (`Bulbul v4 Flash`), narrate verified real Weekly Progress Stories, and run **Content Studio Dubbing** jobs (`create → signed upload → start → status → exports`).
9. **Focus & Recap (`FocusView`) + Insights (`InsightsView`) + Coach (`ProcrastinationCoachModal`):** Pomodoro timer logging Firestore focus sessions, weekly progress analytics, spoken recaps, and AI procrastination unblocking.
10. **Settings & Sarvam Product Integration Dashboard (`SettingsView` + `SarvamIntegrationDashboard`):** Language/speaker/theme preferences, Firebase connectivity diagnostics, **live 12-integration health & manual per-product test console**, and the **11-language cross-product support matrix**.

---

## 5. Architecture

```text
React 19 SPA (Vite + Tailwind v4)
  ├── UI Views & Components (11-language i18n, Recharts, Lucide, @sarvam/voice-agents-sdk/browser)
  ├── Direct Firebase Client SDK (Auth + Cloud Firestore under owner-isolated firestore.rules)
  └── Authenticated Fetch (+ Firebase ID Token Bearer Header)
        │
        ▼
Express Backend (`server.ts`, Port 3000)
  ├── Security Middleware (Trust Proxy parser, Pre-Auth Cost-Tiered express-rate-limit, No-Store Headers)
  ├── Firebase Admin `verifyIdToken` + Per-UID Sliding-Window Limiter & Daily Quota Store
  ├── Strict URL Host Allowlists (`src/lib/sarvamConfig.ts`) + Separate Signed-Transfer Validator
  └── Modular Sarvam Service Layer (`server/sarvam/services/*`)
        ├── api.sarvam.ai        (105B, Saaras, Bulbul, Dictate, Embeddings, Prism, Mayura, Translate, Doc AI, Dubbing)
        ├── apps.sarvam.ai       (Voice Agents Authoring, Runtime WS Proxy, Analytics)
        └── chat.sarvamclaw.sarvam.ai (Managed Agents / CoWork)
```

- **Strict Secret Isolation:** Zero `VITE_`-prefixed AI secrets. Every Sarvam key and agent ID stays exclusively in Express server memory.
- **Explicit Human Confirmation:** Neither Voice Agents nor Managed Agents write directly to Firestore; mutating tools return single-use confirmation proposals executed only by the authenticated client under `firestore.rules`.

---

## 6. Technology Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Recharts, `@sarvam/voice-agents-sdk`
- **Backend:** Node.js 22, Express 4, `tsx`, Zod 4, Multer 2 (memory storage), `express-rate-limit` 8
- **Auth & Persistence:** Firebase Authentication (Google Sign-In), Cloud Firestore (`firestore.rules`, `firebase-admin` 14)
- **Testing & Quality:** Node.js built-in test runner (`node --test`, `tsx --test`), ESLint 10 (`@firebase/eslint-plugin-security-rules`), TypeScript (`tsc --noEmit`)

---

## 7. All 11 Sarvam Product Integrations

*(12 registry entries covering all 11 required Sarvam AI capabilities. See `docs/SARVAM_PRODUCT_USAGE.md` for line-by-line API and verification details.)*

| # | Sarvam Capability | Model / SDK | Backend Service & Proxy Route | User-Facing Feature |
| --- | --- | --- | --- | --- |
| 1 | **Sarvam 105B** | `sarvam-105b` | `chatService.ts`, `server.ts` (`/api/ai/*`, `/api/doc-intelligence/*`, `/api/studio/*`) | Mission Control, Capture Inbox, Plan Studio, Coach, Insights, Doc Plan, Study Scripts |
| 2 | **Token Factory Embeddings** | `embeddinggemma-2` | `tokenFactoryService.ts`, `documentIntelligenceService.ts` (`/api/doc-intelligence/embeddings`, `/search`) | Doc Intelligence Semantic Memory Indexing & Search |
| 3 | **Sarvam Prism** | `sarvam-prism` | `tokenFactoryService.ts`, `documentIntelligenceService.ts` (`/api/doc-intelligence/prism-evaluate`) | Urgency (1–5), Deadline Risk (`noul`), Importance Tier, Duplicate Check |
| 4 | **Saaras** | `saaras:v4` | `speechService.ts`, `server.ts` (`/api/voice/transcribe`) | Speech-to-Text (`transcribe`, `translate`, `verbatim`, `translit`, `codemix`) |
| 5 | **Bulbul** | `bulbul:v4-flash` | `speechService.ts`, `studioService.ts` (`/api/voice/speak`, `/api/studio/capsules/audio`) | Voice Replies, Briefings, Focus Recap, Study Capsule Narration (6 verified speakers) |
| 6 | **Dictate** | `dictate-v1` | `speechService.ts` (`/api/voice/dictate`, `/api/integrations/sarvam/dictate`) | Intent-clean Voice Task Dictation (raw + polished output) |
| 7a | **Mayura** | `mayura:v1` | `translateService.ts` (`/api/integrations/sarvam/translate`) | Conversational, colloquial & code-mixed translation (`<=1,000` chars) |
| 7b | **Sarvam Translate** | `sarvam-translate:v1` | `translateService.ts` (`/api/integrations/sarvam/translate`) | Formal translation across 22 Indian languages (`<=2,000` chars) & Odia auto-routing |
| 8 | **Document AI** | Document AI v1 | `documentAiService.ts` (`/api/integrations/sarvam/doc-ai/*`, `/api/doc-intelligence/*`) | Async Syllabus/Assignment/Timetable PDF Parse, Extract, Split, Classify |
| 9 | **Voice Agents** | `@sarvam/voice-agents-sdk` | `voiceAgentsService.ts`, `agentToolsService.ts` (`/api/agents/voice/*`) | Live Interactive Voice Agent & Tenant-Isolated Runtime WebSocket Proxy |
| 10 | **Content Studio** | Dubbing API | `dubbingService.ts`, `studioService.ts` (`/api/studio/dubbing/*`, `/api/studio/capsules/*`) | Multilingual Video/Audio Dubbing Lifecycle + Narrated Study Capsules |
| 11 | **CoWork / Managed Agents** | Managed Agents v1/v2 | `managedAgentsService.ts` (`/api/agents/operator/*`) | Autonomous CoWork Sessions, Tool Approval Queue, Cron Schedules |

---

## 8. Ten Indian-Language Support Matrix

TaskSaathi supports **10 Indian languages + English (India)** with **100% locale key parity** across `src/i18n/locales/*.ts` and honest per-product capability tracking:

| Language | Code | UI Locale | 105B / Prism / Embed / Doc AI / CoWork | Saaras v4 & Dictate v2 | Bulbul v4 (6 Personas) | Mayura (`mayura:v1`) | Sarvam Translate (`sarvam-translate:v1`) | Content Studio Dubbing | Voice Agents |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Hindi** | `hi-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Telugu** | `te-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Tamil** | `ta-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Kannada** | `kn-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Malayalam** | `ml-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Bengali** | `bn-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Marathi** | `mr-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Gujarati** | `gu-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Punjabi** | `pa-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |
| **Odia** | `od-IN` | Complete | Supported | Supported | Supported | **Excluded** (auto-routes) | Supported | Supported | Workspace cfg |
| **English (India)** | `en-IN` | Complete | Supported | Supported | Supported | Supported | Supported | Supported | Workspace cfg |

- **Odia (`od-IN`) Safeguard:** Official Mayura docs exclude `od-IN`, so `resolveTranslateModel()` automatically routes `od-IN` source/target translation requests to `sarvam-translate:v1`.

---

## 9. Installation & Setup (Plus Full Test Workflow)

> Requires **Node.js 22+** and `npm`. Use `--legacy-peer-deps` when installing with npm if peer-dependency ranges require it.

### 1. Install dependencies

```bash
npm install --legacy-peer-deps
```

### 2. Run unit tests (no server required)

Runs all unit & security suites (`functional`, `security`, `sarvam-ecosystem`, `document-intelligence`, `multilingual`, `agents`, `studio`, `integration-dashboard`):

```bash
npm run test:unit
```

### 3. Start the development server

Starts Express + Vite middleware on `http://localhost:3000`:

```bash
npm run dev
```

### 4. Run API integration tests (server must be running)

In a **second terminal** while `npm run dev` is listening on port `3000` (or set `QA_BASE_URL`):

```bash
npm run test:api
```

### 5. Run TypeScript checks, Firestore rules ESLint & Emulator tests

Static checks (no Java required):

```bash
npm run lint
npm run test:rules:lint
```

Isolated Firestore Emulator rules tests (**requires Java 25+** for `firebase-tools` 16+):

```bash
# Install Java 25 (Temurin) if not already installed, then verify:
java -version

# Run the full @firebase/rules-unit-testing suite against an isolated offline demo project
# (never touches production data and never deploys rules):
npm run test:rules
```

The emulator configuration lives in `firebase.json` (`127.0.0.1:8080`, `singleProjectMode: true`, `rules: "firestore.rules"`), and `tests/firestore.rules.test.ts` runs against `demo-tasksaathi` covering:
- **Authentication:** unauthenticated and unverified-email denials, verified-user access, and `list` blocks on `users`/`userPreferences`.
- **User isolation:** cross-user reads/writes/deletes, blanket `list` denials, `ownerId` spoofing prevention, and parent-plan ownership checks on child slots (including atomic `writeBatch` creation via `getAfter()`).
- **Daily plans & slots subcollection:** empty parent `slots: []` requirement, embedded-slot mutation block, valid slot creation, inverted times, invalid types/estimates/IDs, and mismatched `planId`.
- **Nested validation:** invalid intermediate indices across `subtasks` (`0..24`), `steps` (`0..11`), and `topics` (`0..24`), malformed fields, unexpected shadow fields, and oversized payloads.
- **Updates & deletes:** atomic task complete/restore allowlists, owner-hijack denial, and append-only `focusSessions` enforcement.

**Automated CI:** `.github/workflows/firestore-rules-tests.yml` runs on push/PR using **Temurin Java 25** + Node.js 22 to execute `test:rules:lint`, `test:rules`, `lint`, and `test:unit`. It uses read-only repository permissions and **never deploys rules or accesses production Firebase**.

### 6. Build the production frontend & start server

```bash
npm run build
NODE_ENV=production npm start
```

---

## 10. Environment Variables

Copy `.env.example` to `.env` for local runs (never prefix private keys with `VITE_`):

| Variable | Required For | Notes |
| --- | --- | --- |
| `SARVAM_API_KEY` | 105B, Saaras, Bulbul, Dictate, Embeddings, Prism, Mayura, Translate, Document AI, Dubbing | Read server-side only via `server.ts` & `httpClient.ts` |
| `SARVAM_VOICE_ORG_ID` | Live Voice Agents SDK | Provisioned in Sarvam Console -> Voice Agents |
| `SARVAM_VOICE_WORKSPACE_ID` | Live Voice Agents SDK | Provisioned in Sarvam Console -> Voice Agents |
| `SARVAM_VOICE_AGENT_ID` | Live Voice Agents SDK | Published agent app ID |
| `SARVAM_MANAGED_AGENT_ID` | Mission Operator (CoWork) | Hosted agent ID from `chat.sarvamclaw.sarvam.ai` |
| `TRUST_PROXY` | Reverse-proxy deployments | Number of proxy hops (`1`..`5`) or `'false'` |
| `SARVAM_QUOTA_*_PER_DAY` | Quota overrides | Defaults: `standard=200`, `media=60`, `doc=20`, `agent=30` |

---

## 11. Firebase Setup

1. Client config lives in `firebase-applet-config.json` (`projectId`, `appId`, `apiKey`, `authDomain`, `firestoreDatabaseId`).
2. `firebase-applet-config.json` stores the public Firebase Web API key needed by browser Auth/Firestore; restrict this key by HTTP referrer & Firebase APIs in Google Cloud Console. Never commit private `.env` files or service-account JSON keys.
3. **Security Rules (`firestore.rules`):** Review and deploy updated rules manually via `firebase deploy --only firestore:rules` for collections `users`, `userPreferences`, `tasks`, `dailyPlans`, `dailyPlans/{planId}/slots`, `focusSessions`, `reminders`, `documentSources`, `knowledgeChunks`, `studyCapsules`, and `dubbingJobs`. Every rule enforces email-verified `request.auth.uid == ownerId`.
4. **Isolated Firebase Emulator Suite:** Use `npm run test:rules` (Java 25+ required for `firebase-tools` 16+) for automated tests against `demo-tasksaathi`, or run `npx firebase emulators:start --only firestore,auth --project demo-tasksaathi` (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`) for manual interactive testing without touching production records.

---

## 12. Sarvam Setup

1. Set `SARVAM_API_KEY` in server secrets (`.env` locally or hosting secret store).
2. *(Optional for Live Voice Agents)*: Create & publish an agent in **Sarvam Console → Voice Agents**, then add `SARVAM_VOICE_ORG_ID`, `SARVAM_VOICE_WORKSPACE_ID`, and `SARVAM_VOICE_AGENT_ID` on the server.
3. *(Optional for Mission Operator)*: Provision a CoWork agent in **Sarvam Console → Managed Agents**, then add `SARVAM_MANAGED_AGENT_ID` on the server.
4. Sign in with Google in TaskSaathi → open **Settings → Sarvam AI Ecosystem Integration Dashboard** → click **Test** next to each product to confirm real live verification (`Verified` only appears after an actual test succeeds).

---

## 13. Deployment Instructions

```bash
npm ci --legacy-peer-deps
npm run lint
npx eslint firestore.rules
npm run build
NODE_ENV=production PORT=3000 TRUST_PROXY=1 npm start
```

Deploy `firestore.rules` to your Firebase project and verify `/api/health` returns `200 OK`.

---

## 14. Screenshots & Honest Visual State

Because this repository ships as a live web app without static screenshot PNGs committed inside `public/` or `docs/`, start the app (`npm run dev`) or open the deployed preview URL to capture screens for:
- **Mission Control** (`DashboardView`)
- **Doc Intelligence** (`DocIntelligenceView`)
- **Talk to Saathi** (`VoiceView`)
- **Mission Operator** (`OperatorView`)
- **Study Capsule & Dubbing Studio** (`CreativeStudioView`)
- **Settings → Sarvam Product Integration Dashboard** (`SarvamIntegrationDashboard`)

---

## 15. Demo Instructions (End-to-End 12-Step Judge Walkthrough)

1. Open TaskSaathi and sign in with Google (or click **Try Demo Workspace** to inspect UI structure offline—AI/voice probes require sign-in + server keys).
2. Open **Settings → Sarvam AI Ecosystem Integration Dashboard** to view all 12 Sarvam capabilities, routes, and 11-language support matrix; run manual **Test** probes where credentials are configured.
3. Navigate to **Doc Intelligence**, upload a syllabus PDF (Document AI v1 async job), wait for parsing, and review extracted assignments, topics, and page citations.
4. Click **Evaluate with Sarvam Prism** to inspect calibrated urgency (`1–5`), deadline risk, and clarifying flags, then click **Index Document Memory** (EmbeddingGemma 2) and test semantic search queries.
5. Generate a non-overlapping schedule with **Sarvam 105B**, check the tasks you want, and click **Approve & Save to Workspace** (duplicate guard skips already-pending items cleanly).
6. Open **Talk to Saathi**: try **Dictate Task Mode** (inspect raw vs polished transcript), **Voice Command** (`Saaras v4` + `Bulbul v4 Flash` audio reply + `TranslateControl`), or **Live Voice Agent** (once Voice Agent IDs are configured).
7. Open **Study Studio** to generate a script (`Sarvam 105B`) and narrate a Study Capsule or real Weekly Progress Story (`Bulbul v4 Flash`), or run a **Content Studio Dubbing** job with rights attestation.
8. Open **Mission Operator** to test CoWork sessions, tool approval confirmation gates, and recurring morning-briefing cron schedules.
