import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_VOICE_SAMPLE_RATES,
  buildValidatedVoiceSessionConfig,
  isVoiceAgentsLiveEnabled,
  validateVoiceAgentVariables,
  validateVoiceLanguageCode,
  validateVoiceRuntimeProxyBaseUrl,
  validateVoiceSampleRate,
  validateVoiceSpeaker,
  VOICE_AGENTS_SECURITY_ADVISORY,
  VOICE_MAX_AUDIO_INPUT_BYTES,
  VOICE_MAX_TRANSCRIPT_TURNS,
  VOICE_SESSION_CONNECT_TIMEOUT_SEC,
  VOICE_SESSION_MAX_DURATION_SEC,
} from '../src/lib/voiceAgentSdk.ts';
import {
  getVoiceAgentSessionConfig,
  getVoiceAgentsConfigSummary,
  getVoiceAgentsFeatureStatus,
  releaseVoiceAgentSessionLease,
  requestVoiceAgentSignedWsUrl,
  resetVoiceAgentSessionLeasesForTests,
} from '../server/sarvam/services/voiceAgentsService.ts';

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

test('TalkModePanel and voiceAgentSdk contain zero static runtime imports of @sarvam/voice-agents-sdk', () => {
  const talkModeSource = fs.readFileSync(path.resolve('src/components/TalkModePanel.tsx'), 'utf8');
  assert.doesNotMatch(
    talkModeSource,
    /from\s+['"]@sarvam\/voice-agents-sdk/,
    'TalkModePanel must not directly import @sarvam/voice-agents-sdk'
  );

  const wrapperSource = fs.readFileSync(path.resolve('src/lib/voiceAgentSdk.ts'), 'utf8');
  const runtimeImports = wrapperSource
    .split('\n')
    .filter((line) => /^\s*import\s+/.test(line) && !/^\s*import\s+type\s+/.test(line));
  assert.ok(
    !runtimeImports.some((line) => line.includes('@sarvam/voice-agents-sdk')),
    'voiceAgentSdk.ts must only use import type or dynamic import() for @sarvam/voice-agents-sdk/browser'
  );
  assert.match(wrapperSource, /import\(['"]@sarvam\/voice-agents-sdk\/browser['"]\)/);
});

test('server and backend modules never import @sarvam/voice-agents-sdk or native speaker', () => {
  const serverEntry = fs.readFileSync(path.resolve('server.ts'), 'utf8');
  const voiceService = fs.readFileSync(path.resolve('server/sarvam/services/voiceAgentsService.ts'), 'utf8');
  for (const [name, content] of [
    ['server.ts', serverEntry],
    ['voiceAgentsService.ts', voiceService],
  ]) {
    assert.doesNotMatch(
      content,
      /(?:from|import\(|require\()\s*['"](?:@sarvam\/voice-agents-sdk|speaker)/,
      `${name} must not import @sarvam/voice-agents-sdk or speaker`
    );
  }
});

test('VOICE_AGENTS_ENABLED defaults to disabled in production mode and blocks signed WS URL creation', async () => {
  await withEnv(
    {
      TASKSAATHI_DEPLOYMENT_MODE: 'production',
      VOICE_AGENTS_ENABLED: undefined,
      SARVAM_API_KEY: 'dummy-test-placeholder-value',
      SARVAM_VOICE_ORG_ID: 'org_real',
      SARVAM_VOICE_WORKSPACE_ID: 'ws_real',
      SARVAM_VOICE_AGENT_ID: 'app_real',
    },
    async () => {
      const feature = getVoiceAgentsFeatureStatus();
      assert.equal(feature.enabled, false);
      assert.ok(feature.disabledReason?.includes(VOICE_AGENTS_SECURITY_ADVISORY));

      const summary = getVoiceAgentsConfigSummary();
      assert.equal(summary.ready, false);

      const sessionCfg = getVoiceAgentSessionConfig();
      assert.equal(sessionCfg.featureEnabled, false);
      assert.equal(sessionCfg.ready, false);
      assert.equal(sessionCfg.orgId, null);
      assert.equal(sessionCfg.workspaceId, null);
      assert.equal(sessionCfg.appId, null);
      assert.equal(sessionCfg.securityAdvisory, VOICE_AGENTS_SECURITY_ADVISORY);

      await assert.rejects(
        () =>
          requestVoiceAgentSignedWsUrl({
            orgId: 'org_real',
            workspaceId: 'ws_real',
            appId: 'app_real',
            ownerUid: 'uid_test_prod',
          }),
        (err: unknown) => {
          const e = err as { statusCode?: number; code?: string };
          return e.statusCode === 503 && e.code === 'VOICE_AGENTS_DISABLED';
        }
      );
    }
  );
});

test('VOICE_AGENTS_ENABLED=false disables live voice in demo mode as well', async () => {
  await withEnv(
    {
      TASKSAATHI_DEPLOYMENT_MODE: 'demo',
      VOICE_AGENTS_ENABLED: 'false',
      SARVAM_API_KEY: 'dummy-test-placeholder-value',
      SARVAM_VOICE_ORG_ID: 'org_real',
      SARVAM_VOICE_WORKSPACE_ID: 'ws_real',
      SARVAM_VOICE_AGENT_ID: 'app_real',
    },
    async () => {
      assert.equal(getVoiceAgentsFeatureStatus().enabled, false);
      await assert.rejects(
        () =>
          requestVoiceAgentSignedWsUrl({
            orgId: 'org_real',
            workspaceId: 'ws_real',
            appId: 'app_real',
            ownerUid: 'uid_test_demo',
          }),
        (err: unknown) => (err as { code?: string }).code === 'VOICE_AGENTS_DISABLED'
      );
    }
  );
});

test('Voice Agent SDK configuration validators strictly allowlist values and drop arbitrary keys', () => {
  assert.equal(validateVoiceLanguageCode('hi-IN').sarvamLanguageName, 'Hindi');
  assert.throws(() => validateVoiceLanguageCode('zz-ZZ'));

  assert.equal(validateVoiceSampleRate(16000), 16000);
  assert.throws(() => validateVoiceSampleRate(48000));
  assert.deepEqual([...ALLOWED_VOICE_SAMPLE_RATES], [16000]);

  assert.equal(validateVoiceSpeaker('shubh_enhi_ads'), 'shubh_enhi_ads');
  assert.throws(() => validateVoiceSpeaker('arbitrary_unverified_voice'));

  assert.equal(validateVoiceRuntimeProxyBaseUrl('/api/agents/voice/runtime/'), '/api/agents/voice/runtime/');
  assert.throws(() => validateVoiceRuntimeProxyBaseUrl('https://evil.example.com/runtime/'));
  assert.throws(() => validateVoiceRuntimeProxyBaseUrl('/api/agents/voice/runtime/../other/'));

  const vars = validateVoiceAgentVariables({
    preferred_language: 'en-IN',
    pending_tasks_count: '3',
    malicious_override: 'should-be-dropped',
    __proto__: 'ignored',
    workday_window: '09:00-18:00'.padEnd(100, 'x'),
  });
  assert.equal(vars.preferred_language, 'en-IN');
  assert.equal(vars.pending_tasks_count, '3');
  assert.equal('malicious_override' in vars, false);
  assert.ok(vars.workday_window.length <= 64);

  const built = buildValidatedVoiceSessionConfig({
    userIdentifier: 'uid_alice',
    orgId: 'org_1',
    workspaceId: 'ws_1',
    appId: 'app_1',
    language: 'en-IN',
    sampleRate: 16000,
    runtimeProxyBaseUrl: '/api/agents/voice/runtime/',
    interactionType: 'call' as never,
    agentVariables: { preferred_language: 'en-IN', injected: 'nope' },
  });
  assert.equal(built.runtimeProxyBaseUrl, '/api/agents/voice/runtime/');
  assert.equal(built.config.input_sample_rate, 16000);
  assert.equal(built.config.output_sample_rate, 16000);
  assert.equal('injected' in (built.config.agent_variables ?? {}), false);

  assert.throws(() =>
    buildValidatedVoiceSessionConfig({
      userIdentifier: 'uid_alice',
      orgId: 'org_1',
      workspaceId: 'ws_1',
      appId: 'app_1',
      language: 'en-IN',
      sampleRate: 44100,
      runtimeProxyBaseUrl: '/api/agents/voice/runtime/',
      interactionType: 'call' as never,
    })
  );

  assert.equal(
    isVoiceAgentsLiveEnabled({
      ready: true,
      setupRequired: false,
      featureEnabled: false,
      featureDisabledReason: 'disabled',
      securityAdvisory: VOICE_AGENTS_SECURITY_ADVISORY,
      maxSessionDurationSec: 300,
      allowedSampleRates: [16000],
      orgConfigured: true,
      workspaceConfigured: true,
      agentIdConfigured: true,
      apiKeyConfigured: true,
      missingEnvVars: [],
      runtimeProxyBaseUrl: '/api/agents/voice/runtime/',
      orgId: 'org_1',
      workspaceId: 'ws_1',
      appId: 'app_1',
      embedPackage: '@sarvam/voice-agents-embed',
      embedDocsUrl: 'https://docs.sarvam.ai/voice-agents/deploy/deploy-with-code',
    }),
    false
  );
});

test('Voice Agent session timeout, audio budget, turn cap, and lease cleanup are bounded', () => {
  assert.ok(VOICE_SESSION_CONNECT_TIMEOUT_SEC > 0 && VOICE_SESSION_CONNECT_TIMEOUT_SEC <= 15);
  assert.ok(VOICE_SESSION_MAX_DURATION_SEC > 0 && VOICE_SESSION_MAX_DURATION_SEC <= 300);
  assert.ok(VOICE_MAX_TRANSCRIPT_TURNS > 0 && VOICE_MAX_TRANSCRIPT_TURNS <= 100);
  assert.ok(VOICE_MAX_AUDIO_INPUT_BYTES > 0 && VOICE_MAX_AUDIO_INPUT_BYTES <= 10 * 1024 * 1024);

  resetVoiceAgentSessionLeasesForTests();
  releaseVoiceAgentSessionLease('uid_nonexistent');
});

test('per-UID parallel session guard blocks duplicate active session lease until released', async () => {
  resetVoiceAgentSessionLeasesForTests();
  const originalFetch = globalThis.fetch;
  let releaseUpstream: (() => void) | null = null;

  globalThis.fetch = (async () => {
    await new Promise<void>((resolve) => {
      releaseUpstream = resolve;
    });
    return new Response(
      JSON.stringify({ url: 'wss://apps.sarvam.ai/ws/test', reference_id: 'ref_1' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    await withEnv(
      {
        TASKSAATHI_DEPLOYMENT_MODE: 'demo',
        VOICE_AGENTS_ENABLED: 'true',
        SARVAM_API_KEY: 'dummy-test-placeholder-value',
        SARVAM_VOICE_ORG_ID: 'org_real',
        SARVAM_VOICE_WORKSPACE_ID: 'ws_real',
        SARVAM_VOICE_AGENT_ID: 'app_real',
      },
      async () => {
        const firstPromise = requestVoiceAgentSignedWsUrl({
          orgId: 'org_real',
          workspaceId: 'ws_real',
          appId: 'app_real',
          ownerUid: 'uid_parallel_guard',
        });

        await assert.rejects(
          () =>
            requestVoiceAgentSignedWsUrl({
              orgId: 'org_real',
              workspaceId: 'ws_real',
              appId: 'app_real',
              ownerUid: 'uid_parallel_guard',
            }),
          (err: unknown) => {
            const e = err as { statusCode?: number; code?: string };
            return e.statusCode === 429 && e.code === 'VOICE_SESSION_ALREADY_ACTIVE';
          }
        );

        releaseUpstream?.();
        const firstResult = await firstPromise;
        assert.equal(firstResult.reference_id, 'ref_1');

        releaseVoiceAgentSessionLease('uid_parallel_guard');
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
    resetVoiceAgentSessionLeasesForTests();
  }
});
