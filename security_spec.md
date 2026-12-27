# TaskSaathi Security & Reliability Specification

This document reconciles the security rules in `firestore.rules`, the schema in `firebase-blueprint.json`, backend state persistence, client storage isolation, and secret handling.

## 1. Access Control & Firestore Invariants
1. **Default deny**: A top-level `match /{document=**}` rule denies all reads and writes unless explicitly matched.
2. **Verified identity gate**: Every collection requires `request.auth != null && request.auth.token.email_verified == true` (`isVerifiedUser()`).
3. **Owner isolation**:
   - `users/{userId}` and `userPreferences/{userId}` restrict `get`, `create`, `update`, and `delete` strictly to `request.auth.uid == userId`, with `allow list: if false;`.
   - `tasks`, `dailyPlans`, `dailyPlans/{planId}/slots`, `focusSessions`, `reminders`, `documentSources`, `knowledgeChunks`, `studyCapsules`, and `dubbingJobs` restrict all operations strictly to `ownerId == request.auth.uid`.
   - Every `allow list` rule enforces `resource.data.ownerId == request.auth.uid`, rejecting blanket collection queries without an owner filter.
4. **Immutability**: `uid`, `ownerId`, `planId` (on slots), `jobId` (on dubbingJobs), and `createdAt` cannot be modified after creation. `focusSessions` and `knowledgeChunks` are strictly append-only (`allow update: if false;`), though owners may delete their own records.
5. **Server timestamps**: `createdAt == request.time` on create and `updatedAt == request.time` on create/update across mutable collections.
6. **Path ID hardening**: All single-document operations verify `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length `1..128`).
7. **No unexpected / shadow fields**:
   - Creates enforce both `data.keys().hasAll([...])` and `data.keys().hasOnly([...])`.
   - Updates call `isValid[Entity](incoming())` AND restrict `incoming().diff(existing()).affectedKeys().hasOnly([...])`.
8. **Format and size bounds**:
   - `users.email`: length `3..254`, matches `^[^@\s]+@[^@\s]+\.[^@\s]+$`.
   - `users.photoURL`: length `<= 1024`, empty or `https://...`.
   - `dueDate` / `completedDateKey`: `""` or `YYYY-MM-DD`; `dueTime`: `""` or `HH:MM`.
   - `workdayStart` / `workdayEnd` / `availableStart` / `availableEnd`: strict 24-hour `HH:MM`, and `availableEnd > availableStart`.
   - `reminderTime`: `""` or `YYYY-MM-DDTHH:MM[:SS[.mmm]][Z]`, length `<= 32`; `reminderStatus == 'scheduled'` requires non-empty `reminderTime`.
   - `dubbingJobs`: `rightsAttested == true` enforced on create and update; third-party voice cloning permanently disabled (`voice_cloning: false`).

## 2. Array Validation Coverage (Updated Audit 1)
Firestore Security Rules has no loop syntax and enforces a per-request expression cap (~1,000 expressions). All bounded flat arrays now validate **every single permitted index**:

| Collection / Field | Validator | Coverage | Max Size |
|---|---|---|---|
| `tasks.subtasks` | `isValidSubtaskList` | **Exhaustive** (`0..24`) | 25 maps (`id`, `title`, `completed`) |
| `dailyPlans/{planId}/slots/{slotId}.steps` | `isValidStepList` | **Exhaustive** (`0..11`) | 12 non-empty strings (`1..240` chars) |
| `documentSources.topics` | `isValidTopicList` | **Exhaustive** (`0..24`) | 25 non-empty strings (`1..120` chars) |
| `dubbingJobs.targetLanguages` | `isValidDubbingTargetList` | **Exhaustive** (`0..11`) | 12 allowlisted BCP-47 codes |
| `dubbingJobs.exportOptions` | `isValidDubbingExportList` | **Exhaustive** (`0..4`) | 5 allowlisted export types |
| `dailyPlans.slots` (legacy embedded field) | `isValidSlotList` + create/update lock | **Locked empty on create** (`incoming().slots.size() == 0`) and immutable/empty on update (`incoming().slots.size() == 0 \|\| incoming().slots == existing().slots`) | 0 for new plans (legacy read-only up to 30) |
| `knowledgeChunks.embedding` | `isValidEmbeddingVector` | Boundary + length check (`0` or `768`, `vec[0]` & `vec[767]` numbers) | 768 floats (checking all 768 individually exceeds Firestore Rules' 1,000-expression budget; validated server-side via Zod) |

### Subcollection Migration: `/dailyPlans/{planId}/slots/{slotId}`
- New daily plans store `slots: []` on the parent `/dailyPlans/{planId}` document and write every slot as an individual document inside `/dailyPlans/{planId}/slots/{slotId}` within the same `writeBatch`.
- Slot creation enforces `isValidSlotDoc(incoming(), planId)` (including exhaustive `isValidStepList` across indices `0..11`) and parent ownership via `getAfter(/databases/$(database)/documents/dailyPlans/$(planId)).data.ownerId == request.auth.uid`.
- Legacy plans containing embedded `slots` remain readable by their owner without migration data loss.

## 3. Server-Side Persistent State & Scaling Limitations (Audit 2)
The Express backend uses `server/sarvam/stateStore.ts` to persist security-critical runtime state atomically (temp file with `0o600` permissions + `renameSync`) inside `.data/` (or `TASKSAATHI_STATE_DIR`, gitignored):

| State | File | Persistence & Security Behavior |
|---|---|---|
| Per-UID daily Sarvam quotas (`quota.ts`) | `quota-usage.json` | Survives process restarts on the same container/disk. Resets cleanly on UTC day rollover. |
| Agent approval proposals (`agentToolsService.ts`) | `agent-proposals.json` | Pending, approved, and rejected proposals survive restarts so single-use replay prevention persists (`409` on replay, `403` on foreign UID). TTL 30 min. |
| Dubbing job ownership registry (`dubbingService.ts`) | `dubbing-jobs.json` | Ownership survives restarts. **Fail-closed** (`requireRegistered: true` by default on `upload`, `start`, `live-status`, `export-status`): unknown jobs return `404`, foreign UIDs return `403`. Single-use signed `uploadUrl` is cleared from memory **and** disk immediately after upload or start. |
| Product probe status (`health.ts`) | In-memory only | Intentionally **not** persisted across restarts so cold starts always reset to `configured_unverified` rather than falsely displaying `verified`. |
| Express rate limiters (`express-rate-limit`) | In-memory only | Single-instance burst protection only. **Not** global multi-instance protection. |

### Known Platform Limitations (Honest Disclosure)
- **Starter Tier IAM constraint**: The active GCP project (`iron-xylopolist-t3zd3`) is a Google-hosted Starter Tier project where IAM blocks server-side `firebase-admin` Firestore reads/writes (only `verifyIdToken()` works). Therefore, all Firestore reads/writes remain client-SDK under `firestore.rules`.
- **Single-instance vs. Multi-instance Cloud Run**: Local atomic JSON files survive *process restarts* on a writable filesystem, NOT ephemeral container replacements or horizontal scaling across multiple Cloud Run instances. For global multi-instance quotas, proposals, dubbing ownership, and rate limiting, attach a shared external store (Redis / Upstash / Cloud Memorystore) or upgrade to Blaze tier to enable IAM-backed `firebase-admin` Firestore transactions.

## 4. Client-Side Storage & Cross-Account Isolation (Audit 3)
- `translationCache.ts` stores cached translations strictly under `tasksaathi:translation-cache:v2:<uid>`, purges the legacy unscoped `v1` key on load, ignores writes when unauthenticated, and clears in-memory state immediately on account switch or sign-out.
- `missions.ts` (`missionMeta` and `captureInbox` offline drafts) validates `scopeId` against `^[a-zA-Z0-9_-]{1,128}$`, stores strictly under per-UID keys, and `App.tsx` clears all in-memory user-scoped state immediately when `onAuthStateChanged` detects a UID change or sign-out.
- `i18n` (`tasksaathi:ui-language:v1`) stores only the non-sensitive UI language code (e.g., `en-IN`, `hi-IN`).

## 5. Secret Security (Audit 4)
- `SARVAM_API_KEY` is read exclusively on the backend via `server/sarvam/env.ts` (`process.env.SARVAM_API_KEY`), with placeholder/empty detection.
- Zero `VITE_SARVAM*` variables, zero hardcoded secrets, zero raw key logging, and `/api/health` + `/api/integrations/sarvam/health` return booleans/categories only.
- `firebase-applet-config.json` contains **public** Firebase Web SDK client configuration (safe to commit; security is enforced by `firestore.rules` and Firebase Auth).
- `.gitignore` excludes `.env*` (keeping `!.env.example`), `.data/`, `*service-account*.json`, `*firebase-adminsdk*.json`, `*.pem`, and `*.key`.

## 6. Dependency & Test Notes (Audit 5)
- `npm audit --omit=dev` flags 1 transitive high-severity advisory (`speaker` DoS via `@sarvam/voice-agents-sdk`, no upstream fix available). `@sarvam/voice-agents-sdk` is intended for interactive voice sessions and is not fed untrusted server-side audio streams.
- **Firestore Emulator limitation**: In the current build container, `java`/`javac` and `@firebase/rules-unit-testing` are not installed, so live Firestore Emulator rules tests cannot execute here. Static ESLint validation (`npx eslint firestore.rules`) and structural unit/security tests execute and pass; emulator tests should be executed in CI with Java 17+ and `@firebase/rules-unit-testing`.

## 7. Security Test Matrix
| # | Scenario | Expected Result | Guard |
|---|---|---|---|
| 1 | Cross-user task/slot `get` | `PERMISSION_DENIED` | `existing().ownerId == request.auth.uid` |
| 2 | Blanket `list` without `ownerId` filter | `PERMISSION_DENIED` | `resource.data.ownerId == request.auth.uid` |
| 3 | Owner spoofing on create | `PERMISSION_DENIED` | `data.ownerId == request.auth.uid` |
| 4 | Owner hijack on update | `PERMISSION_DENIED` | `incoming().ownerId == existing().ownerId` |
| 5 | Shadow field injection | `PERMISSION_DENIED` | `keys().hasOnly(...)` + `affectedKeys().hasOnly(...)` |
| 6 | Malformed intermediate `subtasks[1..23]`, `topics[1..23]`, or `steps[1..10]` | `PERMISSION_DENIED` | Exhaustive index validators |
| 7 | Non-empty embedded `dailyPlans.slots` on create or mutated on update | `PERMISSION_DENIED` | `incoming().slots.size() == 0` / unchanged check |
| 8 | Unregistered/post-restart unknown dubbing job access | `404 DUBBING_JOB_NOT_FOUND` | Fail-closed `assertDubbingJobOwnership` |
| 9 | Foreign-user dubbing job or proposal access (including after restart) | `403 FORBIDDEN` | Persisted `ownerId` check |
| 10 | Replayed approved/rejected agent proposal after restart | `409 PROPOSAL_ALREADY_RESOLVED` | Persisted proposal status |
| 11 | Quota bypass attempt via server restart | Denied (`allowed: false`) | Persisted `quota-usage.json` |
| 12 | Cross-account cached translation read | Cache miss (`null`) | UID-scoped `translationCache` + memory wipe |
| 13 | Secret placeholder / empty value | Treated as unconfigured | `server/sarvam/env.ts` |
