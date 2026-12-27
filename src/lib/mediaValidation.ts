export const MAX_STUDIO_MEDIA_BYTES = 50 * 1024 * 1024; // 50 MB in-memory Express proxy limit
export const MIN_STUDIO_MEDIA_BYTES = 128;

export const SARVAM_DUBBING_PLAN_LIMITS = Object.freeze([
  { tier: 'Starter', maxFileSize: '2 GB', maxDuration: '1 hour' },
  { tier: 'Pro', maxFileSize: '3 GB', maxDuration: '1 hour' },
  { tier: 'Business', maxFileSize: '4 GB', maxDuration: '4 hours' },
] as const);

export const DUBBING_UI_FORMATS = ['MP4', 'MOV', 'MP3', 'WAV'] as const;
export const DUBBING_API_FORMATS = [
  'MP4',
  'MOV',
  'MKV',
  'WebM',
  'AVI',
  'FLV',
  'WMV',
  'M4A',
  'MP3',
  'WAV',
] as const;

export type DubbingTargetLanguageCode =
  | 'hi-IN'
  | 'bn-IN'
  | 'ta-IN'
  | 'te-IN'
  | 'kn-IN'
  | 'ml-IN'
  | 'mr-IN'
  | 'gu-IN'
  | 'pa-IN'
  | 'od-IN'
  | 'as-IN'
  | 'en-IN';

export const DUBBING_TARGET_LANGUAGES: Array<{
  code: DubbingTargetLanguageCode;
  label: string;
}> = [
  { code: 'hi-IN', label: 'Hindi (हिन्दी)' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'ta-IN', label: 'Tamil (தமிழ்)' },
  { code: 'te-IN', label: 'Telugu (తెలుగు)' },
  { code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ml-IN', label: 'Malayalam (മലയാളം)' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)' },
  { code: 'mr-IN', label: 'Marathi (मराठी)' },
  { code: 'gu-IN', label: 'Gujarati (ગુજરાતી)' },
  { code: 'pa-IN', label: 'Punjabi (ਪੰਜਾਬੀ)' },
  { code: 'od-IN', label: 'Odia (ଓଡ଼ିଆ)' },
  { code: 'as-IN', label: 'Assamese (অসমীয়া)' },
];

export const DUBBING_SOURCE_ONLY_LANGUAGES = [
  { code: 'auto', label: 'Auto-detect source language' },
  { code: 'ur-IN', label: 'Urdu (Source-only in Dubbing)' },
] as const;

export const DUBBING_EXPORT_OPTIONS = [
  { id: 'video', label: 'Dubbed Video (MP4)', description: 'Final dubbed video re-mixed onto original timeline' },
  { id: 'audio', label: 'Dubbed Audio (WAV)', description: 'Full uncompressed dubbed voice + background audio' },
  { id: 'audio_vocals', label: 'Isolated Vocals (WAV)', description: 'Dubbed vocal track without background bed' },
  { id: 'srt', label: 'Subtitles (SRT)', description: 'Standard timed caption file for video players' },
  { id: 'vtt', label: 'Web Subtitles (VTT)', description: 'WebVTT caption track for web embeds' },
] as const;

export type DubbingExportOption = (typeof DUBBING_EXPORT_OPTIONS)[number]['id'];

export const ALLOWED_DUBBING_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/x-matroska',
  'video/webm',
  'video/x-msvideo',
  'video/avi',
  'video/x-flv',
  'video/x-ms-wmv',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
]);

export type DetectedMediaFormat =
  | 'mp4'
  | 'mov'
  | 'mkv'
  | 'webm'
  | 'avi'
  | 'flv'
  | 'wmv'
  | 'm4a'
  | 'mp3'
  | 'wav';

export function normalizeMediaMime(raw?: string | null): string {
  return (raw || '').split(';')[0].trim().toLowerCase();
}

export function detectMediaFormatByMagicBytes(
  bytes: Uint8Array,
  hintExt = ''
): DetectedMediaFormat | null {
  if (bytes.length < 4) return null;

  // EBML header: WebM or Matroska (.mkv)
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return hintExt === 'mkv' ? 'mkv' : 'webm';
  }

  // RIFF container: WAV or AVI
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 // F
  ) {
    if (bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
      return 'wav';
    }
    if (bytes[8] === 0x41 && bytes[9] === 0x56 && bytes[10] === 0x49 && bytes[11] === 0x20) {
      return 'avi';
    }
  }

  // ISO BMFF (`ftyp`) or QuickTime top-level atom (`moov`, `mdat`, `wide`, `free`)
  if (bytes.length >= 8) {
    const atom = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (atom === 'ftyp') {
      if (bytes.length >= 12) {
        const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).trim();
        if (brand.startsWith('qt') || hintExt === 'mov') return 'mov';
        if (brand.startsWith('M4A') || hintExt === 'm4a') return 'm4a';
      }
      return hintExt === 'm4a' ? 'm4a' : hintExt === 'mov' ? 'mov' : 'mp4';
    }
    if (atom === 'moov' || atom === 'wide' || atom === 'free' || atom === 'mdat') {
      return 'mov';
    }
  }

  // FLV: "FLV"
  if (bytes[0] === 0x46 && bytes[1] === 0x4c && bytes[2] === 0x56) {
    return 'flv';
  }

  // WMV / ASF header: 30 26 B2 75
  if (bytes[0] === 0x30 && bytes[1] === 0x26 && bytes[2] === 0xb2 && bytes[3] === 0x75) {
    return 'wmv';
  }

  // MP3: "ID3" or frame sync
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'mp3';
  }
  if (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2)) {
    return 'mp3';
  }

  return null;
}

export function isAudioOnlyFormat(format: DetectedMediaFormat): boolean {
  return format === 'mp3' || format === 'wav' || format === 'm4a';
}

export function sanitizeStudioFilename(originalName: string | undefined, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const base = (originalName || `media.${safeExt}`).split(/[\\/]/).pop() || `media.${safeExt}`;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `media.${safeExt}`;
  }
  return cleaned;
}

export type DubbingMediaValidationResult =
  | {
      ok: true;
      format: DetectedMediaFormat;
      mediaType: 'video' | 'audio';
      safeMime: string;
      safeFilename: string;
    }
  | { ok: false; status: number; code: string; message: string };

export function validateDubbingMediaUpload(params: {
  bytes: Uint8Array | null | undefined;
  mimetype: string | undefined;
  filename?: string | undefined;
}): DubbingMediaValidationResult {
  const { bytes, mimetype, filename } = params;

  if (!bytes || bytes.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_MEDIA',
      message: 'Please attach a video or audio file to dub.',
    };
  }

  if (bytes.length > MAX_STUDIO_MEDIA_BYTES) {
    return {
      ok: false,
      status: 413,
      code: 'MEDIA_TOO_LARGE',
      message: 'Uploaded media exceeds the 50 MB preview upload cap.',
    };
  }

  if (bytes.length < MIN_STUDIO_MEDIA_BYTES) {
    return {
      ok: false,
      status: 400,
      code: 'MEDIA_TOO_SMALL',
      message: 'Uploaded media file is too small or empty.',
    };
  }

  const safeMime = normalizeMediaMime(mimetype);
  if (!safeMime || !ALLOWED_DUBBING_MIMES.has(safeMime)) {
    return {
      ok: false,
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      message: 'Unsupported file type. Supported formats: MP4, MOV, MKV, WebM, AVI, FLV, WMV, M4A, MP3, WAV.',
    };
  }

  const extMatch = (filename || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const hintExt = extMatch?.[1] || '';
  const detected = detectMediaFormatByMagicBytes(bytes, hintExt);
  if (!detected) {
    return {
      ok: false,
      status: 415,
      code: 'INVALID_MEDIA_CONTENT',
      message: 'File content does not match a valid supported video or audio container.',
    };
  }

  // Prevent disguised audio-mime / video-magic spoofing unless WebM (which can carry audio/video)
  if (safeMime.startsWith('audio/') && !isAudioOnlyFormat(detected) && detected !== 'webm') {
    return {
      ok: false,
      status: 415,
      code: 'MEDIA_MIME_MISMATCH',
      message: 'Uploaded file header does not match its declared audio MIME type.',
    };
  }

  const mediaType = isAudioOnlyFormat(detected) || safeMime.startsWith('audio/') ? 'audio' : 'video';
  return {
    ok: true,
    format: detected,
    mediaType,
    safeMime,
    safeFilename: sanitizeStudioFilename(filename, detected),
  };
}
