# Security Policy — TaskSaathi

## Supported Architecture

TaskSaathi is a single-service React (Vite) + Express (`server.ts`) web application backed by Firebase Authentication, Cloud Firestore (client SDK protected by `firestore.rules`), and server-side Sarvam AI proxy routes (`/api/*`).

Security updates apply to the latest deployed revision of the main application branch.

## Key Security Controls

- **Backend-only secrets**: `SARVAM_API_KEY` and optional Voice/Managed Agent credentials live strictly in server-side environment secrets (read via `server/sarvam/env.ts`). They are never shipped to browser bundles, `VITE_*` variables, HTML, JSON health payloads, or logs.
- **Public client config**: `firebase-applet-config.json` contains standard public Firebase Web SDK configuration — not private credentials or service-account keys. Data access is enforced solely by Firebase Authentication (`email_verified == true`) and `firestore.rules`.
- **Owner-isolated Firestore rules**: Every collection uses default-deny, verified-email auth, strict `ownerId == request.auth.uid` checks, immutable ownership/timestamp fields, `hasAll`/`hasOnly` field allowlists, exhaustive array element checks (`subtasks` `0..24`, `topics` `0..24`, `steps` `0..11`, `targetLanguages` `0..11`, `exportOptions` `0..4`), and an owner-isolated `/dailyPlans/{planId}/slots/{slotId}` subcollection.
- **Fail-closed server state**: Daily quotas, agent approval proposals, and dubbing job ownership are persisted atomically via `server/sarvam/stateStore.ts` (`0o600` file permissions, gitignored `.data/` directory). Dubbing job access fails closed (`404` when unregistered, `403` when owned by another UID), and single-use signed upload URLs are cleared immediately after upload or job start.
- **Client-side isolation**: User-scoped in-memory state and `translationCache` clear immediately on sign-out or account switch. Offline drafts and mission metadata are strictly validated and keyed by Firebase UID.

## Known Limitations

- **Single-instance persistence & rate limiting**: File-backed state in `.data/` survives process restarts on a single instance, and `express-rate-limit` runs in memory. Multi-instance Cloud Run scaling requires configuring a shared store (such as Redis/Memorystore) or upgrading the GCP project beyond Starter Tier to enable IAM-backed `firebase-admin` Firestore transactions.
- **Third-party advisory**: `npm audit --omit=dev` reports a high-severity DoS advisory in `speaker` (transitive dependency of `@sarvam/voice-agents-sdk`, no upstream patch available).
- **Rules emulator in restricted containers**: Automated `npx eslint firestore.rules` static checks run in the build environment; live Firestore Emulator tests require Java 17+ and `@firebase/rules-unit-testing`.

## Reporting a Vulnerability

If you discover a security vulnerability in TaskSaathi:

1. **Do not** open a public issue containing exploit details, user data, or credentials.
2. Report it privately to the repository maintainer via GitHub Private Vulnerability Reporting (or direct private contact for the deployment owner).
3. Include affected endpoint or collection, reproduction steps, and expected impact.
4. Maintainers will acknowledge reports within **3 business days**, triage severity, and coordinate a fix before public disclosure.
