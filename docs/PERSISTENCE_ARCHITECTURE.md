# TaskSaathi Persistence & Cloud Run Architecture

This document explains how TaskSaathi persists data safely within the **Google AI Studio Starter Tier** environment, which operations require privileged server-side storage, and what is required before moving to multi-instance **PRODUCTION MODE** on Cloud Run.

---

## 1. User-Owned Firestore Data (Client SDK + `firestore.rules`)

All user-owned records persist directly from the browser through the **authenticated Firebase Client SDK** and are enforced by `firestore.rules`. On Starter Tier, Google-managed IAM prevents `firebase-admin` from reading or writing Firestore from Express, while `verifyIdToken()` works with zero IAM.

| Collection | Access Pattern | Key Security Controls |
|---|---|---|
| `users/{userId}` | Client SDK (`get`/`create`/`update`/`delete`) | `email_verified == true`, `uid == request.auth.uid`, `allow list: if false`, `https://` `photoURL` |
| `userPreferences/{userId}` | Client SDK | `ownerId == request.auth.uid`, `allow list: if false`, allowlisted languages & speakers |
| `tasks/{taskId}` | Client SDK | `ownerId == request.auth.uid`, all 25 `subtasks[0..24]` validated, atomic toggle allowlist |
| `dailyPlans/{planId}` | Client SDK | `ownerId == request.auth.uid`, saved **only after explicit user approval** (`accepted: true`), `slots: []` on create |
| `dailyPlans/{planId}/slots/{slotId}` | Client SDK (`writeBatch` with parent) | `ownerId == request.auth.uid`, `planId` immutable, `getAfter()` parent ownership check, all 12 `steps[0..11]` validated |
| `focusSessions/{sessionId}` | Client SDK | Strictly append-only (`allow update: if false`), owner deletable |
| `reminders/{reminderId}` | Client SDK | `ownerId == request.auth.uid`, scheduled status requires non-empty `reminderTime` |
| `documentSources/{docId}` | Client SDK | `ownerId == request.auth.uid`, all 25 `topics[0..24]` validated |
| `knowledgeChunks/{chunkId}` | Client SDK | Strictly append-only (`allow update: if false`), 768-dim vector bounds |
| `studyCapsules/{capsuleId}` | Client SDK | Script & metadata only (no raw binary media), `ownerId == request.auth.uid` |
| `dubbingJobs/{jobId}` | Client SDK | User-visible job metadata, `rightsAttested == true` enforced |

---

## 2. Server-Privileged Operations (Never Trust Client Values)

The Express backend verifies the caller via `firebase-admin` `verifyIdToken()` (`req.uid`) on every protected route and **never** accepts client-controlled values for:

- **Another user's UID** (`ownerId` mismatches are rejected with `403`).
- **Usage quotas** (tracked exclusively server-side per verified `req.uid`).
- **Agent authorization & single-use confirmation proposals** (tool executions never write directly to Firestore; approved proposals execute client-side under `firestore.rules`).
- **Dubbing job ownership** (`assertDubbingJobOwnership` fails closed: `404` when unregistered, `403` on foreign UID).
- **Administrative / provider operations** (`SARVAM_API_KEY` stays strictly server-side).

---

## 3. Server-Side Store Audit

| Store | File | Durability Required? | Current Behavior (Starter Tier) | Multi-Instance Production Requirement |
|---|---|---|---|---|
| `usageStore` | `server/sarvam/quota.ts` | **Yes** (abuse/cost control) | Persisted to `.data/quota-usage.json` (`0o600`) in `DEMO MODE`. Survives single-instance restarts on writable disk. | Shared atomic store (Memorystore Redis, Cloud SQL, or IAM-backed Firestore on upgraded project). |
| `proposalStore` | `server/sarvam/services/agentToolsService.ts` | **Yes** (replay prevention & approval integrity) | Persisted to `.data/agent-proposals.json` (`0o600`) in `DEMO MODE` (30-min TTL). | Shared atomic store with transactional compare-and-swap status transitions. |
| `ownedDubbingJobs` | `server/sarvam/services/dubbingService.ts` | **Yes** (IDOR protection) | Persisted to `.data/dubbing-jobs.json` (`0o600`) in `DEMO MODE`; single-use `uploadUrl` wiped from memory & disk after upload/start; **fails closed**. | Shared durable store (do not rely on local disk across Cloud Run containers). |
| `verificationStore` | `server/sarvam/health.ts` | **No** (probe telemetry) | **Intentionally in-memory only.** Resets to `configured_unverified` on every restart so stale `verified` flags never mask broken keys/credits. | Keep in-memory (or optional short-TTL cache). |
| `rateLimitStore` | `server.ts` (`express-rate-limit`) | **Yes** for global limits | In-memory single-instance burst limiter. | Redis-backed store (`rate-limit-redis` + Memorystore) or Cloud Armor at the load balancer. |

---

## 4. Deployment Modes (`DEMO MODE` vs `PRODUCTION MODE`)

Configured via `TASKSAATHI_DEPLOYMENT_MODE` (implemented in `server/sarvam/deploymentMode.ts` and `server/sarvam/stateStore.ts`):

### `DEMO MODE` (`TASKSAATHI_DEPLOYMENT_MODE=demo`, default)
- Intended for **controlled single-instance testing** (AI Studio Starter Tier preview / local development).
- Uses `.data/` atomic JSON files (`0o600`) when disk is writable; if disk is read-only, degrades visibly to `memory_only_degraded` with `lastErrorCode` exposed via `/api/health`.
- **Explicit limitation:** `.data/` is **not** permanent storage on Cloud Run and is **not** shared across instances.

### `PRODUCTION MODE` (`TASKSAATHI_DEPLOYMENT_MODE=production`)
- **Never enabled silently.**
- Fails startup fast (`ProductionStorageNotConfiguredError`, HTTP `503 DURABLE_STORAGE_UNAVAILABLE`) unless a durable shared backend is explicitly configured **and** connected.
- Refuses to read from or write to local `.data/` files in production mode.

---

## 5. Cloud Run Compatible Storage Options (When Leaving Starter Tier)

To enable multi-instance `PRODUCTION MODE`, pick **one** of these external durable stores (no service-account key files needed when using Cloud Run IAM / Workload Identity):

1. **Cloud Firestore (Admin SDK)** — Upgrade the GCP project off Starter Tier to attach billing and enable IAM, grant `roles/datastore.user` to the runtime service account, and implement the `StatePersistenceAdapter` with Firestore transactions.
2. **Cloud Memorystore (Redis)** — Best low-latency option for atomic daily quotas, single-use proposal locks, dubbing ownership registry, and global `express-rate-limit` counters.
3. **Cloud SQL (PostgreSQL)** — Strongest relational/transactional option for quotas, audit trails, proposals, and dubbing job ownership.
