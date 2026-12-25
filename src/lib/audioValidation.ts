export const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB
export const MIN_AUDIO_BYTES = 128;
export const MAX_AUDIO_DURATION_SECONDS = 30;

export const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'video/webm',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/opus',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/flac',
  'audio/amr',
]);

export type DetectedAudioFormat =
  | 'webm'
  | 'wav'
  | 'ogg'
  | 'mp3'
  | 'flac'
  | 'mp4'
  | 'aac'
  | 'amr';

export function normalizeMimeType(raw?: string | null): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

export function detectAudioFormatByMagicBytes(bytes: Uint8Array): DetectedAudioFormat | null {
  if (bytes.length < 4) return null;

  // WebM / Matroska EBML header: 1A 45 DF A3
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'webm';
  }

  // WAV: "RIFF"...."WAVE"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  ) {
    return 'wav';
  }

  // OGG: "OggS"
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return 'ogg';
  }

  // FLAC: "fLaC"
  if (bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
    return 'flac';
  }

  // MP3 with ID3 tag: "ID3"
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'mp3';
  }

  // MP3 frame sync (MPEG-1/2 Layer III)
  if (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)) {
    return 'mp3';
  }

  // AAC ADTS frame sync
  if (bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9)) {
    return 'aac';
  }

  // MP4 / M4A: "ftyp" at offset 4
  if (
    bytes.length >= 8 &&
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70 // p
  ) {
    return 'mp4';
  }

  // AMR: "#!AMR"
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x23 &&
    bytes[1] === 0x21 &&
    bytes[2] === 0x41 &&
    bytes[3] === 0x4d &&
    bytes[4] === 0x52
  ) {
    return 'amr';
  }

  return null;
}

export function sanitizeUploadFilename(originalName: string | undefined, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'webm';
  const base = (originalName || `recording.${safeExt}`).split(/[\\/]/).pop() || `recording.${safeExt}`;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `recording.${safeExt}`;
  }
  return cleaned;
}

export type AudioValidationResult =
  | { ok: true; format: DetectedAudioFormat; safeMime: string }
  | { ok: false; status: number; code: string; message: string };

export function validateAudioUpload(params: {
  bytes: Uint8Array | null | undefined;
  mimetype: string | undefined;
  durationSeconds?: number | null;
}): AudioValidationResult {
  const { bytes, mimetype, durationSeconds } = params;

  if (!bytes || bytes.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_AUDIO',
      message: 'No audio recording was received.',
    };
  }

  if (bytes.length > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'AUDIO_TOO_LARGE',
      message: 'Audio file exceeds the 10 MB maximum size. Please record a shorter clip (max 30 seconds).',
    };
  }

  if (bytes.length < MIN_AUDIO_BYTES) {
    return {
      ok: false,
      status: 400,
      code: 'AUDIO_TOO_SHORT',
      message: 'Audio clip is too short or empty. Please speak clearly and try again.',
    };
  }

  if (durationSeconds !== undefined && durationSeconds !== null) {
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_DURATION',
        message: 'Audio duration must be a positive number of seconds.',
      };
    }
    if (durationSeconds > MAX_AUDIO_DURATION_SECONDS) {
      return {
        ok: false,
        status: 400,
        code: 'AUDIO_TOO_LONG',
        message: `Audio clips must be ${MAX_AUDIO_DURATION_SECONDS} seconds or shorter.`,
      };
    }
  }

  const safeMime = normalizeMimeType(mimetype);
  if (!safeMime || !ALLOWED_AUDIO_MIMES.has(safeMime)) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_AUDIO_TYPE',
      message: 'Unsupported audio format. Please upload WebM, WAV, MP3, OGG, M4A, AAC, FLAC, or AMR.',
    };
  }

  const detected = detectAudioFormatByMagicBytes(bytes);
  if (!detected) {
    return {
      ok: false,
      status: 415,
      code: 'INVALID_AUDIO_CONTENT',
      message: 'Uploaded file content does not match a valid supported audio format.',
    };
  }

  return { ok: true, format: detected, safeMime };
}
