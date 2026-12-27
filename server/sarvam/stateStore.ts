import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getDeploymentModeAssessment,
  ProductionStorageNotConfiguredError,
  type DeploymentMode,
} from './deploymentMode.ts';

/**
 * Server-side persistence layer for TaskSaathi backend-only state:
 *   - usageStore        (quota-usage.json)      — single-instance restart safe in DEMO MODE
 *   - proposalStore     (agent-proposals.json)  — single-instance restart safe in DEMO MODE
 *   - ownedDubbingJobs  (dubbing-jobs.json)     — single-instance restart safe in DEMO MODE
 *
 * Non-persisted (intentionally in-memory):
 *   - verificationStore (server/sarvam/health.ts) — live probe telemetry; resets to
 *     `configured_unverified` on restart so stale `verified` flags never mask issues.
 *   - express-rate-limit buckets — single-instance burst protection only.
 *
 * Important Cloud Run / Starter Tier invariant:
 *   - Local `.data/` files are NEVER treated as permanent or multi-instance storage.
 *   - In DEMO MODE, writes are atomic (0o600 temp file + rename) and gracefully report
 *     degraded `memory_only` status if disk is unwritable.
 *   - In PRODUCTION MODE without a durable shared backend connected, read/write/delete
 *     fail CLOSED by throwing ProductionStorageNotConfiguredError (HTTP 503).
 *   - NEVER stores secrets (SARVAM_API_KEY, bearer tokens) or raw media bytes.
 */

export interface StatePersistenceAdapter {
  readJson<T>(name: string): T | null;
  writeJson<T>(name: string, data: T): void;
  delete(name: string): void;
}

export type ActiveStorageBackend =
  | 'local_file_ephemeral'
  | 'memory_only_degraded'
  | 'missing_production_storage'
  | 'custom_adapter';

export interface PersistenceDiagnostics {
  mode: DeploymentMode;
  backend: ActiveStorageBackend;
  writable: boolean;
  durableAcrossRestarts: boolean;
  durableAcrossInstances: boolean;
  cloudRunDetected: boolean;
  lastErrorCode: string | null;
  requiresUpgradeForAdminSdk: boolean;
  missingRequirements: string[];
  stores: {
    usageStore: 'demo_local_ephemeral_or_shared_required';
    proposalStore: 'demo_local_ephemeral_or_shared_required';
    ownedDubbingJobs: 'demo_local_ephemeral_or_shared_required';
    verificationStore: 'in_memory_telemetry_by_design';
    rateLimitStore: 'in_memory_single_instance';
  };
  limitations: string[];
}

const SAFE_STORE_NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

let customStateDir: string | null = null;
let customAdapter: StatePersistenceAdapter | null = null;
let lastErrorCode: string | null = null;
let diskWritable = true;
let lastWriteErrorLogged = false;

function resolveStateDir(): string {
  if (customStateDir) return customStateDir;
  const envDir = process.env.TASKSAATHI_STATE_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  return path.resolve(process.cwd(), '.data');
}

function resolveStorePath(name: string): string {
  if (!SAFE_STORE_NAME_RE.test(name)) {
    throw new Error(`Invalid state store name: ${name}`);
  }
  const baseDir = resolveStateDir();
  const filePath = path.resolve(baseDir, `${name}.json`);
  if (!filePath.startsWith(baseDir + path.sep)) {
    throw new Error(`State store path escapes base directory: ${name}`);
  }
  return filePath;
}

function ensureDirExists(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function assertProductionStorageAvailable(): void {
  const assessment = getDeploymentModeAssessment();
  if (assessment.mode === 'production' && !assessment.productionReady && !customAdapter) {
    lastErrorCode = 'DURABLE_STORAGE_UNAVAILABLE';
    throw new ProductionStorageNotConfiguredError(
      `Refusing to use local ephemeral ".data/" storage in PRODUCTION MODE. Missing: ${assessment.missingRequirements.join('; ')}`,
      assessment.missingRequirements
    );
  }
}

export const fileStateStore: StatePersistenceAdapter = {
  readJson<T>(name: string): T | null {
    assertProductionStorageAvailable();
    if (customAdapter) {
      return customAdapter.readJson<T>(name);
    }
    const filePath = resolveStorePath(name);
    if (!fs.existsSync(filePath)) return null;
    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      if (!raw.trim()) return null;
      return JSON.parse(raw) as T;
    } catch (err) {
      lastErrorCode = (err as { code?: string })?.code ?? 'PARSE_ERROR';
      if (!lastWriteErrorLogged) {
        lastWriteErrorLogged = true;
        console.warn(`[stateStore] Could not parse persisted state file "${name}"; starting fresh.`);
      }
      return null;
    }
  },

  writeJson<T>(name: string, data: T): void {
    assertProductionStorageAvailable();
    if (customAdapter) {
      customAdapter.writeJson(name, data);
      return;
    }
    const dir = resolveStateDir();
    const targetPath = resolveStorePath(name);
    const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`;
    try {
      ensureDirExists(dir);
      const serialized = JSON.stringify(data);
      fs.writeFileSync(tmpPath, serialized, { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmpPath, targetPath);
      diskWritable = true;
      lastErrorCode = null;
    } catch (err) {
      diskWritable = false;
      const code = (err as { code?: string })?.code ?? 'UNKNOWN';
      lastErrorCode = code;
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      if (!lastWriteErrorLogged) {
        lastWriteErrorLogged = true;
        console.warn(
          `[stateStore] DEMO MODE fallback: failed to persist "${name}" (${code}). State is currently memory-only and will be lost on restart.`
        );
      }
    }
  },

  delete(name: string): void {
    assertProductionStorageAvailable();
    if (customAdapter) {
      customAdapter.delete(name);
      return;
    }
    const filePath = resolveStorePath(name);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (err) {
      lastErrorCode = (err as { code?: string })?.code ?? 'DELETE_ERROR';
    }
  },
};

/**
 * Safe, secret-free diagnostics for `/api/health` and server logs.
 * Never exposes absolute filesystem paths, credentials, or stack traces.
 */
export function getStateStoreDiagnostics(): PersistenceDiagnostics {
  const assessment = getDeploymentModeAssessment();
  let backend: ActiveStorageBackend;
  if (customAdapter) {
    backend = 'custom_adapter';
  } else if (assessment.mode === 'production' && !assessment.productionReady) {
    backend = 'missing_production_storage';
  } else if (!diskWritable) {
    backend = 'memory_only_degraded';
  } else {
    backend = 'local_file_ephemeral';
  }

  return {
    mode: assessment.mode,
    backend,
    writable: backend === 'local_file_ephemeral' || backend === 'custom_adapter',
    durableAcrossRestarts:
      backend === 'custom_adapter' || (backend === 'local_file_ephemeral' && !assessment.cloudRunDetected),
    durableAcrossInstances: assessment.durableAcrossInstances,
    cloudRunDetected: assessment.cloudRunDetected,
    lastErrorCode,
    requiresUpgradeForAdminSdk: assessment.requiresUpgradeForAdminSdk,
    missingRequirements: assessment.missingRequirements,
    stores: {
      usageStore: 'demo_local_ephemeral_or_shared_required',
      proposalStore: 'demo_local_ephemeral_or_shared_required',
      ownedDubbingJobs: 'demo_local_ephemeral_or_shared_required',
      verificationStore: 'in_memory_telemetry_by_design',
      rateLimitStore: 'in_memory_single_instance',
    },
    limitations: assessment.limitations,
  };
}

export function registerStatePersistenceAdapter(adapter: StatePersistenceAdapter | null): void {
  customAdapter = adapter;
  lastErrorCode = null;
}

export function configureStateStoreDirForTests(dir: string | null): void {
  customStateDir = dir ? path.resolve(dir) : null;
  lastWriteErrorLogged = false;
  lastErrorCode = null;
  diskWritable = true;
}

export function getActiveStateStoreDir(): string {
  return resolveStateDir();
}
