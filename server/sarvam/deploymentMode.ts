/**
 * Explicit separation between TaskSaathi's two deployment modes:
 *
 * - DEMO MODE (`demo`, default):
 *     Suitable for controlled single-instance testing (e.g., Google AI Studio
 *     Starter Tier preview or local development). User-owned data persists in
 *     Cloud Firestore via the authenticated Firebase Client SDK under strict
 *     firestore.rules. Server-side runtime state (quotas, proposals, dubbing
 *     ownership) uses atomic local files in `.data/` when writable, which is
 *     explicitly ephemeral on Cloud Run and NOT shared across instances.
 *
 * - PRODUCTION MODE (`production`, explicit opt-in ONLY):
 *     Never silently enabled. Requires an explicit shared durable backend
 *     configuration (`TASKSAATHI_SHARED_STATE_BACKEND` + matching connection
 *     or IAM confirmation) so quotas, proposals, dubbing ownership, and rate
 *     limits remain consistent across restarts and Cloud Run instances.
 */

export type DeploymentMode = 'demo' | 'production';
export type SharedStateBackend = 'none' | 'firestore_admin' | 'memorystore_redis' | 'cloud_sql';

export class ProductionStorageNotConfiguredError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'DURABLE_STORAGE_UNAVAILABLE';
  public readonly missingRequirements: string[];

  constructor(message: string, missingRequirements: string[]) {
    super(message);
    this.name = 'ProductionStorageNotConfiguredError';
    this.missingRequirements = missingRequirements;
  }
}

export interface DeploymentModeAssessment {
  mode: DeploymentMode;
  requestedModeRaw: string;
  cloudRunDetected: boolean;
  sharedBackend: SharedStateBackend;
  productionReady: boolean;
  durableAcrossInstances: boolean;
  requiresUpgradeForAdminSdk: boolean;
  missingRequirements: string[];
  limitations: string[];
}

const VALID_SHARED_BACKENDS = new Set<SharedStateBackend>([
  'firestore_admin',
  'memorystore_redis',
  'cloud_sql',
]);

let cloudRunOverrideForTests: boolean | null = null;

function isCloudRunEnvironment(): boolean {
  if (cloudRunOverrideForTests !== null) return cloudRunOverrideForTests;
  return Boolean(process.env.K_SERVICE?.trim() || process.env.K_REVISION?.trim());
}

function parseSharedBackend(): SharedStateBackend {
  const raw = process.env.TASKSAATHI_SHARED_STATE_BACKEND?.trim().toLowerCase() ?? '';
  if (VALID_SHARED_BACKENDS.has(raw as SharedStateBackend)) {
    return raw as SharedStateBackend;
  }
  return 'none';
}

export function getDeploymentModeAssessment(): DeploymentModeAssessment {
  const requestedModeRaw = process.env.TASKSAATHI_DEPLOYMENT_MODE?.trim().toLowerCase() ?? '';
  const mode: DeploymentMode = requestedModeRaw === 'production' ? 'production' : 'demo';
  const cloudRunDetected = isCloudRunEnvironment();
  const sharedBackend = parseSharedBackend();
  const missingRequirements: string[] = [];

  if (sharedBackend === 'none') {
    missingRequirements.push(
      'TASKSAATHI_SHARED_STATE_BACKEND (firestore_admin | memorystore_redis | cloud_sql)'
    );
  } else if (sharedBackend === 'firestore_admin') {
    if (process.env.TASKSAATHI_FIRESTORE_ADMIN_IAM_CONFIRMED?.trim().toLowerCase() !== 'true') {
      missingRequirements.push(
        'TASKSAATHI_FIRESTORE_ADMIN_IAM_CONFIRMED=true (requires upgraded project with roles/datastore.user)'
      );
    }
  } else if (sharedBackend === 'memorystore_redis' || sharedBackend === 'cloud_sql') {
    if (!process.env.TASKSAATHI_SHARED_STATE_URL?.trim()) {
      missingRequirements.push('TASKSAATHI_SHARED_STATE_URL');
    }
  }

  // Current codebase ships the local file adapter only; external shared adapters
  // (Redis / Cloud SQL / IAM-backed Admin Firestore) must be wired before declaring
  // multi-instance durability active.
  const externalAdapterWired = false;
  const productionReady = missingRequirements.length === 0 && externalAdapterWired;
  if (missingRequirements.length === 0 && !externalAdapterWired) {
    missingRequirements.push(
      `External shared state adapter implementation for "${sharedBackend}" is not yet connected in this Starter Tier build`
    );
  }

  const limitations: string[] = [
    'Firebase Admin SDK server-side Firestore writes are unavailable on Google AI Studio Starter Tier (IAM blocked); user-owned writes use the authenticated Firebase Client SDK under firestore.rules.',
    'In-memory express-rate-limit protects a single instance only and does not coordinate limits across multiple Cloud Run instances.',
  ];

  if (mode === 'demo') {
    limitations.push(
      'DEMO MODE: Server-side quotas, agent proposals, and dubbing ownership use local `.data/` files when writable. They are NOT permanent storage and are NOT shared across multiple Cloud Run instances.'
    );
  }
  if (cloudRunDetected && mode === 'demo') {
    limitations.push(
      'Cloud Run detected while running in DEMO MODE: local `.data/` filesystem state is ephemeral across container restarts and horizontal scaling.'
    );
  }

  return {
    mode,
    requestedModeRaw: requestedModeRaw || 'demo (default)',
    cloudRunDetected,
    sharedBackend,
    productionReady,
    durableAcrossInstances: productionReady,
    requiresUpgradeForAdminSdk: sharedBackend !== 'firestore_admin' || !productionReady,
    missingRequirements,
    limitations,
  };
}

/**
 * Fails loudly when PRODUCTION MODE is explicitly requested without durable
 * shared storage configured and connected. Never silently falls back to `.data/`.
 */
export function validateDeploymentModeOrThrow(): DeploymentModeAssessment {
  const assessment = getDeploymentModeAssessment();
  if (assessment.mode === 'production' && !assessment.productionReady) {
    throw new ProductionStorageNotConfiguredError(
      `PRODUCTION MODE cannot start safely without durable shared storage. Missing: ${assessment.missingRequirements.join('; ')}`,
      assessment.missingRequirements
    );
  }
  return assessment;
}

export function setCloudRunOverrideForTests(value: boolean | null): void {
  cloudRunOverrideForTests = value;
}
