import { getLast7DayKeys, isTaskOverdue } from '../../../src/lib/dates.ts';
import type {
  BulbulSpeakerId,
  FocusSessionItem,
  ProgressStoryStats,
  StudyCapsuleSourceKind,
  SupportedLanguageCode,
  TaskItem,
} from '../../../src/types.ts';
import { SarvamApiError } from '../httpClient.ts';
import { createChatCompletion } from './chatService.ts';
import { synthesizeWithBulbul } from './speechService.ts';

const LANGUAGE_NAMES: Record<SupportedLanguageCode, string> = {
  'en-IN': 'English (India)',
  'hi-IN': 'Hindi',
  'te-IN': 'Telugu',
  'ta-IN': 'Tamil',
  'kn-IN': 'Kannada',
  'ml-IN': 'Malayalam',
  'bn-IN': 'Bengali',
  'mr-IN': 'Marathi',
  'gu-IN': 'Gujarati',
  'pa-IN': 'Punjabi',
  'od-IN': 'Odia',
};

/**
 * Computes strictly real, deterministic weekly productivity stats from stored user records.
 * Never invents counts or goals that do not exist in the user's tasks, sessions, or documents.
 */
export function computeVerifiedWeeklyStats(params: {
  tasks: Array<
    Pick<
      TaskItem,
      'id' | 'title' | 'status' | 'category' | 'dueDate' | 'dueTime' | 'completedDateKey'
    >
  >;
  focusSessions: Array<Pick<FocusSessionItem, 'mode' | 'completedMinutes' | 'dateKey'>>;
  documentsCount?: number;
}): ProgressStoryStats {
  const days = getLast7DayKeys();
  const dayKeySet = new Set(days.map((d) => d.key));
  const periodLabel =
    days.length >= 2 ? `${days[0].shortLabel} – ${days[days.length - 1].shortLabel}` : 'Last 7 days';

  const completedThisWeekTasks = params.tasks.filter(
    (t) => t.status === 'completed' && t.completedDateKey && dayKeySet.has(t.completedDateKey)
  );
  const completedAllTasks = params.tasks.filter((t) => t.status === 'completed');
  const pendingTasks = params.tasks.filter((t) => t.status === 'pending');
  const overdueCount = params.tasks.filter((t) =>
    isTaskOverdue({
      status: t.status,
      dueDate: t.dueDate,
      dueTime: t.dueTime,
    } as TaskItem)
  ).length;

  const weeklyFocus = params.focusSessions.filter(
    (s) => s.mode === 'focus' && s.dateKey && dayKeySet.has(s.dateKey)
  );
  const focusMinutesThisWeek = weeklyFocus.reduce(
    (sum, s) => sum + Math.max(0, Math.round(s.completedMinutes || 0)),
    0
  );

  const subjectsStudied = Array.from(
    new Set(
      (completedThisWeekTasks.length > 0 ? completedThisWeekTasks : completedAllTasks)
        .map((t) => t.category)
        .filter(Boolean)
    )
  );

  const completedTitlesSample = completedThisWeekTasks
    .slice(0, 6)
    .map((t) => t.title.trim())
    .filter(Boolean);
  const upcomingTitlesSample = pendingTasks
    .slice(0, 5)
    .map((t) => t.title.trim())
    .filter(Boolean);

  const documentsIndexedCount = Math.max(0, Math.round(params.documentsCount || 0));
  const hasRealActivity =
    completedThisWeekTasks.length > 0 ||
    completedAllTasks.length > 0 ||
    focusMinutesThisWeek > 0 ||
    pendingTasks.length > 0 ||
    documentsIndexedCount > 0;

  return {
    periodLabel,
    missionsCompletedThisWeek: completedThisWeekTasks.length,
    missionsCompletedTotal: completedAllTasks.length,
    pendingMissionsCount: pendingTasks.length,
    overdueCount,
    focusMinutesThisWeek,
    focusSessionsThisWeek: weeklyFocus.length,
    subjectsStudied,
    completedTitlesSample,
    upcomingTitlesSample,
    documentsIndexedCount,
    hasRealActivity,
  };
}

export function cleanScriptForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*_`>~]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function estimateSpeechSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5, Math.min(900, Math.round((words / 135) * 60)));
}

export function splitTextIntoSpeechChunks(text: string, maxChunkChars = 900): string[] {
  const cleaned = cleanScriptForSpeech(text);
  if (!cleaned) return [];
  if (cleaned.length <= maxChunkChars) return [cleaned];

  const sentences = cleaned.split(/(?<=[.!?।॥\n])\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChunkChars) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      for (let i = 0; i < sentence.length; i += maxChunkChars) {
        chunks.push(sentence.slice(i, i + maxChunkChars).trim());
      }
      continue;
    }

    if ((current + ' ' + sentence).trim().length > maxChunkChars) {
      if (current) chunks.push(current.trim());
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current.trim()) {
    chunks.push(current.trim());
  }
  return chunks.slice(0, 6);
}

/**
 * Merges multiple PCM WAV base64 segments that share format parameters into one playable WAV file.
 * Falls back to the first segment if headers are non-standard.
 */
export function mergeWavBase64Segments(segments: string[]): string {
  if (segments.length === 0) return '';
  if (segments.length === 1) return segments[0];

  const buffers = segments.map((b64) => Buffer.from(b64, 'base64'));
  const first = buffers[0];
  if (
    first.length <= 44 ||
    first.toString('ascii', 0, 4) !== 'RIFF' ||
    first.toString('ascii', 8, 12) !== 'WAVE'
  ) {
    return segments[0];
  }

  const audioFormat = first.readUInt16LE(20);
  const numChannels = first.readUInt16LE(22);
  const sampleRate = first.readUInt32LE(24);
  const bitsPerSample = first.readUInt16LE(34);
  if (audioFormat !== 1 || bitsPerSample === 0) {
    return segments[0];
  }

  const pcmChunks: Buffer[] = [];
  for (const buf of buffers) {
    if (
      buf.length <= 44 ||
      buf.toString('ascii', 0, 4) !== 'RIFF' ||
      buf.toString('ascii', 8, 12) !== 'WAVE'
    ) {
      return segments[0];
    }
    if (
      buf.readUInt16LE(22) !== numChannels ||
      buf.readUInt32LE(24) !== sampleRate ||
      buf.readUInt16LE(34) !== bitsPerSample
    ) {
      return segments[0];
    }
    // Locate 'data' subchunk robustly
    let offset = 12;
    let foundData: Buffer | null = null;
    while (offset + 8 <= buf.length) {
      const id = buf.toString('ascii', offset, offset + 4);
      const size = buf.readUInt32LE(offset + 4);
      if (id === 'data') {
        foundData = buf.subarray(offset + 8, Math.min(buf.length, offset + 8 + size));
        break;
      }
      offset += 8 + size;
    }
    if (!foundData) return segments[0];
    pcmChunks.push(foundData);
  }

  const totalPcmBytes = pcmChunks.reduce((acc, c) => acc + c.length, 0);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + totalPcmBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE((sampleRate * numChannels * bitsPerSample) / 8, 28);
  header.writeUInt16LE((numChannels * bitsPerSample) / 8, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(totalPcmBytes, 40);

  return Buffer.concat([header, ...pcmChunks]).toString('base64');
}

export async function generateStudyCapsuleScript(params: {
  sourceKind: StudyCapsuleSourceKind;
  sourceTitle: string;
  sourceContext: string;
  language: SupportedLanguageCode;
  tone?: 'concise' | 'storytelling' | 'exam_revision';
  weeklyStats?: ProgressStoryStats;
}): Promise<{
  title: string;
  scriptText: string;
  durationEstimateSec: number;
  model: string;
}> {
  const languageName = LANGUAGE_NAMES[params.language] || 'English (India)';

  if (params.sourceKind === 'weekly_story') {
    const stats = params.weeklyStats;
    if (!stats || !stats.hasRealActivity) {
      throw new SarvamApiError(
        'No completed tasks, focus sessions, or active missions exist yet to build a Progress Story. Complete or add a mission first.',
        400,
        'NO_ACTIVITY_DATA',
        'invalid_request'
      );
    }

    const systemPrompt = [
      'You are TaskSaathi Studio, an encouraging bilingual mentor crafting short spoken Weekly Progress Stories for Indian students and young professionals.',
      `Write the spoken narration script naturally in ${languageName}.`,
      'STRICT FACTUAL GROUNDING RULES:',
      '- Use ONLY the verified user activity statistics provided in the JSON data.',
      '- NEVER invent extra tasks, completed goals, study hours, streaks, or subjects that are not explicitly listed.',
      '- If a metric is 0, either acknowledge it gently or focus on what was achieved and what is next.',
      '- Output plain spoken prose (110 to 210 words) with short, natural sentences ready for text-to-speech. No Markdown, no bullet points, no emojis.',
    ].join('\n');

    const userPrompt = [
      'VERIFIED USER ACTIVITY SNAPSHOT (use exact counts only):',
      JSON.stringify(stats),
      '',
      'Return JSON only: {"title": string (max 80 chars), "scriptText": string}',
    ].join('\n');

    const completion = await createChatCompletion({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      maxTokens: 900,
    });

    const parsed = parseStudioJson(completion.content, `Weekly Progress (${stats.periodLabel})`);
    return {
      title: parsed.title,
      scriptText: parsed.scriptText,
      durationEstimateSec: estimateSpeechSeconds(parsed.scriptText),
      model: completion.model,
    };
  }

  const toneHint =
    params.tone === 'exam_revision'
      ? 'Focus on crisp key concepts, definitions, and a 30-second recall check at the end.'
      : params.tone === 'storytelling'
      ? 'Explain using a relatable everyday analogy so it sticks effortlessly.'
      : 'Keep it clear, structured, and easy to listen to during a 90-second break.';

  const systemPrompt = [
    'You are TaskSaathi Study Capsule Creator, turning study topics, missions, and document notes into crisp spoken audio capsules.',
    `Write the entire narration script in ${languageName}.`,
    toneHint,
    'Rules:',
    '- 120 to 240 words, warm spoken cadence, plain prose (no Markdown symbols, no asterisks, no bullet characters).',
    '- Stay grounded in the provided topic/document notes; do not fabricate dates or citations.',
    'Return JSON only: {"title": string (max 80 chars), "scriptText": string}',
  ].join('\n');

  const userPrompt = [
    `Source type: ${params.sourceKind}`,
    `Title: ${params.sourceTitle}`,
    `Notes / Context:\n${params.sourceContext.slice(0, 3500)}`,
  ].join('\n');

  const completion = await createChatCompletion({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.35,
    maxTokens: 900,
  });

  const parsed = parseStudioJson(completion.content, `${params.sourceTitle} Capsule`);
  return {
    title: parsed.title,
    scriptText: parsed.scriptText,
    durationEstimateSec: estimateSpeechSeconds(parsed.scriptText),
    model: completion.model,
  };
}

function parseStudioJson(raw: string, fallbackTitle: string): { title: string; scriptText: string } {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const obj = JSON.parse(candidate) as { title?: unknown; scriptText?: unknown };
    const scriptText = cleanScriptForSpeech(
      typeof obj.scriptText === 'string' && obj.scriptText.trim() ? obj.scriptText : trimmed
    );
    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim().slice(0, 120)
        : fallbackTitle.slice(0, 120);
    return { title, scriptText: scriptText.slice(0, 4000) };
  } catch {
    return {
      title: fallbackTitle.slice(0, 120),
      scriptText: cleanScriptForSpeech(trimmed).slice(0, 4000),
    };
  }
}

export async function synthesizeStudyCapsuleAudio(params: {
  scriptText: string;
  language: SupportedLanguageCode;
  speaker: BulbulSpeakerId;
  pace?: number;
}): Promise<{
  audioBase64: string;
  mimeType: 'audio/wav';
  chunkCount: number;
  durationEstimateSec: number;
  model: 'bulbul:v4-flash';
}> {
  const chunks = splitTextIntoSpeechChunks(params.scriptText, 850);
  if (chunks.length === 0) {
    throw new SarvamApiError(
      'Script text cannot be empty when generating Study Capsule audio.',
      400,
      'EMPTY_SCRIPT',
      'invalid_request'
    );
  }

  const audioSegments: string[] = [];
  for (const chunk of chunks) {
    const tts = await synthesizeWithBulbul({
      text: chunk,
      targetLanguageCode: params.language,
      speaker: params.speaker,
      pace: params.pace ?? 1.0,
      speechSampleRate: 24000,
    });
    if (tts.audios[0]) {
      audioSegments.push(tts.audios[0]);
    }
  }

  if (audioSegments.length === 0) {
    throw new SarvamApiError(
      'Bulbul v4 Flash did not return synthesized audio for the capsule.',
      502,
      'EMPTY_AUDIO',
      'invalid_response'
    );
  }

  return {
    audioBase64: mergeWavBase64Segments(audioSegments),
    mimeType: 'audio/wav',
    chunkCount: audioSegments.length,
    durationEstimateSec: estimateSpeechSeconds(params.scriptText),
    model: 'bulbul:v4-flash',
  };
}
