import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getMissingEnvVars,
  getSarvamApiKey,
  isPlaceholderSecret,
  isSarvamApiKeyConfigured,
} from '../server/sarvam/env.ts';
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
} from '../server/sarvam/stateStore.ts';
import {
  clearTranslationCache,
  getCachedTranslation,
  setCachedTranslation,
  setTranslationCacheScope,
} from '../src/lib/translationCache.ts';
import {
  loadCaptureInbox,
  loadMissionMetaMap,
  saveCaptureInbox,
  saveMissionMetaMap,
} from '../src/lib/missions.ts';

function withTempStateDir(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tasksaathi-sec-'));
  configureStateStoreDirForTests(tmpDir);
  resetQuotaAndCacheForTests();
  resetProposalStoreForTests();
  clearDubbingRegistryForTests();
  return Promise.resolve()
    .then(() => fn(tmpDir))
    .finally(() => {
      resetQuotaAndCacheForTests();
      resetProposalStoreForTests();
      clearDubbingRegistryForTests();
      configureStateStoreDirForTests(null);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

function installMockLocalStorage(): { store: Map<string, string>; restore: () => void } {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  return {
    store,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    },
  };
}

// ---------- Audit 1: Exhaustive Firestore Array Rules Checks ----------

test('firestore.rules exhaustively guards every index of step (0..11), topic (0..24), and subtask (0..24) lists and enforces slots subcollection', () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');

  // Every step index 0..11 must be guarded explicitly
  for (let i = 0; i < 12; i += 1) {
    assert.ok(
      rules.includes(`(steps.size() <= ${i} || isValidStepItem(steps[${i}]))`),
      `Missing step validation guard for intermediate index ${i}`
    );
  }

  // Every topic index 0..24 must be guarded explicitly
  for (let i = 0; i < 25; i += 1) {
    assert.ok(
      rules.includes(`(topics.size() <= ${i} || isValidTopicItem(topics[${i}]))`),
      `Missing topic validation guard for intermediate index ${i}`
    );
  }

  // Every subtask index 0..24 must be guarded explicitly
  for (let i = 0; i < 25; i += 1) {
    assert.ok(
      rules.includes(`(list.size() <= ${i} || isValidSubtaskItem(list[${i}]))`),
      `Missing subtask validation guard for intermediate index ${i}`
    );
  }

  // Daily plan embedded slots locked empty on create and immutable/empty on update
  assert.ok(
    rules.includes('incoming().slots.size() == 0'),
    'dailyPlans create must lock embedded slots array to empty so all slots use subcollection validation'
  );
  assert.ok(
    rules.includes('(incoming().slots.size() == 0 || incoming().slots == existing().slots)'),
    'dailyPlans update must block mutating embedded slots to unvalidated entries'
  );

  // Subcollection /dailyPlans/{planId}/slots/{slotId} enforces exhaustive validation + owner isolation
  assert.ok(rules.includes('match /slots/{slotId}'), 'Missing /dailyPlans/{planId}/slots/{slotId} rule');
  assert.ok(rules.includes('isValidSlotDoc(incoming(), planId)'), 'Slots create/update must validate full slot doc');
  assert.ok(
    rules.includes('getAfter(/databases/$(database)/documents/dailyPlans/$(planId)).data.ownerId == request.auth.uid'),
    'Slots create must verify parent plan ownership atomically via getAfter()'
  );
  assert.ok(rules.includes('incoming().planId == existing().planId'), 'Slots update must make planId immutable');

  // Blueprint synced with rules (includes new speakers & PlanSlot entity)
  const blueprint = fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf-8');
  assert.ok(blueprint.includes('ishita_enhi_companion'));
  assert.ok(blueprint.includes('shreya_hi_news'));
  assert.ok(blueprint.includes('"/dailyPlans/{planId}/slots/{slotId}"'));
});

// ---------- Audit 2: Persistent State & Fail-Closed Ownership ----------

test('dubbing job ownership survives simulated server restart and fails closed for unknown and foreign users', async () => {
  await withTempStateDir((dir) => {
    registerOwnedDubbingJob({
      jobId: 'dub_restart_test_1',
      ownerId: 'uid_owner_a',
      uploadUrl: null,
      status: 'uploaded',
      rightsAttested: true,
      mediaType: 'video',
      createdAtMs: Date.now(),
    });

    // Confirm file persisted safely inside temp state dir
    const stateFile = path.join(dir, 'dubbing-jobs.json');
    assert.ok(fs.existsSync(stateFile), 'dubbing-jobs.json should exist on disk');

    // Simulate server restart by reloading from disk
    reloadDubbingRegistryFromDisk();

    // Owner still passes after restart
    const entry = assertDubbingJobOwnership('dub_restart_test_1', 'uid_owner_a');
    assert.equal(entry?.jobId, 'dub_restart_test_1');

    // Foreign user is rejected with 403 after restart
    assert.throws(
      () => assertDubbingJobOwnership('dub_restart_test_1', 'uid_attacker_b'),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Unknown / unregistered jobId MUST FAIL CLOSED (404) by default (no options passed)
    assert.throws(
      () => assertDubbingJobOwnership('dub_unknown_job', 'uid_owner_a'),
      (err: unknown) =>
        (err as { statusCode?: number; code?: string }).statusCode === 404 &&
        (err as { code?: string }).code === 'DUBBING_JOB_NOT_FOUND'
    );
  });
});

test('agent proposal ownership and replay prevention survive simulated server restart', async () => {
  await withTempStateDir(async () => {
    const res = await executeSafeAgentTool({
      authenticatedUid: 'uid_alice_persist',
      toolName: 'createTaskDraft',
      rawArgs: {
        title: 'Revise Compiler Design',
        description: 'Focus on LR parsing tables',
        priority: 'high',
        estimatedMinutes: 45,
      },
      rawContext: { todayDateKey: '2026-12-27' },
    });

    assert.ok(res.proposal?.id);
    const proposalId = res.proposal.id;

    // Simulate server restart
    reloadProposalStoreFromDisk();

    // Bob still cannot list or resolve Alice's proposal after restart
    assert.equal(listUserProposals('uid_bob_persist').length, 0);
    assert.throws(
      () =>
        resolveUserProposal({
          authenticatedUid: 'uid_bob_persist',
          proposalId,
          decision: 'approve',
        }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 403
    );

    // Alice approves once
    const approved = resolveUserProposal({
      authenticatedUid: 'uid_alice_persist',
      proposalId,
      decision: 'approve',
    });
    assert.equal(approved.status, 'approved');

    // Simulate SECOND server restart — replay MUST remain blocked with 409!
    reloadProposalStoreFromDisk();
    assert.throws(
      () =>
        resolveUserProposal({
          authenticatedUid: 'uid_alice_persist',
          proposalId,
          decision: 'reject',
        }),
      (err: unknown) => (err as { statusCode?: number }).statusCode === 409
    );
  });
});

test('daily quota enforcement persists across simulated server restart', async () => {
  await withTempStateDir(() => {
    const prev = process.env.SARVAM_QUOTA_DOC_PER_DAY;
    process.env.SARVAM_QUOTA_DOC_PER_DAY = '2';
    try {
      assert.equal(checkAndConsumeQuota('uid_quota_user', 'doc', 1).allowed, true);
      assert.equal(checkAndConsumeQuota('uid_quota_user', 'doc', 1).allowed, true);

      // Simulate server restart
      reloadQuotaStoreFromDisk();

      const blocked = checkAndConsumeQuota('uid_quota_user', 'doc', 1);
      assert.equal(blocked.allowed, false);
      assert.equal(blocked.snapshot.usedToday, 2);
      assert.equal(blocked.snapshot.remaining, 0);
    } finally {
      if (prev === undefined) delete process.env.SARVAM_QUOTA_DOC_PER_DAY;
      else process.env.SARVAM_QUOTA_DOC_PER_DAY = prev;
    }
  });
});

test('stateStore blocks path traversal and invalid store names', () => {
  assert.throws(() => fileStateStore.readJson('../etc/passwd'));
  assert.throws(() => fileStateStore.writeJson('sub/escape', { ok: true }));
  assert.throws(() => fileStateStore.delete('..hidden'));
});

// ---------- Audit 3: Local Data Cross-Account Isolation ----------

test('translationCache isolates cached content per UID, clears on switch/sign-out, and purges legacy v1 key', () => {
  const mock = installMockLocalStorage();
  try {
    mock.store.set('tasksaathi:translation-cache:v1', JSON.stringify({ old: { translatedText: 'leaked' } }));

    const key = {
      model: 'mayura:v1',
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
      input: 'Submit DBMS lab by Friday',
    };

    // Unauthenticated requests are never persisted or read
    setTranslationCacheScope(null);
    assert.equal(mock.store.has('tasksaathi:translation-cache:v1'), false, 'Legacy unscoped cache must be purged');
    setCachedTranslation(key, {
      translatedText: 'should-not-store',
      model: 'mayura:v1',
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
    });
    assert.equal(getCachedTranslation(key), null);

    // User A caches a translation
    setTranslationCacheScope('uid_user_a');
    setCachedTranslation(key, {
      translatedText: 'डीबीएमएस लैब शुक्रवार तक जमा करें',
      model: 'mayura:v1',
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
    });
    assert.ok(getCachedTranslation(key)?.translatedText.includes('डीबीएमएस'));

    // Switching to User B must NOT see User A's cached translation
    setTranslationCacheScope('uid_user_b');
    assert.equal(getCachedTranslation(key), null);

    // Clear removes active memory cache cleanly
    clearTranslationCache({ removePersisted: true });
    assert.equal(getCachedTranslation(key), null);

    // Switching back to User A restores only User A's own entry
    setTranslationCacheScope('uid_user_a');
    assert.ok(getCachedTranslation(key)?.translatedText.includes('डीबीएमएस'));
  } finally {
    setTranslationCacheScope(null);
    mock.restore();
  }
});

test('missions local storage helpers reject unsafe scopeIds and isolate accounts', () => {
  const mock = installMockLocalStorage();
  try {
    saveMissionMetaMap('../evil', {
      t1: {
        stage: 'completed',
        aiReason: '',
        sourceLabel: 'Notes',
        sourceType: 'notes',
        updatedAt: '2026-12-27T00:00:00Z',
      },
    });
    assert.deepEqual(loadMissionMetaMap('../evil'), {});

    saveCaptureInbox('uid_alpha', [
      {
        id: 'cap_1',
        title: 'Alpha Notes',
        sourceType: 'notes',
        sourceLabel: 'Notes',
        rawText: 'private alpha text',
        summary: '',
        status: 'unprocessed',
        candidates: [],
        createdAt: '2026-12-27T00:00:00Z',
      },
    ]);
    assert.equal(loadCaptureInbox('uid_alpha').length, 1);
    assert.equal(loadCaptureInbox('uid_beta').length, 0);
  } finally {
    mock.restore();
  }
});

// ---------- Audit 4: Secret Absence, Placeholders & Ignore Hygiene ----------

test('env secret validation rejects missing and placeholder secret values without exposing values', () => {
  const prev = process.env.SARVAM_API_KEY;
  try {
    delete process.env.SARVAM_API_KEY;
    assert.equal(getSarvamApiKey(), '');
    assert.equal(isSarvamApiKeyConfigured(), false);
    assert.ok(getMissingEnvVars(['SARVAM_API_KEY']).includes('SARVAM_API_KEY'));

    for (const bad of ['', '   ', 'your_sarvam_api_key', 'YOUR-KEY-HERE', 'REPLACE_ME', 'sk_example_123', '<api-key>']) {
      process.env.SARVAM_API_KEY = bad;
      assert.equal(isPlaceholderSecret(bad), true, `Expected placeholder detection for "${bad}"`);
      assert.equal(getSarvamApiKey(), '', `Placeholder "${bad}" must not be accepted as a configured key`);
      assert.equal(isSarvamApiKeyConfigured(), false);
    }
  } finally {
    if (prev === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = prev;
  }
});

test('.gitignore excludes .data/ runtime state directory alongside env and private key files', () => {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf-8');
  assert.ok(gitignore.split(/\r?\n/).some((line) => line.trim() === '.data/'));
});

test('frontend src and index.html contain zero secret values, private keys, or VITE_ secret vars', () => {
  const html = fs.readFileSync(path.resolve('index.html'), 'utf-8');
  assert.ok(!/AIza[a-zA-Z0-9_-]{30,}/.test(html), 'index.html must not embed API keys');
  assert.ok(!/SARVAM_API_KEY/.test(html), 'index.html must not reference SARVAM_API_KEY');

  const srcFiles = fs.readdirSync(path.resolve('src'), { recursive: true }) as string[];
  for (const rel of srcFiles) {
    const full = path.resolve('src', rel);
    if (!fs.statSync(full).isFile() || !/\.(ts|tsx|js|jsx|css)$/.test(rel)) continue;
    const content = fs.readFileSync(full, 'utf-8');
    assert.ok(!/BEGIN (RSA |EC )?PRIVATE KEY/.test(content), `Private key marker in src/${rel}`);
    assert.ok(!/VITE_.*(SECRET|SARVAM|TOKEN)/.test(content), `Secret VITE_ env ref in src/${rel}`);
    assert.ok(!content.includes('process.env.SARVAM_API_KEY'), `Backend secret ref in src/${rel}`);
  }
});
