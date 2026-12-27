import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DUBBING_API_FORMATS,
  DUBBING_TARGET_LANGUAGES,
  MAX_STUDIO_MEDIA_BYTES,
  validateDubbingMediaUpload,
} from '../src/lib/mediaValidation.ts';
import {
  buildDubbingJobPayload,
  assertDubbingJobOwnership,
  clearDubbingRegistryForTests,
  normalizeDubbingExports,
  normalizeDubbingLiveStatus,
  registerOwnedDubbingJob,
} from '../server/sarvam/services/dubbingService.ts';
import {
  computeVerifiedWeeklyStats,
  generateStudyCapsuleScript,
  mergeWavBase64Segments,
  splitTextIntoSpeechChunks,
} from '../server/sarvam/services/studioService.ts';
import { todayDateKey } from '../src/lib/dates.ts';

test('computeVerifiedWeeklyStats returns exact user totals and never fabricates empty stats', () => {
  const empty = computeVerifiedWeeklyStats({
    tasks: [],
    focusSessions: [],
    documentsCount: 0,
  });
  assert.equal(empty.hasRealActivity, false);
  assert.equal(empty.missionsCompletedThisWeek, 0);
  assert.equal(empty.focusMinutesThisWeek, 0);
  assert.equal(empty.pendingMissionsCount, 0);
  assert.deepEqual(empty.subjectsStudied, []);

  const today = todayDateKey();
  const real = computeVerifiedWeeklyStats({
    tasks: [
      {
        id: 't1',
        title: 'Revise OS Virtual Memory',
        status: 'completed',
        category: 'Study',
        dueDate: today,
        dueTime: '17:00',
        completedDateKey: today,
      },
      {
        id: 't2',
        title: 'Submit DBMS Lab',
        status: 'pending',
        category: 'Work',
        dueDate: '2099-12-31',
        dueTime: '',
        completedDateKey: '',
      },
    ],
    focusSessions: [
      { mode: 'focus', completedMinutes: 25, dateKey: today },
      { mode: 'short_break', completedMinutes: 5, dateKey: today },
      { mode: 'focus', completedMinutes: 15, dateKey: today },
    ],
    documentsCount: 2,
  });

  assert.equal(real.hasRealActivity, true);
  assert.equal(real.missionsCompletedThisWeek, 1);
  assert.equal(real.missionsCompletedTotal, 1);
  assert.equal(real.pendingMissionsCount, 1);
  assert.equal(real.focusMinutesThisWeek, 40);
  assert.equal(real.focusSessionsThisWeek, 2);
  assert.deepEqual(real.subjectsStudied, ['Study']);
  assert.equal(real.documentsIndexedCount, 2);
});

test('generateStudyCapsuleScript rejects weekly_story generation when real activity is empty', async () => {
  const emptyStats = computeVerifiedWeeklyStats({ tasks: [], focusSessions: [], documentsCount: 0 });
  await assert.rejects(
    () =>
      generateStudyCapsuleScript({
        sourceKind: 'weekly_story',
        sourceTitle: 'Weekly Story',
        sourceContext: '',
        language: 'en-IN',
        weeklyStats: emptyStats,
      }),
    (err: unknown) => (err as { code?: string }).code === 'NO_ACTIVITY_DATA'
  );
});

test('validateDubbingMediaUpload validates magic bytes, enforces caps, and rejects spoofed containers', () => {
  // Valid MP4 ftyp header
  const mp4 = new Uint8Array(256);
  mp4.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
  const okMp4 = validateDubbingMediaUpload({
    bytes: mp4,
    mimetype: 'video/mp4',
    filename: 'lecture_clip.mp4',
  });
  assert.equal(okMp4.ok, true);
  if (okMp4.ok) {
    assert.equal(okMp4.format, 'mp4');
    assert.equal(okMp4.mediaType, 'video');
  }

  // Valid WAV RIFF header
  const wav = new Uint8Array(256);
  wav.set([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45], 0);
  const okWav = validateDubbingMediaUpload({
    bytes: wav,
    mimetype: 'audio/wav',
    filename: 'notes.wav',
  });
  assert.equal(okWav.ok, true);
  if (okWav.ok) {
    assert.equal(okWav.format, 'wav');
    assert.equal(okWav.mediaType, 'audio');
  }

  // Valid MP3 ID3 header
  const mp3 = new Uint8Array(256);
  mp3.set([0x49, 0x44, 0x33, 0x03, 0x00], 0);
  const okMp3 = validateDubbingMediaUpload({
    bytes: mp3,
    mimetype: 'audio/mpeg',
    filename: 'podcast.mp3',
  });
  assert.equal(okMp3.ok, true);

  // Spoofed plain text claiming to be MP4
  const textPayload = new TextEncoder().encode('<html>not a video file at all</html>'.repeat(10));
  const spoof = validateDubbingMediaUpload({
    bytes: textPayload,
    mimetype: 'video/mp4',
    filename: 'evil.mp4',
  });
  assert.equal(spoof.ok, false);
  if (!spoof.ok) {
    assert.equal(spoof.code, 'INVALID_MEDIA_CONTENT');
  }

  // Audio MIME paired with AVI video bytes -> MIME mismatch rejected
  const avi = new Uint8Array(256);
  avi.set([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x41, 0x56, 0x49, 0x20], 0);
  const mismatch = validateDubbingMediaUpload({
    bytes: avi,
    mimetype: 'audio/wav',
    filename: 'spoof.wav',
  });
  assert.equal(mismatch.ok, false);

  // Unsupported MIME
  const badMime = validateDubbingMediaUpload({
    bytes: mp4,
    mimetype: 'application/x-msdownload',
    filename: 'app.exe',
  });
  assert.equal(badMime.ok, false);

  assert.ok(DUBBING_API_FORMATS.includes('MP4'));
  assert.ok(DUBBING_API_FORMATS.includes('WAV'));
  assert.equal(DUBBING_TARGET_LANGUAGES.length, 12);
  assert.equal(MAX_STUDIO_MEDIA_BYTES, 50 * 1024 * 1024);
});

test('Dubbing API payload always sets voice_cloning=false, requires rights attestation, and isolates ownership', () => {
  assert.throws(
    () =>
      buildDubbingJobPayload({
        name: 'Unauthorized Dub',
        sourceLanguage: 'en-IN',
        targetLanguages: ['hi-IN'],
        mediaType: 'video',
        rightsAttested: false,
      }),
    (err: unknown) => (err as { code?: string }).code === 'RIGHTS_ATTESTATION_REQUIRED'
  );

  const payload = buildDubbingJobPayload({
    name: 'DBMS Revision Lecture',
    sourceLanguage: 'en-IN',
    targetLanguages: ['hi-IN', 'ta-IN'],
    mediaType: 'video',
    exportOptions: ['video', 'srt'],
    rightsAttested: true,
  });
  assert.equal(payload.voice_cloning, false);
  assert.deepEqual(payload.target_language_codes, ['hi-IN', 'ta-IN']);
  assert.deepEqual(payload.export_options, ['video', 'srt']);

  clearDubbingRegistryForTests();
  registerOwnedDubbingJob({
    jobId: 'dub_owned_1',
    ownerId: 'uid_alice',
    uploadUrl: 'https://storage.googleapis.com/bucket/signed-upload',
    status: 'created',
    rightsAttested: true,
    mediaType: 'video',
    createdAtMs: Date.now(),
  });

  const ownerCheck = assertDubbingJobOwnership('dub_owned_1', 'uid_alice', { requireRegistered: true });
  assert.equal(ownerCheck?.jobId, 'dub_owned_1');

  assert.throws(
    () => assertDubbingJobOwnership('dub_owned_1', 'uid_mallory', { requireRegistered: true }),
    (err: unknown) => (err as { statusCode?: number; code?: string }).statusCode === 403
  );
  clearDubbingRegistryForTests();
});

test('normalizeDubbingExports filters untrusted download URLs and preserves signed Sarvam/GCS links', () => {
  const status = normalizeDubbingLiveStatus('dub_1', {
    data: { status: 'in_progress', progress: 64, current_step: 'Synthesizing audio' },
  });
  assert.equal(status.progress, 64);
  assert.equal(status.currentStep, 'Synthesizing audio');

  const parsed = normalizeDubbingExports({
    data: {
      exports: [
        {
          target_language: 'hi-IN',
          export_type: 'video',
          status: 'completed',
          download_url: 'https://storage.googleapis.com/sarvam-dubbing/out-hi.mp4?sig=abc',
        },
        {
          target_language: 'ta-IN',
          export_type: 'srt',
          status: 'completed',
          download_url: 'https://evil.example/payload.srt',
        },
      ],
    },
  });
  assert.equal(parsed.artifacts.length, 2);
  assert.equal(parsed.artifacts[0].validated, true);
  assert.ok(parsed.artifacts[0].downloadUrl?.startsWith('https://storage.googleapis.com/'));
  assert.equal(parsed.artifacts[1].validated, false);
  assert.equal(parsed.artifacts[1].downloadUrl, null);
  assert.equal(parsed.validatedDownloadUrls.length, 1);
});

test('mergeWavBase64Segments stitches multi-chunk PCM WAV headers cleanly and splits long scripts', () => {
  const makePcmWav = (pcmLen: number, fillByte: number): string => {
    const buf = Buffer.alloc(44 + pcmLen);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + pcmLen, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(24000, 24);
    buf.writeUInt32LE(48000, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(pcmLen, 40);
    buf.fill(fillByte, 44);
    return buf.toString('base64');
  };

  const merged = Buffer.from(
    mergeWavBase64Segments([makePcmWav(16, 0x11), makePcmWav(24, 0x22)]),
    'base64'
  );
  assert.equal(merged.toString('ascii', 0, 4), 'RIFF');
  assert.equal(merged.toString('ascii', 8, 12), 'WAVE');
  assert.equal(merged.readUInt32LE(40), 40);
  assert.equal(merged.length, 44 + 40);

  const chunks = splitTextIntoSpeechChunks('Sentence one. '.repeat(90), 500);
  assert.ok(chunks.length > 1 && chunks.length <= 6);
  assert.ok(chunks.every((c) => c.length <= 500));
});

test('firestore.rules and firebase-blueprint.json protect studyCapsules and dubbingJobs cleanly', () => {
  const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
  const blueprint = fs.readFileSync(path.resolve('firebase-blueprint.json'), 'utf-8');

  assert.ok(rules.includes('match /studyCapsules/{capsuleId}'));
  assert.ok(rules.includes('match /dubbingJobs/{jobId}'));
  assert.ok(rules.includes('data.rightsAttested == true'));
  assert.ok(!rules.includes('voiceCloning: true'));
  assert.ok(blueprint.includes('"StudyCapsule"'));
  assert.ok(blueprint.includes('"DubbingJob"'));
  assert.ok(blueprint.includes('"/studyCapsules/{capsuleId}"'));
  assert.ok(blueprint.includes('"/dubbingJobs/{jobId}"'));
});
