import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDocAiJobUrl,
  buildDubbingJobUrl,
  buildVoiceAgentsUrl,
  isTrustedSarvamServiceUrl,
  isTrustedSignedTransferUrl,
  parseAndValidateSarvamServiceUrl,
  SARVAM_ECOSYSTEM_ENDPOINTS,
  sanitizeSarvamPathId,
  validateSarvamSignedTransferUrl,
} from '../src/lib/sarvamConfig.ts';
import { SARVAM_PRODUCT_REGISTRY, getRegistryEntry } from '../server/sarvam/registry.ts';
import {
  getIntegrationHealthReport,
  recordVerificationError,
  recordVerificationSuccess,
  resetHealthStoreForTests,
} from '../server/sarvam/health.ts';
import {
  checkAndConsumeQuota,
  getCachedValue,
  getUserUsageSnapshot,
  makeCacheKey,
  resetQuotaAndCacheForTests,
  setCachedValue,
} from '../server/sarvam/quota.ts';
import {
  getTranslateMaxChars,
  translateText,
} from '../server/sarvam/services/translateService.ts';
import {
  getMissingEnvVars,
  getSarvamApiKey,
  isPlaceholderSecret,
  isSarvamApiKeyConfigured,
} from '../server/sarvam/env.ts';
import {
  mapHttpStatusToCategory,
  SarvamApiError,
} from '../server/sarvam/httpClient.ts';

import type { SarvamProductId } from '../server/sarvam/types.ts';

// ---------- 1. Registry Completeness ----------

test('SARVAM_PRODUCT_REGISTRY includes all 12 products with required metadata', () => {
  const expectedIds: SarvamProductId[] = [
    'chat_105b',
    'stt_saaras_v4',
    'tts_bulbul_v4',
    'embeddings',
    'decisions_prism',
    'dictate',
    'mayura',
    'sarvam_translate',
    'document_ai',
    'voice_agents',
    'studio_dubbing',
    'managed_agents',
  ];
  assert.equal(SARVAM_PRODUCT_REGISTRY.length, 12);
  for (const id of expectedIds) {
    const entry = getRegistryEntry(id);
    assert.ok(entry.productName.length > 0);
    assert.ok(entry.capability.length > 0);
    assert.ok(entry.apiEndpoint.length > 0);
    assert.ok(entry.backendModule.length > 0);
    assert.ok(entry.frontendFeature.length > 0);
    assert.ok(entry.verificationTest.length > 0);
    assert.ok(entry.configRequirements.length > 0);
    assert.ok(entry.docsUrl.startsWith('https://docs.sarvam.ai/'));
  }
});

// ---------- 2. Integration Health Truthfulness ----------

test('integration health never reports verified solely from SARVAM_API_KEY presence', () => {
  const savedEnv = {
    SARVAM_API_KEY: process.env.SARVAM_API_KEY,
    SARVAM_VOICE_ORG_ID: process.env.SARVAM_VOICE_ORG_ID,
    SARVAM_VOICE_WORKSPACE_ID: process.env.SARVAM_VOICE_WORKSPACE_ID,
    SARVAM_VOICE_AGENT_ID: process.env.SARVAM_VOICE_AGENT_ID,
    SARVAM_MANAGED_AGENT_ID: process.env.SARVAM_MANAGED_AGENT_ID,
  };

  try {
    resetHealthStoreForTests();
    process.env.SARVAM_API_KEY = 'test-key-not-live';
    delete process.env.SARVAM_VOICE_ORG_ID;
    delete process.env.SARVAM_VOICE_WORKSPACE_ID;
    delete process.env.SARVAM_VOICE_AGENT_ID;
    delete process.env.SARVAM_MANAGED_AGENT_ID;

    const initial = getIntegrationHealthReport();
    assert.equal(initial.summary.total, 12);
    assert.equal(initial.summary.verified, 0);
    assert.equal(initial.summary.setupRequired, 2); // voice_agents + managed_agents
    assert.equal(initial.summary.configuredUnverified, 10);

    const voice = initial.products.find((p) => p.id === 'voice_agents')!;
    assert.equal(voice.configState, 'setup_required');
    assert.equal(voice.setupRequired, true);
    assert.deepEqual(voice.missingEnvVars, [
      'SARVAM_VOICE_ORG_ID',
      'SARVAM_VOICE_WORKSPACE_ID',
      'SARVAM_VOICE_AGENT_ID',
    ]);

    const embeddings = initial.products.find((p) => p.id === 'embeddings')!;
    assert.equal(embeddings.configState, 'configured_unverified');
    assert.equal(embeddings.lastVerifiedAt, null);

    // Record real verification success and confirm transition
    recordVerificationSuccess('embeddings');
    const afterSuccess = getIntegrationHealthReport();
    const embeddingsAfter = afterSuccess.products.find((p) => p.id === 'embeddings')!;
    assert.equal(embeddingsAfter.configState, 'verified');
    assert.ok(embeddingsAfter.lastVerifiedAt !== null);
    assert.equal(embeddingsAfter.lastErrorCategory, 'none');

    // Record sanitized error category and ensure key is never exposed
    recordVerificationError('embeddings', 'auth_failed');
    const afterError = getIntegrationHealthReport();
    const embeddingsErr = afterError.products.find((p) => p.id === 'embeddings')!;
    assert.equal(embeddingsErr.configState, 'error');
    assert.equal(embeddingsErr.lastErrorCategory, 'auth_failed');
    assert.ok(!JSON.stringify(afterError).includes('test-key-not-live'));
  } finally {
    resetHealthStoreForTests();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

// ---------- 3. Multi-Host Sarvam Service URL Validation ----------

test('multi-host service URL validator enforces exact host groups and path patterns', () => {
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.embeddings, 'api'), true);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.decisions, 'api'), true);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.dictate, 'api'), true);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.translate, 'api'), true);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.docAiParse, 'api'), true);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.dubbingJobs, 'api'), true);
  assert.equal(
    isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsList, 'managed_agents'),
    true
  );
  assert.equal(
    isTrustedSarvamServiceUrl(
      `${SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsConversations}?limit=10`,
      'managed_agents',
      { allowQuery: true }
    ),
    true
  );
  assert.equal(
    isTrustedSarvamServiceUrl(
      `${SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsConversations}?limit=10`,
      'managed_agents',
      { allowQuery: false }
    ),
    false
  );

  // Builders produce validated URLs
  assert.equal(
    buildDocAiJobUrl('job_123-abc', 'status'),
    'https://api.sarvam.ai/doc-ai/v1/job/job_123-abc/status'
  );
  assert.equal(
    buildDubbingJobUrl('dub-99', 'export-status'),
    'https://api.sarvam.ai/dubbing/jobs/dub-99/export-status'
  );
  assert.equal(
    buildVoiceAgentsUrl('app-authoring', 'org_1', 'ws_2', 'apps'),
    'https://apps.sarvam.ai/api/app-authoring/v1/orgs/org_1/workspaces/ws_2/apps'
  );

  // Cross-host, traversal, bad IDs, wrong scheme, ports, credentials must fail
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.managedAgentsList, 'api'), false);
  assert.equal(isTrustedSarvamServiceUrl(SARVAM_ECOSYSTEM_ENDPOINTS.embeddings, 'apps'), false);
  assert.equal(
    isTrustedSarvamServiceUrl('http://api.sarvam.ai/v2/embeddings', 'api'),
    false
  );
  assert.equal(
    isTrustedSarvamServiceUrl('https://user:pass@api.sarvam.ai/v2/embeddings', 'api'),
    false
  );
  assert.equal(
    isTrustedSarvamServiceUrl('https://api.sarvam.ai:8443/v2/embeddings', 'api'),
    false
  );
  assert.equal(
    isTrustedSarvamServiceUrl('https://api.sarvam.ai/doc-digitization/job/v1/parse', 'api'),
    false
  );
  assert.throws(() => sanitizeSarvamPathId('../evil', 'jobId'));
  assert.throws(() => sanitizeSarvamPathId('id with spaces', 'jobId'));
  assert.throws(() =>
    parseAndValidateSarvamServiceUrl('https://api.sarvam.ai/v2/embeddings#frag', 'api')
  );
});

// ---------- 4. Separate Signed Transfer URL Validator ----------

test('signed transfer URL validator accepts trusted storage hosts and blocks internal/untrusted destinations', () => {
  const accepted = [
    'https://storage.googleapis.com/bucket-name/file.mp4?X-Goog-Signature=abc',
    'https://myacct.blob.core.windows.net/container/video.mp4?sig=123',
    'https://my-bucket.s3.ap-south-1.amazonaws.com/audio.wav?X-Amz-Signature=xyz',
    'https://api.sarvam.ai/doc-ai/v1/download/abc',
    'https://cdn.sarvam.ai/exports/file.mp4',
  ];
  for (const url of accepted) {
    assert.equal(isTrustedSignedTransferUrl(url), true, `Expected trusted signed URL: ${url}`);
    assert.equal(validateSarvamSignedTransferUrl(url).protocol, 'https:');
  }

  const rejected = [
    'http://storage.googleapis.com/bucket/file.mp4',
    'https://localhost/file.mp4',
    'https://127.0.0.1/file.mp4',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/file.mp4',
    'https://192.168.1.1/file.mp4',
    'https://[::1]/file.mp4',
    'https://internal.local/file.mp4',
    'https://service.internal/file.mp4',
    'https://user:pass@storage.googleapis.com/bucket/file.mp4',
    'https://storage.googleapis.com:8443/bucket/file.mp4',
    'https://storage.googleapis.com/bucket/file.mp4#frag',
    'https://evil.example/storage.googleapis.com/file.mp4',
    'https://fakeamazonaws.com/file.mp4',
    'https://evil-sarvam.ai/file.mp4',
  ];
  for (const url of rejected) {
    assert.equal(isTrustedSignedTransferUrl(url), false, `Expected rejected signed URL: ${url}`);
  }
});

// ---------- 5. Per-User Quotas & SHA-256 TTL Cache ----------

test('quota tracking enforces daily tier limits and TTL cache isolates payloads cleanly', () => {
  const prevDocQuota = process.env.SARVAM_QUOTA_DOC_PER_DAY;
  try {
    resetQuotaAndCacheForTests();
    process.env.SARVAM_QUOTA_DOC_PER_DAY = '2';

    const first = checkAndConsumeQuota('user-a', 'doc');
    assert.equal(first.allowed, true);
    assert.equal(first.snapshot.remaining, 1);

    const second = checkAndConsumeQuota('user-a', 'doc');
    assert.equal(second.allowed, true);
    assert.equal(second.snapshot.remaining, 0);

    const third = checkAndConsumeQuota('user-a', 'doc');
    assert.equal(third.allowed, false);
    assert.equal(third.snapshot.usedToday, 2);

    // Other users remain unaffected
    const otherUser = checkAndConsumeQuota('user-b', 'doc');
    assert.equal(otherUser.allowed, true);

    const snapshot = getUserUsageSnapshot('user-a');
    assert.equal(snapshot.length, 4);
    assert.equal(snapshot.find((s) => s.tier === 'doc')?.usedToday, 2);

    const key1 = makeCacheKey('translate', { model: 'mayura:v1', text: 'Namaste' });
    const key2 = makeCacheKey('translate', { model: 'mayura:v1', text: 'Hello' });
    assert.notEqual(key1, key2);
    assert.equal(getCachedValue(key1), null);
    setCachedValue(key1, { translatedText: 'नमस्ते' }, 5_000);
    assert.deepEqual(getCachedValue(key1), { translatedText: 'नमस्ते' });
  } finally {
    resetQuotaAndCacheForTests();
    if (prevDocQuota === undefined) delete process.env.SARVAM_QUOTA_DOC_PER_DAY;
    else process.env.SARVAM_QUOTA_DOC_PER_DAY = prevDocQuota;
  }
});

// ---------- 6. Translate Model Character Limits ----------

test('translateService enforces Mayura (1,000 chars) and Sarvam Translate (2,000 chars) limits', async () => {
  assert.equal(getTranslateMaxChars('mayura:v1'), 1000);
  assert.equal(getTranslateMaxChars('sarvam-translate:v1'), 2000);

  await assert.rejects(
    () =>
      translateText({
        input: 'a'.repeat(1001),
        sourceLanguageCode: 'en-IN',
        targetLanguageCode: 'hi-IN',
        model: 'mayura:v1',
      }),
    (err: unknown) =>
      err instanceof SarvamApiError &&
      err.statusCode === 400 &&
      err.code === 'TRANSLATE_INPUT_TOO_LONG'
  );

  await assert.rejects(
    () =>
      translateText({
        input: 'a'.repeat(2001),
        sourceLanguageCode: 'en-IN',
        targetLanguageCode: 'hi-IN',
        model: 'sarvam-translate:v1',
      }),
    (err: unknown) =>
      err instanceof SarvamApiError &&
      err.statusCode === 400 &&
      err.code === 'TRANSLATE_INPUT_TOO_LONG'
  );
});

// ---------- 7. Shared Secret Validation & Error Classification ----------

test('shared secret helpers reject empty/placeholder values and classify all 6 health states', () => {
  const prevKey = process.env.SARVAM_API_KEY;
  try {
    for (const bad of ['', '   ', 'MY_SARVAM_API_KEY', 'YOUR_SARVAM_API_KEY', '<paste-key>', 'placeholder', 'REPLACE_WITH_KEY']) {
      assert.equal(isPlaceholderSecret(bad), true, `Expected placeholder rejection for "${bad}"`);
      process.env.SARVAM_API_KEY = bad;
      assert.equal(getSarvamApiKey(), '');
      assert.equal(isSarvamApiKeyConfigured(), false);
      assert.deepEqual(getMissingEnvVars(['SARVAM_API_KEY']), ['SARVAM_API_KEY']);
    }

    process.env.SARVAM_API_KEY = 'sk_test_non_placeholder_value';
    assert.equal(isPlaceholderSecret('sk_test_non_placeholder_value'), false);
    assert.equal(isSarvamApiKeyConfigured(), true);
    assert.deepEqual(getMissingEnvVars(['SARVAM_API_KEY']), []);

    assert.equal(mapHttpStatusToCategory(401), 'auth_failed');
    assert.equal(mapHttpStatusToCategory(403, '{"error":"forbidden"}'), 'auth_failed');
    assert.equal(mapHttpStatusToCategory(402), 'insufficient_credits');
    assert.equal(mapHttpStatusToCategory(429, '{"error":"insufficient credits"}'), 'insufficient_credits');
    assert.equal(mapHttpStatusToCategory(403, '{"message":"quota exhausted"}'), 'insufficient_credits');
    assert.equal(mapHttpStatusToCategory(429, '{"error":"too many requests"}'), 'rate_limited');
    assert.equal(mapHttpStatusToCategory(503), 'upstream_unavailable');
    assert.equal(mapHttpStatusToCategory(504), 'timeout');
  } finally {
    if (prevKey === undefined) delete process.env.SARVAM_API_KEY;
    else process.env.SARVAM_API_KEY = prevKey;
  }
});
