# Dependency Security Advisory Report — `GHSA-w5fc-gj3h-26rx`

## 1. Advisory Summary

| Field | Verified Value |
| --- | --- |
| Advisory ID | `GHSA-w5fc-gj3h-26rx` (npm source ID `1098325`) |
| Package | `speaker` |
| Affected Version Range | `<=0.5.5` (installed: `0.5.5`) |
| Severity | **HIGH** — CVSS 3.1 `7.5` (`CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`) |
| Weakness | `CWE-241` (Improper Handling of Unexpected Data Type), `CWE-400` (Uncontrolled Resource Consumption) |
| Issue | Potential Denial of Service (DoS) in the native Node.js `speaker` audio output addon |
| Upstream Fix Available | **No** (`fixAvailable: false`) |
| Full Dependency Chain | `tasksaathi` → `@sarvam/voice-agents-sdk@^0.0.42` (`0.0.42`) → optional `speaker@^0.5.5` (`0.5.5`) |

> **Important:** This advisory is **NOT suppressed** in `package.json`, `.nsprc`, or `overrides`. `npm audit` continues to report it honestly until an upstream vendor fix or verified alternative is released.

---

## 2. Actual Runtime Exposure in TaskSaathi

- **Backend (`server.ts`, `server/`):** Zero imports of `@sarvam/voice-agents-sdk` or `speaker`. The vulnerable native Node.js `speaker` addon is never loaded or executed by the Express server.
- **Frontend (`src/`):** Previously, `src/components/TalkModePanel.tsx` statically imported `@sarvam/voice-agents-sdk/browser`. Inspection of the installed `./dist/browser.js`, `./dist/interfaces/browser.js`, and `./dist/conversation.js` confirmed zero references to `speaker` or `node-record-lpcm16`.
- **Remaining Exposure:** Even though the browser subpath does not execute `speaker`, `speaker@0.5.5` is still present as an optional dependency inside `node_modules/speaker` on build/runtime hosts whenever `npm install` runs without omitting optional dependencies, and `@sarvam/voice-agents-sdk` itself continues to carry the propagated advisory.

---

## 3. Mitigations Implemented

1. **Lazy-Loaded SDK Isolation (`src/lib/voiceAgentSdk.ts`)**
   - Removed the static runtime import from `src/components/TalkModePanel.tsx`.
   - `@sarvam/voice-agents-sdk/browser` is now imported dynamically (`await import('@sarvam/voice-agents-sdk/browser')`) only when an authenticated user explicitly initiates a live Voice Agent call while the feature flag is enabled.
   - `vite build` isolates the SDK into a separate on-demand chunk instead of bundling it into the main application entry bundle.
2. **Feature Flag Kill-Switch (`VOICE_AGENTS_ENABLED`)**
   - Added server-side `VOICE_AGENTS_ENABLED` evaluation in `server/sarvam/services/voiceAgentsService.ts`.
   - When `VOICE_AGENTS_ENABLED=false`, live Voice Agents are always disabled (`503 VOICE_AGENTS_DISABLED`).
   - When unset in `TASKSAATHI_DEPLOYMENT_MODE=production`, live Voice Agents **default to disabled** until an upstream fix or verified replacement exists.
   - In `demo` mode, controlled browser-only testing remains possible once required server env vars are configured.
   - TaskSaathi's main app, all 7 Safe Task Actions, and all other 10 Sarvam integrations continue working normally when Voice Agents are disabled.
3. **Strict Configuration Allowlisting (`src/lib/voiceAgentSdk.ts`)**
   - Strict allowlists for all 11 supported BCP-47 language codes (`ALLOWED_VOICE_LANGUAGE_NAMES`), sample rate (`16000` Hz only), verified speakers (`ALLOWED_VOICE_SPEAKERS`), `orgId`/`workspaceId`/`appId` token formats, runtime proxy path (`/api/agents/voice/runtime/` only), and `agent_variables` keys (truncated to 64 chars).
   - Arbitrary user-supplied SDK configuration objects are never forwarded.
4. **Authentication, Timeouts, Limits & Single-Session Locking**
   - Session creation requires Firebase Authentication (`requireAuth`) and an explicit user click (never auto-started).
   - Connect timeout: `10` seconds (`VOICE_SESSION_CONNECT_TIMEOUT_SEC`).
   - Hard max session duration: `5` minutes (`300` seconds; client auto-terminates via timer and cleans up on unmount).
   - Logical transcript turn cap (`80`) and documented audio budget (`10 MB`, matching ~5 min of 16 kHz mono 16-bit PCM).
   - Client-side `isStartingRef` mutex prevents rapid double-clicks from spawning parallel sessions.
   - Server-side per-UID active session lease rejects parallel signed-WS-URL bursts with `429 VOICE_SESSION_ALREADY_ACTIVE` (automatically expires after `300s`, released explicitly via `POST /api/agents/voice/session/end`). Note: server-side leases are per-instance in single-instance `demo` mode; multi-instance coordination requires a shared backend.

---

## 4. Remaining Risk & Recommendation

- **Remaining Risk:**
  - `speaker@0.5.5` remains unresolved upstream (`fixAvailable: false`). Any environment that invokes the root `@sarvam/voice-agents-sdk` Node.js entry point or directly imports `speaker` would be exposed.
  - Because `speaker` is an optional dependency in `node_modules`, supply-chain/audit scanners will continue to flag `GHSA-w5fc-gj3h-26rx` until Sarvam removes or replaces `speaker@<=0.5.5` in `@sarvam/voice-agents-sdk`.
- **Safe to Enable?**
  - **Production:** **Keep disabled** (default behavior in `TASKSAATHI_DEPLOYMENT_MODE=production`) until Sarvam publishes a patched SDK version without vulnerable `speaker<=0.5.5`, or TaskSaathi migrates to a verified alternative (e.g., direct WebSocket protocol or official embed widget once audited).
  - **Controlled Browser Demo/Testing:** Acceptable **only** via the lazy-loaded `./browser` wrapper behind authentication and rate limits, because the browser subpath does not load or execute `speaker`.
  - **Do NOT** override `VOICE_AGENTS_ENABLED=true` in production without explicitly accepting the unresolved advisory risk.

## 5. Exit Criteria to Re-Enable in Production

1. `@sarvam/voice-agents-sdk` releases a version that removes `speaker` or updates to a patched release resolving `GHSA-w5fc-gj3h-26rx`.
2. `npm audit --omit=dev` reports **0** HIGH/CRITICAL findings for `@sarvam/voice-agents-sdk` and `speaker` without suppressions or overrides.
3. Re-verify `tests/voice-agents-security.test.ts`, `tests/agents.test.ts`, `tests/api-validation.test.ts`, and `npm run build` before enabling `VOICE_AGENTS_ENABLED=true` in production.
