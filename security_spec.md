# TaskSaathi Firestore Security Specification

This document reconciles the exact rules implemented in `firestore.rules` with the schema in `firebase-blueprint.json`.

## 1. Access Control & Data Invariants
1. **Default deny**: A top-level `match /{document=**}` rule denies all reads and writes unless explicitly matched below.
2. **Verified identity gate**: Every collection requires `request.auth != null && request.auth.token.email_verified == true` (`isVerifiedUser()`).
3. **Owner isolation**:
   - `users/{userId}` and `userPreferences/{userId}` restrict `get`, `create`, `update`, and `delete` strictly to `request.auth.uid == userId`, with `allow list: if false;`.
   - `tasks`, `dailyPlans`, `focusSessions`, and `reminders` restrict `get`, `create`, `update`, and `delete` to records where `ownerId == request.auth.uid`.
   - Every `allow list` rule enforces `resource.data.ownerId == request.auth.uid`, rejecting blanket collection reads without an owner filter.
4. **Immutability**: `uid` (on `users`), `ownerId` (on owned collections), and `createdAt` cannot be modified after creation. `focusSessions` is strictly append-only (`allow update: if false;`), though owners may delete their own history.
5. **Server timestamps**: `createdAt == request.time` on create and `updatedAt == request.time` on create/update across all mutable collections.
6. **Path ID hardening**: All single-document operations (`get`, `create`, `update`, `delete`) verify `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, length `1..128`).
7. **No unexpected / shadow fields**:
   - Creates enforce both `data.keys().hasAll([...])` and `data.keys().hasOnly([...])`.
   - Updates call `isValid[Entity](incoming())` AND restrict `incoming().diff(existing()).affectedKeys().hasOnly([...])`.
8. **Format and size bounds**:
   - `users.email`: length `3..254`, matches `^[^@\s]+@[^@\s]+\.[^@\s]+$`.
   - `users.photoURL`: length `<= 1024`, empty or `https://...` (blocks `javascript:` / `data:` URLs).
   - `dueDate` / `completedDateKey`: `""` or `YYYY-MM-DD`; `dueTime`: `""` or `HH:MM` (24-hour).
   - `workdayStart` / `workdayEnd` / `availableStart` / `availableEnd`: strict 24-hour `HH:MM`, and `availableEnd > availableStart`.
   - `reminderTime`: `""` or `YYYY-MM-DDTHH:MM[:SS[.mmm]][Z]`, length `<= 32`; `reminderStatus == 'scheduled'` requires non-empty `reminderTime`.
   - `reminders.scheduledFor`: non-empty timestamp matching the same format, length `<= 32`.
   - `title <= 160`, `description <= 1000`, `notes <= 2000`, `summary <= 1200`, `displayName <= 120`.
   - Numeric bounds enforced on focus durations (`1..180`), breaks (`0..90` / `0..60`), task estimates (`0..1440`), and slot estimates (`1..600`).
9. **Atomic task toggle allowlist**: The `tasks` update rule explicitly permits updating `['status', 'completedDateKey', 'reminderStatus', 'updatedAt']` so completing/restoring a task can dismiss or restore its reminder status in the same `writeBatch` as its `reminders` document.

## 2. Array Validation Coverage & Known Firestore Rules Limitation
- **Task `subtasks` (Exhaustive — all 25 indices validated)**: `isValidSubtaskList` validates `list.size() <= 25` and explicitly calls `isValidSubtaskItem(list[i])` for **every index `0..24`**. Each subtask must have exact keys `['id', 'title', 'completed']`, safe `id` (`^[a-zA-Z0-9_\-]+$`, `1..64`), `title` (`1..200`), and boolean `completed`.
- **Daily Plan `slots` and nested `steps` (Boundary validation + Recommended Schema Change)**:
  - Firestore Security Rules has no `for`/`all`/`map` loop syntax and enforces a strict per-request expression budget. Exhaustively checking every combination of `30 slots x 12 nested steps` (360 strings plus slot metadata) inside rules exceeds that runtime budget.
  - **What `firestore.rules` enforces right now**:
    - `slots is list && slots.size() <= 30`.
    - Validates `slots[0]`, `slots[1]` (when `size > 1`), and `slots[slots.size() - 1]` (when `size > 2`) with exact keys, safe ID regex, `title` length `1..160`, `type in ['task', 'break']`, `priority in ['high', 'medium', 'low']`, `estimatedMinutes` `1..600`, strict 24-hour `HH:MM` regex, `scheduledEnd > scheduledStart`, `steps.size() <= 12`, and non-empty string bounds on `steps[0]` and `steps[steps.size() - 1]`.
  - **Defense in depth**: Both `/api/ai/plan` (Zod schema + `normalizeScheduleSlots`) and the client (`sanitizeSlots` + `validateSchedule`) validate **every slot and every nested step** before persistence.
  - **Recommended schema migration for exhaustive rules-level validation**:
    - Replace the embedded `slots` array with a subcollection: `/dailyPlans/{planId}/slots/{slotId}` storing `{ ownerId, planId, title, type, priority, estimatedMinutes, scheduledStart, scheduledEnd, steps, createdAt, updatedAt }`.
    - On each slot document, `firestore.rules` can then verify `steps.size() <= 12` and validate **every single index `0..11`** directly inside the rule with zero expression-budget pressure, while checking parent ownership via `get(/databases/$(database)/documents/dailyPlans/$(planId)).data.ownerId == request.auth.uid`.
    - (Note: Switching plan writes to `firebase-admin` server-side Firestore is only possible on projects where IAM allows server-side Firestore access; Google-hosted Starter Tier projects rely on client SDK + `firestore.rules`.)

## 3. Security Test Matrix ("Dirty Dozen" + Array & Format Cases)
| # | Scenario | Expected Result | Rule Guard |
|---|---|---|---|
| 1 | Cross-user task `get` (`/tasks/userA_task` by User B) | `PERMISSION_DENIED` | `existing().ownerId == request.auth.uid` |
| 2 | Blanket task `list` without `where('ownerId', '==', uid)` | `PERMISSION_DENIED` | `resource.data.ownerId == request.auth.uid` |
| 3 | Owner spoofing on create (`ownerId: "userB"`) | `PERMISSION_DENIED` | `data.ownerId == request.auth.uid` |
| 4 | Owner hijack on update | `PERMISSION_DENIED` | `incoming().ownerId == existing().ownerId` |
| 5 | Shadow field injection (`isAdmin: true`) | `PERMISSION_DENIED` | `keys().hasOnly(...)` + `affectedKeys().hasOnly(...)` |
| 6 | Oversized title (5,000 chars) | `PERMISSION_DENIED` | `data.title.size() <= 160` |
| 7 | Oversized/invalid document ID | `PERMISSION_DENIED` | `isValidId(id)` |
| 8 | Unbounded subtasks (`> 25`) or malformed element at index `> 0` (e.g., `subtasks[5].extra = true`) | `PERMISSION_DENIED` | `isValidSubtaskList` checks indices `0..24` |
| 9 | Client timestamp spoof (`Date.now()` instead of `serverTimestamp()`) | `PERMISSION_DENIED` | `createdAt == request.time` / `updatedAt == request.time` |
| 10 | Cross-user PII read on `/users/{userA}` | `PERMISSION_DENIED` | `isOwner(userId)` + `allow list: if false` |
| 11 | Unverified email write (`email_verified: false`) | `PERMISSION_DENIED` | `isVerifiedUser()` |
| 12 | Update/tamper immutable `focusSessions` doc | `PERMISSION_DENIED` | `allow update: if false` |
| 13 | Malicious `photoURL` (`javascript:alert(1)`) | `PERMISSION_DENIED` | `photoURL == '' \|\| photoURL.matches('^https://.*')` |
| 14 | `reminderStatus: 'scheduled'` with empty `reminderTime` | `PERMISSION_DENIED` | `reminderStatus != 'scheduled' \|\| reminderTime.size() > 0` |
| 15 | Daily plan with `availableEnd <= availableStart` or slot `scheduledEnd <= scheduledStart` | `PERMISSION_DENIED` | Lexicographical `HH:MM` comparison |
