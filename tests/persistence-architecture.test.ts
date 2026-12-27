import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getDeploymentModeAssessment,
  ProductionStorageNotConfiguredError,
  setCloudRunOverrideForTests,
  validateDeploymentModeOrThrow,
} from '../server/sarvam/deploymentMode.ts';
import {
  recordVerificationSuccess,
  resetHealthStoreForTests,
  getIntegrationHealthReport,
} from '../server/sarvam/health.ts';
import {
  checkAndConsumeQuota,
  reloadQuotaStoreFromDisk,
  resetQuotaAndCacheForTests,
} from '../server/sarvam/quota.ts';
import {
  executeSafeAgentTool,
  listUserProposals,
  reloadProposalStoreFromDisk,
  resetProposalStoreForTests,
  resolveUserProposal,
} from '../server/sarvam/services/agentToolsService.ts';
import {
  assertDubbingJobOwnership,
  clearDubbingRegistryForTests,
  registerOwnedDubbingJob,
  reloadDubbingRegistryFromDisk,
} from '../server/sarvam/services/dubbingService.ts';
import {
  configureStateStoreDirForTests,
  fileStateStore,
  getStateStoreDiagnostics,
} from '../server/sarvam/stateStore.ts';

function withEnv(overrides: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of prev.entries()) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      setCloudRunOverrideForTests(null);
    });
}

function withTempDemoDir(fn: (dir: string) => void | Promise<void>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksaathi-persist-'));
  configureStateStoreDirForTests(dir);
  resetQuotaAndCacheForTests();
  resetProposalStoreForTests();
  clearDubbingRegistryForTests();
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      resetQuotaAndCacheForTests();
      resetProposalStoreForTests();
      clearDubbingRegistryForTests();
      configureStateStoreDirForTests(null);
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

test('deployment mode defaults to DEMO MODE and honestly flags ephemeral local storage', async () => {
  await withEnv(
    {
      TASKSAATHI_DEPLOYMENT_MODE: undefined,
      TASKSAATHI_SHARED_STATE_BACKEND: undefined,
      TASKSAATHI_SHARED_STATE_URL: undefined,
    },
    () => {
      const assessment = validateDeploymentModeOrThrow();
      assert.equal(assessment.mode, 'demo');
      assert.equal(assessment.durableAcrossInstances, false);
      assert.equal(assessment.productionReady, false);
      assert.ok(assessment.limitations.some((l) => l.includes('DEMO MODE')));
      assert.ok(assessment.limitations.some((l) => l.includes('Starter Tier')));
    }
  );
});

test('PRODUCTION MODE never silently falls back to .data/ and throws missing-storage error', async () => {
  await withEnv(
    {
      TASKSAATHI_DEPLOYMENT_MODE: 'production',
      TASKSAATHI_SHARED_STATE_BACKEND: undefined,
      TASKSAATHI_SHARED_STATE_URL: undefined,
      TASKSAATHI_FIRESTORE_ADMIN_IAM_CONFIRMED: undefined,
    },
    () => {
      assert.throws(
        () => validateDeploymentModeOrThrow(),
        (err: unknown) =>
          err instanceof ProductionStorageNotConfiguredError &&
          err.statusCode === 503 &&
          err.code === 'DURABLE_STORAGE_UNAVAILABLE'
      );

      assert.throws(
        () => fileStateStore.writeJson('quota-usage', { day: '2026-12-27', counts: {} }),
        (err: unknown) => err instanceof ProductionStorageNotConfiguredError
      );

      assert.throws(
        () => fileStateStore.readJson('dubbing-jobs'),
        (err: unknown) => err instanceof ProductionStorageNotConfiguredError
      );

      const diag = getStateStoreDiagnostics();
      assert.equal(diag.mode, 'production');
      assert.equal(diag.backend, 'missing_production_storage');
      assert.equal(diag.durableAcrossInstances, false);
      assert.ok(diag.missingRequirements.length > 0);
    }
  );

  // Even when a backend name is set without URL or IAM confirmation, production fails closed
  await withEnv(
    {
      TASKSAATHI_DEPLOYMENT_MODE: 'production',
      TASKSAATHI_SHARED_STATE_BACKEND: 'memorystore_redis',
      TASKSAATHI_SHARED_STATE_URL: undefined,
    },
    () => {
      assert.throws(
        () => validateDeploymentModeOrThrow(),
        (err: unknown) =>
          err instanceof ProductionStorageNotConfiguredError &&
          err.missingRequirements.some((r) => r.includes('TASKSAATHI_SHARED_STATE_URL'))
      );
    }
  );
});

test('Cloud Run detection marks local .data/ state as NOT durable across restarts or instances', async () => {
  await withEnv({ TASKSAATHI_DEPLOYMENT_MODE: 'demo' }, () => {
    setCloudRunOverrideForTests(true);
    const assessment = getDeploymentModeAssessment();
    assert.equal(assessment.cloudRunDetected, true);
    assert.ok(assessment.limitations.some((l) => l.includes('Cloud Run detected')));

    const diag = getStateStoreDiagnostics();
    assert.equal(diag.durableAcrossRestarts, false);
    assert.equal(diag.durableAcrossInstances, false);
  });
});

test('unwritable state directory degrades cleanly in DEMO MODE without leaking filesystem paths', async () => {
  const blockerFile = path.join(os.tmpdir(), `tasksaathi-blocker-${Date.now()}`);
  fs.writeFileSync(blockerFile, 'not a directory');
  try {
    configureStateStoreDirForTests(path.join(blockerFile, 'subdir'));
    fileStateStore.writeJson('quota-usage', { day: '2026-12-27', counts: { test: 1 } });
    const diag = getStateStoreDiagnostics();
    assert.equal(diag.backend, 'memory_only_degraded');
    assert.equal(diag.writable, false);
    assert.ok(diag.lastErrorCode !== null);
    // Ensure diagnostics JSON never exposes absolute temp paths
    assert.ok(!JSON.stringify(diag).includes(blockerFile));
  } finally {
    configureStateStoreDirForTests(null);
    fs.rmSync(blockerFile, { force: true });
  }
});

test('restart recovery, user isolation, job persistence, proposal replay guard, and quota enforcement work together in DEMO MODE', async () => {
  await withTempDemoDir(async () => {
    const prevQuota = process.env.SARVAM_QUOTA_AGENT_PER_DAY;
    process.env.SARVAM_QUOTA_AGENT_PER_DAY = '1';
    try {
      // 1. Quota consumption + restart recovery
      assert.equal(checkAndConsumeQuota('uid_alice_arch', 'agent', 1).allowed, true);
      reloadQuotaStoreFromDisk();
      assert.equal(checkAndConsumeQuota('uid_alice_arch', 'agent', 1).allowed, false);
      // Separate user has independent quota
      assert.equal(checkAndConsumeQuota('uid_bob_arch', 'agent', 1).allowed, true);

      // 2. Dubbing job ownership persistence + isolation + fail-closed unknown check
      registerOwnedDubbingJob({
        jobId: 'dub_arch_1',
        ownerId: 'uid_alice_arch',
        uploadUrl: null,
        status: 'uploaded',
        rightsAttested: true,
        mediaType: 'video',
        createdAtMs: Date.now(),
      });
      reloadDubbingRegistryFromDisk();
      assert.equal(assertDubbingJobOwnership('dub_arch_1', 'uid_alice_arch')?.ownerId, 'uid_alice_arch');
      assert.throws(
        () => assertDubbingJobOwnership('dub_arch_1', 'uid_bob_arch'),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 403
      );
      assert.throws(
        () => assertDubbingJobOwnership('dub_missing_arch', 'uid_alice_arch'),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 404
      );

      // 3. Proposal persistence + cross-user denial + replay prevention across restart
      const created = await executeSafeAgentTool({
        authenticatedUid: 'uid_alice_arch',
        toolName: 'createTaskDraft',
        rawArgs: {
          title: 'Finish System Design Notes',
          priority: 'high',
          estimatedMinutes: 45,
        },
        rawContext: { todayDateKey: '2026-12-27' },
      });
      assert.ok(created.proposal?.id);
      reloadProposalStoreFromDisk();
      assert.equal(listUserProposals('uid_bob_arch').length, 0);
      assert.throws(
        () =>
          resolveUserProposal({
            authenticatedUid: 'uid_bob_arch',
            proposalId: created.proposal!.id,
            decision: 'approve',
          }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 403
      );
      assert.equal(
        resolveUserProposal({
          authenticatedUid: 'uid_alice_arch',
          proposalId: created.proposal!.id,
          decision: 'approve',
        }).status,
        'approved'
      );
      reloadProposalStoreFromDisk();
      assert.throws(
        () =>
          resolveUserProposal({
            authenticatedUid: 'uid_alice_arch',
            proposalId: created.proposal!.id,
            decision: 'reject',
          }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 409
      );
    } finally {
      if (prevQuota === undefined) delete process.env.SARVAM_QUOTA_AGENT_PER_DAY;
      else process.env.SARVAM_QUOTA_AGENT_PER_DAY = prevQuota;
    }
  });
});

test('verificationStore stays intentionally in-memory and resets cleanly on restart', async () => {
  await withEnv({ SARVAM_API_KEY: 'live-test-key-placeholder-check-999' }, () => {
    resetHealthStoreForTests();
    recordVerificationSuccess('chat_105b');
    const beforeReset = getIntegrationHealthReport().products.find((p) => p.id === 'chat_105b');
    assert.equal(beforeReset?.configState, 'verified');

    // Simulated restart wipes in-memory verification telemetry
    resetHealthStoreForTests();
    const afterReset = getIntegrationHealthReport().products.find((p) => p.id === 'chat_105b');
    assert.equal(afterReset?.configState, 'configured_unverified');
    assert.equal(afterReset?.lastVerifiedAt, null);
  });
});
