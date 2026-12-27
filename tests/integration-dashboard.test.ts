import assert from 'node:assert/strict';
import test from 'node:test';
import { SARVAM_PRODUCT_REGISTRY } from '../server/sarvam/registry.ts';
import {
  getIntegrationHealthReport,
  recordVerificationError,
  recordVerificationSuccess,
  resetHealthStoreForTests,
} from '../server/sarvam/health.ts';
import {
  buildMinimalPdfFixture,
  createSilentWavFixture,
  verifySarvamProductConnection,
} from '../server/sarvam/services/verificationService.ts';
import { executeSafeAgentTool } from '../server/sarvam/services/agentToolsService.ts';
import { buildLanguageVerificationReport } from '../src/lib/languageVerification.ts';
import {
  deduplicateTaskCandidates,
  detectSlotOverlaps,
  normalizeTaskDedupeKey,
  sanitizeSlots,
} from '../src/lib/validation.ts';

test('all 12 Sarvam registry entries have real frontend UI descriptions and supportedLanguages metadata', () => {
  assert.equal(SARVAM_PRODUCT_REGISTRY.length, 12);
  for (const entry of SARVAM_PRODUCT_REGISTRY) {
    assert.ok(
      !entry.frontendFeature.startsWith('Backend ready'),
      `Stale placeholder frontendFeature on ${entry.id}: ${entry.frontendFeature}`
    );
    assert.ok(entry.supportedLanguages.trim().length > 10, `Missing supportedLanguages on ${entry.id}`);
    assert.ok(entry.apiEndpoint.trim().length > 5, `Missing apiEndpoint on ${entry.id}`);
    assert.ok(entry.docsUrl.startsWith('https://docs.sarvam.ai/'), `Invalid docsUrl on ${entry.id}`);
  }
});

test('verifySarvamProductConnection honestly reports setupRequired when server credentials are missing and never fakes Verified', async () => {
  const saved = {
    SARVAM_API_KEY: process.env.SARVAM_API_KEY,
    SARVAM_VOICE_ORG_ID: process.env.SARVAM_VOICE_ORG_ID,
    SARVAM_VOICE_WORKSPACE_ID: process.env.SARVAM_VOICE_WORKSPACE_ID,
    SARVAM_VOICE_AGENT_ID: process.env.SARVAM_VOICE_AGENT_ID,
    SARVAM_MANAGED_AGENT_ID: process.env.SARVAM_MANAGED_AGENT_ID,
  };

  try {
    resetHealthStoreForTests();
    delete process.env.SARVAM_API_KEY;
    delete process.env.SARVAM_VOICE_ORG_ID;
    delete process.env.SARVAM_VOICE_WORKSPACE_ID;
    delete process.env.SARVAM_VOICE_AGENT_ID;
    delete process.env.SARVAM_MANAGED_AGENT_ID;

    for (const entry of SARVAM_PRODUCT_REGISTRY) {
      const result = await verifySarvamProductConnection(entry.id);
      assert.equal(result.verified, false, `Should never verify ${entry.id} without credentials`);
      assert.equal(result.setupRequired, true, `Expected setupRequired=true for ${entry.id}`);
      assert.ok(result.missingEnvVars.length >= 1);
      assert.equal(result.product.configState, 'setup_required');
      assert.equal(result.product.lastVerifiedAt, null);
    }

    // Even when SARVAM_API_KEY is configured, health stays configured_unverified until a real probe succeeds
    process.env.SARVAM_API_KEY = 'dummy-unverified-key';
    const preProbe = getIntegrationHealthReport();
    assert.equal(preProbe.summary.verified, 0);
    assert.equal(preProbe.summary.configuredUnverified, 10);
    assert.equal(preProbe.summary.setupRequired, 2);

    recordVerificationSuccess('dictate');
    const afterDictate = getIntegrationHealthReport();
    assert.equal(afterDictate.products.find((p) => p.id === 'dictate')?.configState, 'verified');

    recordVerificationError('dictate', 'auth_failed');
    const afterErr = getIntegrationHealthReport();
    assert.equal(afterErr.products.find((p) => p.id === 'dictate')?.configState, 'error');
  } finally {
    resetHealthStoreForTests();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('buildLanguageVerificationReport covers all 10 Indian languages + en-IN honestly per product', () => {
  const report = buildLanguageVerificationReport();
  assert.equal(report.totalLanguages, 11);
  assert.equal(report.indianLanguagesCount, 10);
  assert.equal(report.summary.allElevenUiComplete, true);
  assert.equal(report.summary.sarvamTranslateAllEleven, true);
  assert.equal(report.summary.dubbingSupportedEleven, true);
  assert.deepEqual(report.summary.mayuraExcludedCodes, ['od-IN']);

  const odia = report.languages.find((l) => l.code === 'od-IN')!;
  assert.equal(odia.mayuraTranslate, 'unsupported');
  assert.equal(odia.sarvamTranslate, 'supported');
  assert.equal(odia.effectiveTranslateModel, 'sarvam-translate:v1');
  assert.equal(odia.bulbulTts, 'supported');
  assert.equal(odia.saarasStt, 'supported');
  assert.equal(odia.dictate, 'supported');
  assert.equal(odia.voiceAgents, 'workspace_configured');

  const hindi = report.languages.find((l) => l.code === 'hi-IN')!;
  assert.equal(hindi.mayuraTranslate, 'supported');
  assert.equal(hindi.effectiveTranslateModel, 'mayura:v1');
});

test('verification probe binary fixtures generate valid RIFF/WAVE PCM and PDF 1.4 headers', () => {
  const wav = createSilentWavFixture(300);
  assert.equal(wav.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wav.subarray(12, 16).toString('ascii'), 'fmt ');
  assert.equal(wav.subarray(36, 40).toString('ascii'), 'data');
  assert.ok(wav.length > 9000);

  const pdf = buildMinimalPdfFixture('Syllabus Verification');
  const pdfText = pdf.toString('utf-8');
  assert.ok(pdfText.startsWith('%PDF-1.4\n'));
  assert.ok(pdfText.includes('Syllabus Verification'));
  assert.ok(pdfText.trimEnd().endsWith('%%EOF'));
});

test('cross-feature duplicate task prevention and schedule slot conflict resolution work cleanly', async () => {
  // 1. Duplicate task detection skips matching pending tasks while allowing completed or distinct due dates
  const existing = [
    { title: 'Finish DBMS Lab Report', dueDate: '2026-12-30', status: 'pending' },
    { title: 'Read OS Chapter 3', dueDate: '2026-12-28', status: 'completed' },
  ];
  assert.equal(
    normalizeTaskDedupeKey('  finish   dbms lab report ', '2026-12-30'),
    normalizeTaskDedupeKey('Finish DBMS Lab Report', '2026-12-30')
  );

  const candidates = [
    { title: 'finish dbms lab report', dueDate: '2026-12-30' },
    { title: 'Read OS Chapter 3', dueDate: '2026-12-28' }, // completed previously -> allowed
    { title: 'Finish DBMS Lab Report', dueDate: '2027-01-05' }, // different due date -> allowed
    { title: 'Prepare DSA Slides', dueDate: '2026-12-31' },
    { title: 'prepare  dsa  slides', dueDate: '2026-12-31' }, // intra-batch duplicate -> skipped
  ];

  const deduped = deduplicateTaskCandidates(
    candidates,
    (c) => ({ title: c.title, dueDate: c.dueDate }),
    existing
  );
  assert.equal(deduped.skippedCount, 2);
  assert.equal(deduped.unique.length, 3);

  // 2. Slot sanitization prevents colliding overlapping schedule slots
  const collidingSlots = sanitizeSlots([
    {
      id: 's1',
      title: 'DBMS Revision',
      type: 'task',
      priority: 'high',
      estimatedMinutes: 60,
      scheduledStart: '09:00',
      scheduledEnd: '10:00',
      steps: [],
    },
    {
      id: 's2',
      title: 'Colliding Slot',
      type: 'task',
      priority: 'medium',
      estimatedMinutes: 45,
      scheduledStart: '09:30',
      scheduledEnd: '10:15',
      steps: [],
    },
  ]);
  assert.equal(detectSlotOverlaps(collidingSlots).length, 0);
  assert.equal(collidingSlots[0].scheduledEnd, '10:00');
  assert.equal(collidingSlots[1].scheduledStart, '10:00');
  assert.equal(collidingSlots[1].scheduledEnd, '10:45');

  // 3. Agent proposeScheduleChange detects direct time-window overlaps
  const res = await executeSafeAgentTool({
    authenticatedUid: 'uid-student-1',
    toolName: 'proposeScheduleChange',
    rawArgs: {
      taskId: 't1',
      taskTitle: 'Revise Computer Networks',
      proposedDueDate: '2026-12-30',
      proposedDueTime: '09:30',
      proposedEstimatedMinutes: 60,
    },
    rawContext: {
      todayDateKey: '2026-12-26',
      tasks: [
        {
          id: 't1',
          ownerId: 'uid-student-1',
          title: 'Revise Computer Networks',
          dueDate: '2026-12-29',
          dueTime: '14:00',
          estimatedMinutes: 60,
          status: 'pending',
        },
        {
          id: 't2',
          ownerId: 'uid-student-1',
          title: 'Java Assignment',
          dueDate: '2026-12-30',
          dueTime: '09:00',
          estimatedMinutes: 60,
          status: 'pending',
        },
        {
          id: 't3',
          ownerId: 'uid-student-1',
          title: 'Evening Walk',
          dueDate: '2026-12-30',
          dueTime: '18:00',
          estimatedMinutes: 30,
          status: 'pending',
        },
      ],
    },
  });

  assert.equal(res.requiresConfirmation, true);
  const timeOverlaps = res.data.timeOverlapConflicts as Array<{ id: string }>;
  assert.equal(timeOverlaps.length, 1);
  assert.equal(timeOverlaps[0].id, 't2');
});
