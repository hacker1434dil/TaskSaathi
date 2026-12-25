import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const BASE_URL = process.env.QA_BASE_URL || 'http://127.0.0.1:3000';

const PROTECTED_ENDPOINTS = [
  '/api/ai/plan',
  '/api/ai/breakdown',
  '/api/ai/coach',
  '/api/ai/interpret-command',
  '/api/ai/assistant',
  '/api/ai/weekly-summary',
  '/api/voice/speak',
  '/api/voice/transcribe',
];

test('GET /api/health returns security headers and never exposes secrets', async () => {
  const res = await fetch(`${BASE_URL}/api/health`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('x-dns-prefetch-control'), 'off');
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  assert.equal(res.headers.get('permissions-policy'), 'camera=(), geolocation=(), microphone=(self)');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('pragma'), 'no-cache');
  assert.equal(res.headers.get('x-powered-by'), null);

  const rawText = await res.text();
  assert.ok(!rawText.includes('SARVAM_API_KEY'));
  assert.ok(!rawText.includes('api-subscription-key'));
  const data = JSON.parse(rawText) as {
    status: string;
    sarvamConfigured: boolean;
    firebaseConfigPresent: boolean;
    firebaseAuthVerifierReady: boolean;
    models: { llm: string; stt: string; tts: string };
  };
  assert.equal(data.status, 'ok');
  assert.equal(typeof data.sarvamConfigured, 'boolean');
  assert.equal(data.models.llm, 'sarvam-105b');
  assert.equal(data.models.stt, 'saaras:v4');
  assert.equal(data.models.tts, 'bulbul:v4-flash');
});

test('all protected AI and voice routes reject unauthenticated requests with 401', async () => {
  for (const endpoint of PROTECTED_ENDPOINTS) {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated POST ${endpoint}`);
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'UNAUTHORIZED');
  }
});

test('invalid Bearer token is rejected with 401 INVALID_TOKEN', async () => {
  const res = await fetch(`${BASE_URL}/api/ai/assistant`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer not-a-valid-firebase-jwt',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ question: 'What should I work on?' }),
  });
  assert.equal(res.status, 401);
  const body = (await res.json()) as { error?: string };
  assert.equal(body.error, 'INVALID_TOKEN');
});

test('malformed JSON returns 400, unknown API returns 404, and cross-origin preflight has no wildcard CORS', async () => {
  const badJson = await fetch(`${BASE_URL}/api/ai/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad-json',
  });
  assert.equal(badJson.status, 400);
  const badJsonBody = (await badJson.json()) as { error?: string };
  assert.equal(badJsonBody.error, 'INVALID_JSON');

  const notFound = await fetch(`${BASE_URL}/api/this-route-does-not-exist`);
  assert.equal(notFound.status, 404);
  const notFoundBody = (await notFound.json()) as { error?: string };
  assert.equal(notFoundBody.error, 'NOT_FOUND');

  const preflight = await fetch(`${BASE_URL}/api/ai/plan`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://untrusted.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.notEqual(preflight.headers.get('access-control-allow-origin'), '*');
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
});

test('QA server and client safeguards are present in source', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes('endMin < startMin + 15'), 'Plan window check should allow exact 15m window');
  assert.ok(serverSrc.includes('input.tasks.find((t) => t.id === parsed.targetTaskId)'), 'Voice command must verify targetTaskId');
  assert.ok(serverSrc.includes('requiresConfirmation: isConsequential ? true'), 'Consequential voice intents must force confirmation');

  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf-8');
  assert.ok(appSrc.includes('BATCH_CHUNK = 450'), 'Focus history deletion must chunk batches below 500 writes');
  assert.ok(appSrc.includes('setPreferences(previous)'), 'Preferences update must rollback on Firestore error');
  assert.ok(appSrc.includes('pendingAudioDuration'), 'Dashboard voice capture must forward duration to VoiceView');
  assert.ok(appSrc.includes('sanitizeDateKey(proposed.dueDate)'), 'Voice-added task dueDate must be sanitized');
});
