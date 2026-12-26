import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_AUDIO_MIMES,
  detectAudioFormatByMagicBytes,
  MAX_AUDIO_BYTES,
  MAX_AUDIO_DURATION_SECONDS,
  sanitizeUploadFilename,
  validateAudioUpload,
} from '../src/lib/audioValidation.ts';
import { sanitizeReminderTime, sanitizeSlots, sanitizeSubtasks } from '../src/lib/validation.ts';
import {
  getValidatedSarvamEndpoint,
  isTrustedSarvamUrl,
  parseAndValidateSarvamUrl,
  SARVAM_ALLOWED_HOSTNAME,
  SARVAM_ENDPOINTS,
} from '../src/lib/sarvamConfig.ts';

function padBytes(header: number[], total = 256): Uint8Array {
  const buf = new Uint8Array(total);
  buf.set(header, 0);
  return buf;
}

// ---------- 1. Audio Upload Security Validation ----------

test('audio upload validation rejects empty, tiny, oversized, and over-duration clips', () => {
  assert.equal(validateAudioUpload({ bytes: null, mimetype: 'audio/webm' }).ok, false);

  const tooSmall = validateAudioUpload({ bytes: padBytes([0x1a, 0x45, 0xdf, 0xa3], 16), mimetype: 'audio/webm' });
  assert.equal(tooSmall.ok, false);
  if (!tooSmall.ok) assert.equal(tooSmall.status, 400);

  const tooLargeBytes = new Uint8Array(MAX_AUDIO_BYTES + 1);
  tooLargeBytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  const tooLarge = validateAudioUpload({ bytes: tooLargeBytes, mimetype: 'audio/webm' });
  assert.equal(tooLarge.ok, false);
  if (!tooLarge.ok) {
    assert.equal(tooLarge.status, 413);
    assert.equal(tooLarge.code, 'AUDIO_TOO_LARGE');
  }

  const validWebm = padBytes([0x1a, 0x45, 0xdf, 0xa3], 512);
  const tooLong = validateAudioUpload({
    bytes: validWebm,
    mimetype: 'audio/webm',
    durationSeconds: MAX_AUDIO_DURATION_SECONDS + 1,
  });
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.code, 'AUDIO_TOO_LONG');

  const badDuration = validateAudioUpload({ bytes: validWebm, mimetype: 'audio/webm', durationSeconds: -3 });
  assert.equal(badDuration.ok, false);
});

test('audio upload validation blocks unsupported MIME types and spoofed non-audio content', () => {
  assert.equal(ALLOWED_AUDIO_MIMES.has('application/octet-stream'), false);
  assert.equal(ALLOWED_AUDIO_MIMES.has('text/html'), false);

  const validWebm = padBytes([0x1a, 0x45, 0xdf, 0xa3], 512);
  const badMime = validateAudioUpload({ bytes: validWebm, mimetype: 'application/octet-stream' });
  assert.equal(badMime.ok, false);
  if (!badMime.ok) assert.equal(badMime.status, 415);

  // Text payload pretending to be audio/webm must fail magic-byte check
  const fakePayload = new TextEncoder().encode('<script>alert("xss")</script>'.repeat(10));
  const spoofed = validateAudioUpload({ bytes: fakePayload, mimetype: 'audio/webm' });
  assert.equal(spoofed.ok, false);
  if (!spoofed.ok) {
    assert.equal(spoofed.status, 415);
    assert.equal(spoofed.code, 'INVALID_AUDIO_CONTENT');
  }

  // Valid formats pass magic-byte detection
  assert.equal(detectAudioFormatByMagicBytes(padBytes([0x1a, 0x45, 0xdf, 0xa3])), 'webm');
  assert.equal(
    detectAudioFormatByMagicBytes(padBytes([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45])),
    'wav'
  );
  assert.equal(detectAudioFormatByMagicBytes(padBytes([0x4f, 0x67, 0x67, 0x53])), 'ogg');
  assert.equal(detectAudioFormatByMagicBytes(padBytes([0x49, 0x44, 0x33])), 'mp3');
  assert.equal(detectAudioFormatByMagicBytes(padBytes([0x66, 0x4c, 0x61, 0x43])), 'flac');
  assert.equal(detectAudioFormatByMagicBytes(padBytes([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])), 'mp4');

  const okUpload = validateAudioUpload({ bytes: validWebm, mimetype: 'audio/webm;codecs=opus', durationSeconds: 12 });
  assert.equal(okUpload.ok, true);
});

test('sanitizeUploadFilename strips path traversal and unsafe characters', () => {
  assert.equal(sanitizeUploadFilename('../../etc/passwd', 'webm'), 'passwd');
  assert.equal(sanitizeUploadFilename('..\\..\\evil file?.wav', 'wav'), 'evil_file_.wav');
  assert.equal(sanitizeUploadFilename(undefined, 'mp3'), 'recording.mp3');
});

// ---------- 2. Data Sanitization Alignment ----------

test('sanitizeReminderTime, sanitizeSubtasks, and sanitizeSlots match Firestore rule invariants', () => {
  assert.equal(sanitizeReminderTime('2026-12-25T09:30'), '2026-12-25T09:30');
  assert.equal(sanitizeReminderTime('2026-12-25 09:30'), '2026-12-25T09:30');
  assert.equal(sanitizeReminderTime('2026-12-25T09:30:00Z'), '2026-12-25T09:30:00Z');
  assert.equal(sanitizeReminderTime('tomorrow at noon'), '');
  assert.equal(sanitizeReminderTime('javascript:alert(1)'), '');

  const rawSubtasks = Array.from({ length: 40 }, (_, i) => ({
    id: `bad id/${i}`,
    title: i === 2 ? '   ' : `Step ${i + 1}`.padEnd(250, 'x'),
    completed: i % 2 === 0,
  }));
  const cleanSubtasks = sanitizeSubtasks(rawSubtasks);
  assert.equal(cleanSubtasks.length, 25);
  for (const st of cleanSubtasks) {
    assert.match(st.id, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.ok(st.title.length >= 1 && st.title.length <= 200);
  }

  const cleanSlots = sanitizeSlots([
    {
      id: 'slot/bad 1',
      title: 'Inverted slot',
      type: 'task',
      priority: 'high',
      estimatedMinutes: 999,
      scheduledStart: '15:00',
      scheduledEnd: '14:00',
      steps: Array.from({ length: 20 }, (_, i) => `step ${i}`),
    },
  ]);
  assert.equal(cleanSlots.length, 1);
  assert.match(cleanSlots[0].id, /^[a-zA-Z0-9_-]{1,64}$/);
  assert.ok(cleanSlots[0].scheduledEnd > cleanSlots[0].scheduledStart);
  assert.equal(cleanSlots[0].estimatedMinutes, 600);
  assert.equal(cleanSlots[0].steps.length, 12);
});

// ---------- 3. Static Firestore Rules & Logging Audit ----------

test('firestore.rules validates all 25 subtask elements, preserves isolation, and blocks shadow/format attacks', () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
  assert.ok(rules.includes('allow read, write: if false;'), 'Missing global deny-all');
  assert.ok(rules.includes('request.auth.token.email_verified == true'), 'Missing email_verified gate');
  assert.ok(rules.includes("data.photoURL == '' || data.photoURL.matches('^https://.*')"), 'Missing https photoURL check');
  assert.ok(rules.includes('data.availableEnd > data.availableStart'), 'Missing plan window ordering check');
  assert.ok(rules.includes('slot.scheduledEnd > slot.scheduledStart'), 'Missing slot ordering check');
  assert.ok(rules.includes("'reminderStatus'"), 'Missing reminderStatus allowlist');

  // Verify every single subtask index 0..24 is explicitly guarded in firestore.rules
  for (let i = 0; i < 25; i++) {
    assert.ok(
      rules.includes(`(list.size() <= ${i} || isValidSubtaskItem(list[${i}]))`),
      `Missing subtask validation guard for index ${i}`
    );
  }
});

test('source files do not log raw user emails or leak SARVAM_API_KEY to client code', () => {
  const firebaseLib = fs.readFileSync(path.resolve('src/lib/firebase.ts'), 'utf-8');
  assert.ok(!firebaseLib.includes('email: auth.currentUser?.email'), 'firebase.ts should not log user email');
  assert.ok(!firebaseLib.includes('provider.email'), 'firebase.ts should not log provider email');

  const srcFiles = fs.readdirSync(path.resolve('src'), { recursive: true }) as string[];
  for (const rel of srcFiles) {
    const full = path.resolve('src', rel);
    if (!fs.statSync(full).isFile()) continue;
    if (!/\.(ts|tsx)$/.test(rel)) continue;
    const content = fs.readFileSync(full, 'utf-8');
    assert.ok(!content.includes('process.env.SARVAM_API_KEY'), `Client file references process.env.SARVAM_API_KEY: ${rel}`);
    assert.ok(!content.includes('VITE_SARVAM'), `Client file references VITE_SARVAM: ${rel}`);
    assert.ok(!content.includes('api-subscription-key'), `Client file references api-subscription-key header: ${rel}`);
  }
});

test('.gitignore excludes env and private credential files while keeping firebase-applet-config.json unignored', () => {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf-8');
  for (const entry of [
    '.env',
    '.env.local',
    '.env.production.local',
    '!.env.example',
    '*service-account*.json',
    '*firebase-adminsdk*.json',
    '*.pem',
    '*.key',
  ]) {
    assert.ok(gitignore.includes(entry), `.gitignore is missing required entry: ${entry}`);
  }
  assert.ok(
    !gitignore.split(/\r?\n/).some((line) => line.trim() === 'firebase-applet-config.json'),
    'firebase-applet-config.json must not be ignored in .gitignore'
  );
});

// ---------- 4. Outbound URL & Provider Validation ----------

test('Sarvam endpoint validator accepts only official HTTPS api.sarvam.ai endpoints', () => {
  for (const endpointUrl of Object.values(SARVAM_ENDPOINTS)) {
    const parsed = parseAndValidateSarvamUrl(endpointUrl);
    assert.equal(parsed.protocol, 'https:');
    assert.equal(parsed.hostname, SARVAM_ALLOWED_HOSTNAME);
    assert.equal(parsed.port, '');
    assert.equal(parsed.username, '');
    assert.equal(parsed.password, '');
    assert.equal(isTrustedSarvamUrl(endpointUrl), true);
  }

  assert.equal(getValidatedSarvamEndpoint('chatCompletions'), 'https://api.sarvam.ai/v2/chat/completions');
  assert.equal(getValidatedSarvamEndpoint('speechToText'), 'https://api.sarvam.ai/speech-to-text');
  assert.equal(getValidatedSarvamEndpoint('textToSpeech'), 'https://api.sarvam.ai/text-to-speech');
});

test('Sarvam endpoint validator rejects insecure, spoofed, credentialed, wrong-port, and unexpected URLs', () => {
  const rejectedUrls = [
    // Non-HTTPS protocol
    'http://api.sarvam.ai/v2/chat/completions',
    'javascript:alert(1)',
    'file:///etc/passwd',
    // Wrong hostname (including Gemini Developer API and IP literals)
    'https://generativelanguage.googleapis.com/v1/models',
    'https://evil.example/v2/chat/completions',
    'https://127.0.0.1/v2/chat/completions',
    'https://[::1]/v2/chat/completions',
    // Hostname containing api.sarvam.ai as part of another domain or backslash confusion
    'https://api.sarvam.ai.evil.example/v2/chat/completions',
    'https://evil-api.sarvam.ai/v2/chat/completions',
    'https://sub.api.sarvam.ai/speech-to-text',
    'https://api.sarvam.ai\\@evil.example/v2/chat/completions',
    'https://evil.example/?next=https://api.sarvam.ai/v2/chat/completions',
    // Embedded credentials
    'https://user:pass@api.sarvam.ai/v2/chat/completions',
    'https://api.sarvam.ai@evil.example/v2/chat/completions',
    'https://token@api.sarvam.ai/speech-to-text',
    // Unexpected ports
    'https://api.sarvam.ai:8443/v2/chat/completions',
    'https://api.sarvam.ai:8080/speech-to-text',
    'https://api.sarvam.ai:80/text-to-speech',
    // Unexpected paths, traversal, query strings, fragments, whitespace, and malformed input
    'https://api.sarvam.ai/admin',
    'https://api.sarvam.ai/v2/chat/completions/../admin',
    'https://api.sarvam.ai/v2/chat/completions?debug=1',
    'https://api.sarvam.ai/speech-to-text#section',
    ' https://api.sarvam.ai/v2/chat/completions ',
    'not-a-valid-url',
    '',
  ];

  for (const candidate of rejectedUrls) {
    assert.equal(isTrustedSarvamUrl(candidate), false, `Expected URL to be rejected: ${candidate}`);
    assert.throws(() => parseAndValidateSarvamUrl(candidate), `Expected validator to throw for: ${candidate}`);
  }

  // Case-insensitive hostnames normalize via the built-in URL parser
  const normalized = parseAndValidateSarvamUrl('https://API.SARVAM.AI/v2/chat/completions');
  assert.equal(normalized.hostname, SARVAM_ALLOWED_HOSTNAME);
  assert.equal(normalized.href, 'https://api.sarvam.ai/v2/chat/completions');
});

test('server outbound requests use only validated Sarvam endpoints and app avoids Gemini Developer API', () => {
  const disallowedHostnames = new Set([
    'generativelanguage.googleapis.com',
    'aiplatform.googleapis.com',
  ]);

  const urlLiteralPattern = /https?:\/\/[^\s'"`<>),;]+/g;
  const filesToCheck: string[] = [path.resolve('server.ts'), path.resolve('package.json')];
  const srcFiles = fs.readdirSync(path.resolve('src'), { recursive: true }) as string[];
  for (const rel of srcFiles) {
    const full = path.resolve('src', rel);
    if (fs.statSync(full).isFile() && /\.(ts|tsx)$/.test(rel)) {
      filesToCheck.push(full);
    }
  }

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, 'utf-8');
    assert.ok(!content.includes('GEMINI_API_KEY'), `Unexpected GEMINI_API_KEY reference in ${filePath}`);
    assert.ok(!content.includes('@google/genai'), `Unexpected @google/genai reference in ${filePath}`);

    const matches = content.match(urlLiteralPattern) || [];
    for (const raw of matches) {
      let parsed: URL;
      try {
        parsed = new URL(raw);
      } catch {
        // Ignore template fragments such as http://localhost:${port}
        continue;
      }
      assert.equal(
        disallowedHostnames.has(parsed.hostname),
        false,
        `Disallowed external AI hostname "${parsed.hostname}" found in ${filePath}`
      );
      if (filePath === path.resolve('server.ts') && parsed.hostname !== 'localhost') {
        assert.equal(
          isTrustedSarvamUrl(parsed.href),
          true,
          `Unexpected outbound URL in server.ts: ${parsed.href}`
        );
      }
    }
  }

  const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf-8');
  const directFetchCalls = serverSrc.match(/\bfetch\s*\(/g) || [];
  assert.equal(
    directFetchCalls.length,
    1,
    'server.ts should issue outbound HTTP requests exclusively through the fetchSarvam wrapper'
  );
  assert.ok(
    serverSrc.includes('fetch(endpointUrl,'),
    'The single fetch call in server.ts must use the validated endpointUrl from getValidatedSarvamEndpoint'
  );

  const keyHeaderMatches = serverSrc.match(/api-subscription-key/g) || [];
  assert.equal(
    keyHeaderMatches.length,
    1,
    'server.ts must attach the Sarvam API subscription key only inside fetchSarvam'
  );

  const fetchSarvamCalls = [...serverSrc.matchAll(/\bfetchSarvam\(\s*'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(
    fetchSarvamCalls.sort(),
    ['chatCompletions', 'speechToText', 'textToSpeech'],
    'fetchSarvam must only be invoked with the fixed official endpoint keys'
  );
});

test('modular server/sarvam files avoid Gemini, VITE_ secret prefixes, deprecated Doc AI paths, and raw key logging', () => {
  const sarvamDir = path.resolve('server/sarvam');
  const entries = fs.readdirSync(sarvamDir, { recursive: true }) as string[];
  const tsFiles = entries.filter((rel) => {
    const full = path.resolve(sarvamDir, rel);
    return fs.statSync(full).isFile() && rel.endsWith('.ts');
  });
  assert.ok(tsFiles.length >= 10, 'Expected modular server/sarvam service and core files');

  for (const rel of tsFiles) {
    const content = fs.readFileSync(path.resolve(sarvamDir, rel), 'utf-8');
    assert.ok(!content.includes('GEMINI_API_KEY'), `Unexpected GEMINI_API_KEY in server/sarvam/${rel}`);
    assert.ok(!content.includes('@google/genai'), `Unexpected @google/genai in server/sarvam/${rel}`);
    assert.ok(!content.includes('VITE_SARVAM'), `Unexpected VITE_SARVAM prefix in server/sarvam/${rel}`);
    assert.ok(
      !content.includes('/doc-digitization/job/v1'),
      `Deprecated Doc AI endpoint found in server/sarvam/${rel}`
    );
    assert.ok(
      !/console\.(log|error|warn)\([^)]*apiKey/.test(content),
      `Potential API key logging found in server/sarvam/${rel}`
    );
  }
});
