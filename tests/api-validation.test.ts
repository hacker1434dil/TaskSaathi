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
  '/api/ai/extract-missions',
  '/api/ai/mission-briefing',
  '/api/voice/speak',
  '/api/voice/transcribe',
  '/api/voice/dictate',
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

test('server.ts wires express-rate-limit before requireAuth on all 8 API routes, protects SPA fallback, preserves per-UID limiter, and hardens trust proxy', () => {
  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  assert.ok(serverSrc.includes("from 'express-rate-limit'"), 'Must import express-rate-limit');
  assert.ok(serverSrc.includes("standardHeaders: 'draft-7'"), 'Must enable standard RateLimit headers');
  assert.ok(serverSrc.includes('legacyHeaders: false'), 'Must disable legacy X-RateLimit headers');
  assert.ok(
    serverSrc.includes("parseTrustProxySetting(process.env.TRUST_PROXY)"),
    'Must use hardened trust proxy parser instead of permissive boolean true'
  );
  assert.ok(serverSrc.includes('function checkRateLimit(uid: string)'), 'Must preserve per-UID sliding-window limiter');
  assert.ok(serverSrc.includes('checkRateLimit(decoded.uid)'), 'Must keep per-UID check inside requireAuth');

  const aiRoutes = [
    '/api/ai/plan',
    '/api/ai/breakdown',
    '/api/ai/coach',
    '/api/ai/interpret-command',
    '/api/ai/assistant',
    '/api/ai/weekly-summary',
  ];
  for (const route of aiRoutes) {
    assert.ok(
      serverSrc.includes(`app.post('${route}', aiIpRateLimiter, requireAuth,`),
      `Expected aiIpRateLimiter before requireAuth on ${route}`
    );
  }

  assert.ok(
    /app\.post\(\s*'\/api\/voice\/transcribe',\s*voiceIpRateLimiter,\s*requireAuth,/.test(serverSrc),
    'Expected voiceIpRateLimiter before requireAuth on /api/voice/transcribe'
  );
  assert.ok(
    serverSrc.includes("app.post('/api/voice/speak', voiceIpRateLimiter, requireAuth,"),
    'Expected voiceIpRateLimiter before requireAuth on /api/voice/speak'
  );
  assert.ok(
    serverSrc.includes("app.get('*', spaRateLimiter,"),
    'Expected spaRateLimiter on production SPA fallback route'
  );

  // Confirm static assets middleware precedes the SPA fallback limiter
  const staticIdx = serverSrc.indexOf('app.use(express.static(distPath));');
  const spaIdx = serverSrc.indexOf("app.get('*', spaRateLimiter,");
  assert.ok(staticIdx !== -1 && spaIdx !== -1 && staticIdx < spaIdx, 'express.static must run before spaRateLimiter fallback');
});

test('all protected AI and voice routes emit RateLimit headers on normal requests', async () => {
  for (const endpoint of PROTECTED_ENDPOINTS) {
    const res = await fetch(`${BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 401);
    assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${endpoint}`);
    assert.ok(res.headers.get('ratelimit-policy'), `Missing RateLimit-Policy header on ${endpoint}`);
  }
});

test('isolated production server enforces IP limits before auth, emits 429 + Retry-After, limits SPA fallback, and exempts static assets', async () => {
  const { spawn } = await import('node:child_process');
  const net = await import('node:net');

  const getFreePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        srv.close(() => {
          if (addr && typeof addr === 'object') resolve(addr.port);
          else reject(new Error('Could not allocate free port'));
        });
      });
      srv.on('error', reject);
    });

  const testPort = await getFreePort();
  const testBase = `http://127.0.0.1:${testPort}`;

  const child = spawn(process.execPath, ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(testPort),
      TRUST_PROXY: 'false',
      AI_RATE_LIMIT_WINDOW_MS: '60000',
      AI_IP_RATE_LIMIT_MAX: '3',
      VOICE_RATE_LIMIT_WINDOW_MS: '60000',
      VOICE_IP_RATE_LIMIT_MAX: '2',
      SPA_RATE_LIMIT_WINDOW_MS: '60000',
      SPA_IP_RATE_LIMIT_MAX: '2',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const waitForReady = async (): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${testBase}/api/health`);
        if (res.ok) return;
      } catch {
        // retry until listening
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Isolated production test server failed to start within 10s');
  };

  try {
    await waitForReady();

    // 1. AI routes allow 3 requests, then return 429 BEFORE auth verification (even with fake Bearer token)
    const aiEndpoints = [
      '/api/ai/plan',
      '/api/ai/breakdown',
      '/api/ai/coach',
    ];
    for (const endpoint of aiEndpoints) {
      const res = await fetch(`${testBase}${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer fake-token-should-still-reach-auth-under-limit',
          'Content-Type': 'application/json',
        },
        body: '{}',
      });
      assert.equal(res.status, 401, `Expected 401 under IP limit for ${endpoint}`);
      assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${endpoint}`);
    }

    const aiBlocked = await fetch(`${testBase}/api/ai/assistant`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fake-token-must-be-blocked-before-verify',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(aiBlocked.status, 429, '4th AI request must return 429');
    assert.ok(Number(aiBlocked.headers.get('retry-after')) >= 1, '429 must include positive Retry-After header');
    const aiBody = (await aiBlocked.json()) as { error?: string; message?: string; retryAfterSec?: number };
    assert.equal(aiBody.error, 'RATE_LIMITED');
    assert.ok(typeof aiBody.retryAfterSec === 'number' && aiBody.retryAfterSec >= 1);

    // 2. Voice routes have an independent IP bucket (limit 2)
    for (const endpoint of ['/api/voice/transcribe', '/api/voice/speak']) {
      const res = await fetch(`${testBase}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(res.status, 401, `Expected 401 under voice IP limit for ${endpoint}`);
      assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${endpoint}`);
    }

    const voiceBlocked = await fetch(`${testBase}/api/voice/speak`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer fake-token-must-be-blocked-before-verify',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(voiceBlocked.status, 429, '3rd voice request must return 429');
    assert.ok(Number(voiceBlocked.headers.get('retry-after')) >= 1, 'Voice 429 must include Retry-After header');
    const voiceBody = (await voiceBlocked.json()) as { error?: string };
    assert.equal(voiceBody.error, 'RATE_LIMITED');

    // 3. Health endpoint remains unrestricted
    const healthRes = await fetch(`${testBase}/api/health`);
    assert.equal(healthRes.status, 200);

    // 4. Production SPA fallback route is rate-limited (limit 2)
    const spa1 = await fetch(`${testBase}/planner`);
    assert.equal(spa1.status, 200);
    assert.ok(spa1.headers.get('ratelimit'), 'SPA fallback should emit RateLimit header');
    const spa2 = await fetch(`${testBase}/focus`);
    assert.equal(spa2.status, 200);
    const spa3 = await fetch(`${testBase}/insights`);
    assert.equal(spa3.status, 429, '3rd SPA fallback request must return 429');
    assert.ok(Number(spa3.headers.get('retry-after')) >= 1, 'SPA 429 must include Retry-After header');
    const spaBody = (await spa3.json()) as { error?: string };
    assert.equal(spaBody.error, 'RATE_LIMITED');

    // 5. Static assets are served by express.static before spaRateLimiter and remain unrestricted
    const staticAsset = await fetch(`${testBase}/favicon.ico`);
    assert.equal(staticAsset.status, 200, 'Static asset must remain accessible when SPA fallback is rate-limited');
    assert.equal(staticAsset.headers.get('ratelimit'), null, 'Static asset should not be throttled by spaRateLimiter');
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});

test('trust proxy hop setting ignores spoofed leading X-Forwarded-For IP prefixes', async () => {
  const { spawn } = await import('node:child_process');
  const net = await import('node:net');

  const getFreePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        srv.close(() => {
          if (addr && typeof addr === 'object') resolve(addr.port);
          else reject(new Error('Could not allocate free port'));
        });
      });
      srv.on('error', reject);
    });

  const testPort = await getFreePort();
  const testBase = `http://127.0.0.1:${testPort}`;

  const child = spawn(process.execPath, ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(testPort),
      TRUST_PROXY: '1',
      AI_IP_RATE_LIMIT_MAX: '2',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const waitForReady = async (): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${testBase}/api/health`);
        if (res.ok) return;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Trust proxy test server failed to start');
  };

  try {
    await waitForReady();
    // Spoofing different leading IPs while the rightmost proxy-appended IP stays 203.0.113.10
    const r1 = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1, 203.0.113.10' },
      body: '{}',
    });
    assert.equal(r1.status, 401);

    const r2 = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2, 203.0.113.10' },
      body: '{}',
    });
    assert.equal(r2.status, 401);

    const r3 = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.3, 203.0.113.10' },
      body: '{}',
    });
    assert.equal(r3.status, 429, 'Changing spoofed leading X-Forwarded-For prefix must not bypass IP limit');
    assert.equal(r3.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit-* headers must remain disabled');

    // A distinct client IP is unaffected by the blocked IP
    const otherIp = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.20' },
      body: '{}',
    });
    assert.equal(otherIp.status, 401, 'Independent IP must not be blocked by another IP quota');
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});

test('unauthenticated empty Bearer, Basic auth, and multipart voice upload are rejected with 401', async () => {
  const emptyBearer = await fetch(`${BASE_URL}/api/ai/plan`, {
    method: 'POST',
    headers: { Authorization: 'Bearer ', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(emptyBearer.status, 401);
  assert.equal(((await emptyBearer.json()) as { error?: string }).error, 'UNAUTHORIZED');

  const basicAuth = await fetch(`${BASE_URL}/api/ai/coach`, {
    method: 'POST',
    headers: { Authorization: 'Basic dXNlcjpwYXNz', 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(basicAuth.status, 401);
  assert.equal(((await basicAuth.json()) as { error?: string }).error, 'UNAUTHORIZED');

  const form = new FormData();
  const fakeWav = new Uint8Array(256);
  fakeWav.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], 0);
  form.append('file', new Blob([fakeWav], { type: 'audio/wav' }), 'clip.wav');
  const voiceRes = await fetch(`${BASE_URL}/api/voice/transcribe`, {
    method: 'POST',
    body: form,
  });
  assert.equal(voiceRes.status, 401);
  assert.equal(((await voiceRes.json()) as { error?: string }).error, 'UNAUTHORIZED');
  assert.ok(voiceRes.headers.get('ratelimit'), 'Voice multipart route must still emit RateLimit header');
  assert.equal(voiceRes.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit-* headers must remain disabled');
});

test('unsafe TRUST_PROXY=true falls back safely to 1 trusted proxy hop and warns', async () => {
  const { spawn } = await import('node:child_process');
  const net = await import('node:net');

  const getFreePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const srv = net.createServer();
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        srv.close(() => {
          if (addr && typeof addr === 'object') resolve(addr.port);
          else reject(new Error('Could not allocate free port'));
        });
      });
      srv.on('error', reject);
    });

  const testPort = await getFreePort();
  const testBase = `http://127.0.0.1:${testPort}`;
  let stderr = '';

  const child = spawn(process.execPath, ['server.ts'], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(testPort),
      TRUST_PROXY: 'true',
      AI_IP_RATE_LIMIT_MAX: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf-8');
  });

  const waitForReady = async (): Promise<void> => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${testBase}/api/health`);
        if (res.ok) return;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('TRUST_PROXY=true test server failed to start');
  };

  try {
    await waitForReady();
    const first = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1, 203.0.113.50' },
      body: '{}',
    });
    assert.equal(first.status, 401);

    const second = await fetch(`${testBase}/api/ai/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.99, 203.0.113.50' },
      body: '{}',
    });
    assert.equal(second.status, 429, 'Unsafe TRUST_PROXY=true must not allow spoofed prefix bypass');
    const retryAfter = Number(second.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60);
    assert.ok(stderr.includes('Unsafe or invalid TRUST_PROXY'), 'Server must warn when TRUST_PROXY=true is provided');
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve();
      }, 3000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});

test('all Sarvam ecosystem integration routes reject unauthenticated calls with 401 and emit RateLimit headers', async () => {
  const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'GET', path: '/api/integrations/sarvam/registry' },
    { method: 'GET', path: '/api/integrations/sarvam/health' },
    { method: 'GET', path: '/api/integrations/sarvam/language-report' },
    { method: 'POST', path: '/api/integrations/sarvam/verify/chat_105b' },
    { method: 'POST', path: '/api/integrations/sarvam/embeddings' },
    { method: 'POST', path: '/api/integrations/sarvam/decisions' },
    { method: 'POST', path: '/api/integrations/sarvam/dictate' },
    { method: 'POST', path: '/api/integrations/sarvam/translate' },
    { method: 'POST', path: '/api/integrations/sarvam/doc-ai/jobs' },
    { method: 'GET', path: '/api/integrations/sarvam/doc-ai/jobs/job_test123/status' },
    { method: 'GET', path: '/api/integrations/sarvam/doc-ai/jobs/job_test123/results' },
    { method: 'GET', path: '/api/integrations/sarvam/voice-agents/status' },
    { method: 'POST', path: '/api/integrations/sarvam/dubbing/jobs' },
    { method: 'POST', path: '/api/integrations/sarvam/dubbing/jobs/dub_test123/start' },
    { method: 'GET', path: '/api/integrations/sarvam/dubbing/jobs/dub_test123/status' },
    { method: 'GET', path: '/api/integrations/sarvam/dubbing/jobs/dub_test123/exports' },
    { method: 'GET', path: '/api/integrations/sarvam/managed-agents' },
    { method: 'GET', path: '/api/integrations/sarvam/managed-agents/conversations' },
  ];

  for (const route of routes) {
    const res = await fetch(`${BASE_URL}${route.path}`, {
      method: route.method,
      headers: route.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: route.method === 'POST' ? '{}' : undefined,
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${route.method} ${route.path}`);
    assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${route.method} ${route.path}`);
    assert.equal(res.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit headers must stay disabled');
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'UNAUTHORIZED');
  }
});

test('all Document-to-Mission Intelligence routes reject unauthenticated calls with 401 and emit RateLimit headers', async () => {
  const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'POST', path: '/api/doc-intelligence/upload' },
    { method: 'GET', path: '/api/doc-intelligence/jobs/job_test123/status' },
    { method: 'POST', path: '/api/doc-intelligence/jobs/job_test123/extract' },
    { method: 'POST', path: '/api/doc-intelligence/extract-text' },
    { method: 'POST', path: '/api/doc-intelligence/embeddings' },
    { method: 'POST', path: '/api/doc-intelligence/search' },
    { method: 'POST', path: '/api/doc-intelligence/prism-evaluate' },
    { method: 'POST', path: '/api/doc-intelligence/generate-plan' },
  ];

  for (const route of routes) {
    const res = await fetch(`${BASE_URL}${route.path}`, {
      method: route.method,
      headers: route.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: route.method === 'POST' ? '{}' : undefined,
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${route.method} ${route.path}`);
    assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${route.method} ${route.path}`);
    assert.equal(res.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit headers must stay disabled');
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'UNAUTHORIZED');
  }
});

test('all Talk Mode, Safe Tools, and Mission Operator routes reject unauthenticated calls with 401 and emit RateLimit headers', async () => {
  const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'GET', path: '/api/agents/voice/status' },
    { method: 'GET', path: '/api/agents/voice/runtime/orgs/org_1/workspaces/ws_1/apps/app_1/url' },
    { method: 'GET', path: '/api/agents/tools' },
    { method: 'POST', path: '/api/agents/tools/execute' },
    { method: 'GET', path: '/api/agents/proposals' },
    { method: 'POST', path: '/api/agents/proposals/prop_123/resolve' },
    { method: 'GET', path: '/api/agents/operator/status' },
    { method: 'GET', path: '/api/agents/operator/sessions' },
    { method: 'POST', path: '/api/agents/operator/sessions' },
    { method: 'GET', path: '/api/agents/operator/sessions/conv_123' },
    { method: 'POST', path: '/api/agents/operator/sessions/conv_123/turns' },
    { method: 'POST', path: '/api/agents/operator/approvals/appr_123' },
    { method: 'GET', path: '/api/agents/operator/schedules' },
    { method: 'POST', path: '/api/agents/operator/schedules' },
    { method: 'POST', path: '/api/agents/operator/schedules/cron_123/trigger' },
  ];

  for (const route of routes) {
    const res = await fetch(`${BASE_URL}${route.path}`, {
      method: route.method,
      headers: route.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: route.method === 'POST' ? '{}' : undefined,
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${route.method} ${route.path}`);
    assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${route.method} ${route.path}`);
    assert.equal(res.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit headers must stay disabled');
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'UNAUTHORIZED');
  }
});

test('all Study Capsule & Dubbing Studio routes reject unauthenticated calls with 401 and emit RateLimit headers', async () => {
  const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [
    { method: 'POST', path: '/api/studio/capsules/script' },
    { method: 'POST', path: '/api/studio/capsules/audio' },
    { method: 'POST', path: '/api/studio/dubbing/jobs' },
    { method: 'POST', path: '/api/studio/dubbing/jobs/dub_123/upload' },
    { method: 'POST', path: '/api/studio/dubbing/jobs/dub_123/start' },
    { method: 'GET', path: '/api/studio/dubbing/jobs/dub_123/status' },
    { method: 'GET', path: '/api/studio/dubbing/jobs/dub_123/exports' },
  ];

  for (const route of routes) {
    const res = await fetch(`${BASE_URL}${route.path}`, {
      method: route.method,
      headers: route.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: route.method === 'POST' ? '{}' : undefined,
    });
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${route.method} ${route.path}`);
    assert.ok(res.headers.get('ratelimit'), `Missing RateLimit header on ${route.method} ${route.path}`);
    assert.equal(res.headers.get('x-ratelimit-limit'), null, 'Legacy X-RateLimit headers must stay disabled');
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'UNAUTHORIZED');
  }
});


