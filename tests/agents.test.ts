import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildManagedAgentUrl,
  buildVoiceAgentRuntimeUrl,
  validateSarvamVoiceWsUrl,
} from '../src/lib/sarvamConfig.ts';
import {
  executeSafeAgentTool,
  listUserProposals,
  resolveUserProposal,
  SAFE_AGENT_TOOL_NAMES,
} from '../server/sarvam/services/agentToolsService.ts';
import {
  getVoiceAgentSessionConfig,
  getVoiceAgentsConfigSummary,
  requestVoiceAgentSignedWsUrl,
} from '../server/sarvam/services/voiceAgentsService.ts';
import { getManagedAgentsConfigSummary } from '../server/sarvam/services/managedAgentsService.ts';

function withEnv(overrides: Record<string, string | undefined>, fn: () => void | Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(overrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const cleanup = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const res = fn();
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(cleanup);
    }
    cleanup();
    return res;
  } catch (err) {
    cleanup();
    throw err;
  }
}

test('SAFE_AGENT_TOOL_NAMES lists all 7 documented assistant tools', () => {
  assert.deepEqual([...SAFE_AGENT_TOOL_NAMES], [
    'getTodayTasks',
    'getUpcomingDeadlines',
    'searchUserDocuments',
    'generateDailyPlan',
    'createTaskDraft',
    'proposeScheduleChange',
    'getProgressSummary',
  ]);
});

test('read tools strictly isolate user records and ignore foreign owner records', async () => {
  const today = '2026-12-26';
  const context = {
    todayDateKey: today,
    tasks: [
      {
        id: 't_own_1',
        ownerId: 'uid_alice',
        title: 'Finish DBMS Assignment',
        priority: 'high',
        status: 'pending',
        category: 'Study',
        dueDate: today,
        estimatedMinutes: 60,
      },
      {
        id: 't_foreign_1',
        ownerId: 'uid_bob',
        title: 'SECRET BOB TASK',
        priority: 'high',
        status: 'pending',
        category: 'Work',
        dueDate: today,
        estimatedMinutes: 30,
      },
      {
        id: 't_done_1',
        ownerId: 'uid_alice',
        title: 'Complete Lab Notes',
        priority: 'medium',
        status: 'completed',
        category: 'Study',
        dueDate: today,
        completedDateKey: today,
        estimatedMinutes: 40,
      },
    ],
    documents: [
      { id: 'd_alice', ownerId: 'uid_alice', title: 'DBMS Syllabus', docType: 'syllabus', pageCount: 8 },
      { id: 'd_bob', ownerId: 'uid_bob', title: 'BOB PRIVATE SYLLABUS', docType: 'syllabus', pageCount: 4 },
    ],
    knowledgeChunks: [
      {
        id: 'c_alice',
        ownerId: 'uid_alice',
        sourceId: 'd_alice',
        sourceTitle: 'DBMS Syllabus',
        sourceKind: 'document',
        pageNumber: 2,
        text: 'Normalization, BCNF, and transaction serializability exam topics.',
      },
      {
        id: 'c_bob',
        ownerId: 'uid_bob',
        sourceId: 'd_bob',
        sourceTitle: 'BOB PRIVATE SYLLABUS',
        sourceKind: 'document',
        pageNumber: 1,
        text: 'Normalization secret notes belonging to Bob.',
      },
    ],
    focusSessions: [
      { id: 'f_alice', ownerId: 'uid_alice', mode: 'focus', completedMinutes: 45, dateKey: today },
      { id: 'f_bob', ownerId: 'uid_bob', mode: 'focus', completedMinutes: 120, dateKey: today },
    ],
  };

  const todayRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'getTodayTasks',
    rawContext: context,
  });
  assert.equal(todayRes.ownerId, 'uid_alice');
  assert.equal(todayRes.requiresConfirmation, false);
  const todayTasks = todayRes.data.tasks as Array<{ title: string }>;
  assert.equal(todayTasks.length, 1);
  assert.equal(todayTasks[0].title, 'Finish DBMS Assignment');

  const deadlineRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'getUpcomingDeadlines',
    rawArgs: { daysAhead: 14 },
    rawContext: context,
  });
  const deadlines = deadlineRes.data.deadlines as Array<{ title: string }>;
  assert.equal(deadlines.length, 1);
  assert.ok(!deadlines.some((d) => d.title.includes('BOB')));

  const docRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'searchUserDocuments',
    rawArgs: { query: 'normalization' },
    rawContext: context,
  });
  const matches = docRes.data.matches as Array<{ sourceTitle: string }>;
  assert.equal(matches.length, 1);
  assert.equal(matches[0].sourceTitle, 'DBMS Syllabus');

  const progressRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'getProgressSummary',
    rawContext: context,
  });
  assert.equal(progressRes.data.totalTasks, 2);
  assert.equal(progressRes.data.completedTasks, 1);
  assert.equal(progressRes.data.totalFocusMinutes, 45);
});

test('tool executor rejects spoofed ownerId arguments with 403', async () => {
  await assert.rejects(
    () =>
      executeSafeAgentTool({
        authenticatedUid: 'uid_alice',
        toolName: 'getTodayTasks',
        rawArgs: { ownerId: 'uid_bob' },
        rawContext: { tasks: [] },
      }),
    (err: unknown) => {
      const e = err as { statusCode?: number; code?: string };
      return e.statusCode === 403 && e.code === 'OWNER_MISMATCH';
    }
  );
});

test('createTaskDraft and proposeScheduleChange always require confirmation and enforce single-use owner-scoped resolution', async () => {
  const draftRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'createTaskDraft',
    rawArgs: {
      title: 'Revise OS Scheduling',
      category: 'Study',
      priority: 'high',
      dueDate: '2026-12-28',
      estimatedMinutes: 45,
    },
    rawContext: { todayDateKey: '2026-12-26', tasks: [] },
  });
  assert.equal(draftRes.requiresConfirmation, true);
  assert.ok(draftRes.proposal);
  assert.equal(draftRes.proposal.status, 'pending');
  assert.equal(draftRes.proposal.ownerId, 'uid_alice');

  // Foreign user cannot resolve Alice's proposal
  assert.throws(
    () =>
      resolveUserProposal({
        authenticatedUid: 'uid_bob',
        proposalId: draftRes.proposal!.id,
        decision: 'approve',
      }),
    (err: unknown) => (err as { statusCode?: number }).statusCode === 403
  );

  // Alice approves once
  const approved = resolveUserProposal({
    authenticatedUid: 'uid_alice',
    proposalId: draftRes.proposal!.id,
    decision: 'approve',
  });
  assert.equal(approved.status, 'approved');

  // Replay is blocked with 409
  assert.throws(
    () =>
      resolveUserProposal({
        authenticatedUid: 'uid_alice',
        proposalId: draftRes.proposal!.id,
        decision: 'reject',
      }),
    (err: unknown) => (err as { statusCode?: number }).statusCode === 409
  );

  // Schedule conflict check returns requiresConfirmation: true
  const schedRes = await executeSafeAgentTool({
    authenticatedUid: 'uid_alice',
    toolName: 'proposeScheduleChange',
    rawArgs: {
      taskId: 't_1',
      taskTitle: 'OS Assignment',
      proposedDueDate: '2026-12-28',
      proposedDueTime: '14:00',
    },
    rawContext: {
      todayDateKey: '2026-12-26',
      tasks: [
        { id: 't_1', ownerId: 'uid_alice', title: 'OS Assignment', status: 'pending', dueDate: '2026-12-27' },
        { id: 't_2', ownerId: 'uid_alice', title: 'Math Quiz Prep', status: 'pending', dueDate: '2026-12-28' },
      ],
    },
  });
  assert.equal(schedRes.requiresConfirmation, true);
  assert.equal((schedRes.data.conflicts as unknown[]).length, 1);

  const aliceList = listUserProposals('uid_alice');
  assert.ok(aliceList.some((p) => p.id === schedRes.proposal!.id));
  const bobList = listUserProposals('uid_bob');
  assert.ok(!bobList.some((p) => p.id === schedRes.proposal!.id));
});

test('Voice Agents and Managed Agents honestly report setupRequired when secrets are missing', async () => {
  await withEnv(
    {
      SARVAM_API_KEY: undefined,
      SARVAM_VOICE_ORG_ID: undefined,
      SARVAM_VOICE_WORKSPACE_ID: undefined,
      SARVAM_VOICE_AGENT_ID: undefined,
      SARVAM_MANAGED_AGENT_ID: undefined,
    },
    async () => {
      const voiceSummary = getVoiceAgentsConfigSummary();
      assert.equal(voiceSummary.ready, false);
      assert.ok((voiceSummary.missingEnvVars ?? []).includes('SARVAM_API_KEY'));
      assert.ok((voiceSummary.missingEnvVars ?? []).includes('SARVAM_VOICE_AGENT_ID'));

      const sessionCfg = getVoiceAgentSessionConfig();
      assert.equal(sessionCfg.setupRequired, true);
      assert.equal(sessionCfg.ready, false);
      assert.equal(sessionCfg.orgId, null);

      const managedSummary = getManagedAgentsConfigSummary();
      assert.equal(managedSummary.ready, false);
      assert.equal(managedSummary.setupRequired, true);
      assert.ok(managedSummary.missingEnvVars.includes('SARVAM_MANAGED_AGENT_ID'));

      await assert.rejects(
        () =>
          requestVoiceAgentSignedWsUrl({
            orgId: 'org1',
            workspaceId: 'ws1',
            appId: 'app1',
          }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 503
      );
    }
  );
});

test('requestVoiceAgentSignedWsUrl blocks tenant ID mismatch with 403', async () => {
  await withEnv(
    {
      SARVAM_API_KEY: 'dummy-test-placeholder-value',
      SARVAM_VOICE_ORG_ID: 'org_real',
      SARVAM_VOICE_WORKSPACE_ID: 'ws_real',
      SARVAM_VOICE_AGENT_ID: 'app_real',
    },
    async () => {
      await assert.rejects(
        () =>
          requestVoiceAgentSignedWsUrl({
            orgId: 'org_attacker',
            workspaceId: 'ws_real',
            appId: 'app_real',
          }),
        (err: unknown) => (err as { statusCode?: number }).statusCode === 403
      );
    }
  );
});

test('Voice Agent runtime URL, signed WSS URL, and Managed Agent URL validators reject unsafe URLs', () => {
  const runtimeUrl = buildVoiceAgentRuntimeUrl('org_123', 'ws_456', 'app_789', {
    interactionType: 'call',
    version: 2,
  });
  assert.ok(runtimeUrl.startsWith('https://apps.sarvam.ai/api/app-runtime/orgs/org_123/'));
  assert.throws(() => buildVoiceAgentRuntimeUrl('../evil', 'ws_456', 'app_789'));

  const validWs = validateSarvamVoiceWsUrl('wss://apps.sarvam.ai/ws/session?token=abc');
  assert.equal(validWs.protocol, 'wss:');
  assert.throws(() => validateSarvamVoiceWsUrl('ws://apps.sarvam.ai/ws/session'));
  assert.throws(() => validateSarvamVoiceWsUrl('wss://evil.example.com/ws/session'));
  assert.throws(() => validateSarvamVoiceWsUrl('wss://user:pass@apps.sarvam.ai/ws/session'));
  assert.throws(() => validateSarvamVoiceWsUrl('wss://apps.sarvam.ai:8443/ws/session'));

  assert.equal(
    buildManagedAgentUrl('/v1/conversations/conv_123/approvals'),
    'https://chat.sarvamclaw.sarvam.ai/v1/conversations/conv_123/approvals'
  );
  assert.equal(
    buildManagedAgentUrl('/v1/responses'),
    'https://chat.sarvamclaw.sarvam.ai/v1/responses'
  );
  assert.equal(
    buildManagedAgentUrl('/v1/approvals/appr_456'),
    'https://chat.sarvamclaw.sarvam.ai/v1/approvals/appr_456'
  );
  assert.throws(() => buildManagedAgentUrl('/v1/../../admin'));
  assert.throws(() => buildManagedAgentUrl('/v1/unknown-endpoint'));
});
