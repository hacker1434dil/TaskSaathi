import { z } from 'zod';
import {
  enforceAvailableHours,
  parsePrismEvaluation,
  sanitizeExtractedDueDate,
} from '../../../src/lib/documentIntelligence.ts';
import type {
  DocumentExtractionResult,
  DocumentPageText,
  ExtractedDocumentItem,
  IntelligenceDocType,
  MissionPlanGenerationResult,
  PlanSlot,
  PrismDecisionEvaluation,
  SupportedLanguageCode,
} from '../../../src/types.ts';
import { createChatCompletion } from './chatService.ts';
import { createDecision, createEmbeddings } from './tokenFactoryService.ts';
import { getDocAiJobResults } from './documentAiService.ts';
import { SarvamApiError } from '../httpClient.ts';

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new SarvamApiError(
      'Sarvam 105B returned malformed structured output. Please retry.',
      502,
      'INVALID_AI_JSON',
      'invalid_response'
    );
  }
}

/**
 * Normalizes Document AI v1 results into explicit page-numbered text blocks.
 * Supports multiple documented shapes (pages array, markdown/text content, extracted JSON).
 */
export function normalizeDocAiResultsToPages(raw: Record<string, unknown>): DocumentPageText[] {
  const pages: DocumentPageText[] = [];

  if (Array.isArray(raw.pages)) {
    for (let i = 0; i < raw.pages.length; i++) {
      const entry = raw.pages[i];
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const pageNumber =
        typeof obj.page_number === 'number' && obj.page_number >= 1
          ? Math.floor(obj.page_number)
          : typeof obj.page === 'number' && obj.page >= 1
            ? Math.floor(obj.page)
            : i + 1;
      const text = [obj.markdown, obj.text, obj.content]
        .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
      if (text) {
        pages.push({ pageNumber, text: text.trim().slice(0, 12_000) });
      }
    }
  }

  if (pages.length === 0) {
    const single = [raw.markdown, raw.text, raw.content, raw.extracted_text]
      .find((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (single) {
      const splits = single.split(/\n{2,}(?=---\s*page\s+\d+|#\s*page\s+\d+)/i);
      if (splits.length > 1) {
        splits.forEach((chunk, idx) => {
          const clean = chunk.trim();
          if (clean) pages.push({ pageNumber: idx + 1, text: clean.slice(0, 12_000) });
        });
      } else {
        pages.push({ pageNumber: 1, text: single.trim().slice(0, 24_000) });
      }
    }
  }

  if (pages.length === 0 && raw.data && typeof raw.data === 'object') {
    const nested = raw.data as Record<string, unknown>;
    if (nested !== raw) {
      return normalizeDocAiResultsToPages(nested);
    }
  }

  return pages.slice(0, 50);
}

/**
 * Splits plain text / markdown input into page blocks respecting `[Page N]` markers if present.
 */
export function parsePlainTextToPages(text: string): DocumentPageText[] {
  const normalized = (text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const pageMarker = /(?:^|\n)\s*(?:\[Page\s+(\d+)\]|---\s*Page\s+(\d+)\s*---)\s*\n/gi;
  const matches = [...normalized.matchAll(pageMarker)];
  if (matches.length === 0) {
    const chunkSize = 4000;
    const pages: DocumentPageText[] = [];
    for (let i = 0; i < normalized.length && pages.length < 20; i += chunkSize) {
      pages.push({
        pageNumber: pages.length + 1,
        text: normalized.slice(i, i + chunkSize).trim(),
      });
    }
    return pages;
  }

  const pages: DocumentPageText[] = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const pageNum = Number(m[1] || m[2] || i + 1);
    const contentStart = (m.index ?? 0) + m[0].length;
    const contentEnd = i + 1 < matches.length ? (matches[i + 1].index ?? normalized.length) : normalized.length;
    const slice = normalized.slice(contentStart, contentEnd).trim();
    if (slice) {
      pages.push({
        pageNumber: Math.max(1, Math.floor(pageNum)),
        text: slice.slice(0, 12_000),
      });
    }
  }
  return pages.slice(0, 50);
}

const extractionOutputSchema = z.object({
  subject: z.string().max(160).default(''),
  docType: z
    .enum([
      'syllabus',
      'assignment',
      'timetable',
      'exam_schedule',
      'project',
      'meeting_notes',
      'study_material',
      'other',
    ])
    .default('other'),
  summary: z.string().max(1400).default(''),
  topics: z.array(z.string().min(1).max(120)).max(25).default([]),
  examDates: z
    .array(
      z.object({
        label: z.string().min(1).max(160),
        date: z.string().max(20).default(''),
        pageReferences: z.array(z.number().int().min(1)).max(10).default([1]),
      })
    )
    .max(20)
    .default([]),
  importantEvents: z
    .array(
      z.object({
        label: z.string().min(1).max(160),
        date: z.string().max(20).default(''),
        pageReferences: z.array(z.number().int().min(1)).max(10).default([1]),
      })
    )
    .max(25)
    .default([]),
  items: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        subject: z.string().max(160).default(''),
        description: z.string().max(800).default(''),
        requiredAction: z.string().max(400).default(''),
        category: z.enum(['Study', 'Work', 'Personal', 'Health', 'Other']).default('Study'),
        priority: z.enum(['high', 'medium', 'low']).default('medium'),
        dueDate: z.string().max(20).default(''),
        dueTime: z.string().max(10).default(''),
        estimatedMinutes: z.number().min(5).max(480).default(45),
        pageReferences: z.array(z.number().int().min(1)).max(10).default([1]),
        sourceExcerpt: z.string().max(320).default(''),
        itemKind: z.enum(['assignment', 'exam', 'event', 'topic', 'action']).default('action'),
      })
    )
    .max(25)
    .default([]),
});

/**
 * Runs Sarvam 105B structured extraction on page-numbered document text.
 * Preserves exact page references and strips any deadline not grounded in source text.
 */
export async function extractStructuredIntelligenceFromPages(params: {
  pages: DocumentPageText[];
  filename: string;
  todayDate: string;
  language: SupportedLanguageCode;
  hintDocType?: IntelligenceDocType;
}): Promise<DocumentExtractionResult> {
  if (params.pages.length === 0) {
    throw new SarvamApiError(
      'No readable text was found in this document.',
      422,
      'EMPTY_DOCUMENT_TEXT',
      'invalid_request'
    );
  }

  const combinedText = params.pages
    .map((p) => `[Page ${p.pageNumber}]\n${p.text}`)
    .join('\n\n')
    .slice(0, 22_000);

  const validPageSet = new Set(params.pages.map((p) => p.pageNumber));
  const fallbackPage = params.pages[0]?.pageNumber ?? 1;

  const systemPrompt = [
    'You are TaskSaathi Document-to-Mission Intelligence.',
    'Extract structured academic, project, timetable, or work actions from the numbered document pages.',
    'CRITICAL ACCURACY RULES:',
    '1. NEVER invent, guess, or infer a dueDate or exam date that is NOT explicitly written in the document text. If no date is stated, set dueDate to "".',
    '2. Preserve exact page numbers in pageReferences for every extracted item, examDate, and importantEvent.',
    '3. Keep sourceExcerpt as a brief verbatim snippet from the referenced page.',
    '4. Respond strictly in JSON matching this schema:',
    '{',
    '  "subject": "string",',
    '  "docType": "syllabus|assignment|timetable|exam_schedule|project|meeting_notes|study_material|other",',
    '  "summary": "string (2-3 sentences)",',
    '  "topics": ["string"],',
    '  "examDates": [{"label": "string", "date": "YYYY-MM-DD or empty", "pageReferences": [1]}],',
    '  "importantEvents": [{"label": "string", "date": "YYYY-MM-DD or empty", "pageReferences": [1]}],',
    '  "items": [{',
    '    "title": "string",',
    '    "subject": "string",',
    '    "description": "string",',
    '    "requiredAction": "string",',
    '    "category": "Study|Work|Personal|Health|Other",',
    '    "priority": "high|medium|low",',
    '    "dueDate": "YYYY-MM-DD or empty",',
    '    "dueTime": "HH:MM or empty",',
    '    "estimatedMinutes": 45,',
    '    "pageReferences": [1],',
    '    "sourceExcerpt": "string",',
    '    "itemKind": "assignment|exam|event|topic|action"',
    '  }]',
    '}',
  ].join('\n');

  const userPrompt = [
    `Filename: ${params.filename}`,
    `Today: ${params.todayDate}`,
    `Preferred language for summaries/descriptions: ${params.language}`,
    params.hintDocType ? `User document type hint: ${params.hintDocType}` : '',
    '',
    'Document content:',
    combinedText,
  ]
    .filter(Boolean)
    .join('\n');

  const completion = await createChatCompletion({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.2,
    maxTokens: 2048,
    timeoutMs: 45_000,
  });

  const parsed = extractionOutputSchema.parse(extractJsonObject(completion.content));

  const filterPages = (refs: number[]): number[] => {
    const clean = [...new Set(refs.filter((n) => validPageSet.has(n)))].sort((a, b) => a - b);
    return clean.length > 0 ? clean : [fallbackPage];
  };

  const fullSourceText = params.pages.map((p) => p.text).join('\n');

  const items: ExtractedDocumentItem[] = parsed.items.map((item, idx) => {
    const refs = filterPages(item.pageReferences);
    const refText = params.pages
      .filter((p) => refs.includes(p.pageNumber))
      .map((p) => p.text)
      .join('\n');
    const groundedDate = sanitizeExtractedDueDate(item.dueDate, refText || fullSourceText);
    const safeTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(item.dueTime.trim())
      ? item.dueTime.trim()
      : '';
    return {
      id: `docitem_${Date.now().toString(36)}_${idx}`,
      title: item.title.trim().slice(0, 160),
      subject: (item.subject || parsed.subject).trim().slice(0, 160),
      description: item.description.trim().slice(0, 800),
      requiredAction: item.requiredAction.trim().slice(0, 400),
      category: item.category,
      priority: item.priority,
      dueDate: groundedDate,
      dueTime: safeTime,
      estimatedMinutes: Math.round(item.estimatedMinutes),
      pageReferences: refs,
      sourceExcerpt: item.sourceExcerpt.trim().slice(0, 320),
      itemKind: item.itemKind,
      approved: true,
    };
  });

  const examDates = parsed.examDates.map((ex) => {
    const refs = filterPages(ex.pageReferences);
    return {
      label: ex.label.trim().slice(0, 160),
      date: sanitizeExtractedDueDate(ex.date, fullSourceText),
      pageReferences: refs,
    };
  });

  const importantEvents = parsed.importantEvents.map((ev) => {
    const refs = filterPages(ev.pageReferences);
    return {
      label: ev.label.trim().slice(0, 160),
      date: sanitizeExtractedDueDate(ev.date, fullSourceText),
      pageReferences: refs,
    };
  });

  return {
    subject: parsed.subject.trim().slice(0, 160),
    docType: parsed.docType,
    summary: parsed.summary.trim().slice(0, 1400),
    topics: parsed.topics.map((t) => t.trim().slice(0, 120)).filter(Boolean).slice(0, 25),
    examDates,
    importantEvents,
    items,
    pageCount: params.pages.length,
    pages: params.pages,
  };
}

/**
 * Fetches Document AI v1 job results and runs structured intelligence extraction.
 */
export async function extractFromDocAiJob(params: {
  jobId: string;
  filename: string;
  todayDate: string;
  language: SupportedLanguageCode;
  hintDocType?: IntelligenceDocType;
}): Promise<DocumentExtractionResult> {
  const raw = await getDocAiJobResults(params.jobId);
  const pages = normalizeDocAiResultsToPages(raw);
  return extractStructuredIntelligenceFromPages({
    pages,
    filename: params.filename,
    todayDate: params.todayDate,
    language: params.language,
    hintDocType: params.hintDocType,
  });
}

/**
 * Embeds approved document chunks using EmbeddingGemma 2 (`POST /v2/embeddings`)
 * with the officially documented document prefix.
 */
export async function embedDocumentChunks(
  items: Array<{ title: string; text: string }>
): Promise<{ model: string; vectors: number[][] }> {
  const inputs = items.map((item) => {
    const safeTitle = item.title.trim() || 'none';
    return `title: ${safeTitle} | text: ${item.text.trim()}`.slice(0, 3500);
  });
  const result = await createEmbeddings({
    model: 'embeddinggemma-2',
    input: inputs,
  });
  const vectors = result.embeddings
    .sort((a, b) => a.index - b.index)
    .map((item) => item.embedding);
  return { model: result.model, vectors };
}

/**
 * Embeds a natural-language query using EmbeddingGemma 2 (`POST /v2/embeddings`)
 * with the officially documented search query prefix.
 */
export async function embedSearchQuery(queryText: string): Promise<number[]> {
  const prefixed = `task: search result | query: ${queryText.trim()}`.slice(0, 2000);
  const result = await createEmbeddings({
    model: 'embeddinggemma-2',
    input: prefixed,
  });
  return result.embeddings[0]?.embedding ?? [];
}

/**
 * Evaluates candidate tasks using Sarvam Prism Decisions API (`POST /v2/systemone`, `sarvam-prism`).
 * Returns actual calibrated probabilities without ever mutating user tasks.
 */
export async function evaluateCandidatesWithPrism(params: {
  todayDate: string;
  existingTaskTitles: string[];
  workdayStart: string;
  workdayEnd: string;
  candidates: Array<{
    id: string;
    title: string;
    description: string;
    dueDate: string;
    estimatedMinutes: number;
    category: string;
  }>;
}): Promise<PrismDecisionEvaluation[]> {
  const existingSummary =
    params.existingTaskTitles.length > 0
      ? params.existingTaskTitles.slice(0, 30).join(' | ')
      : 'None';

  const evaluations: PrismDecisionEvaluation[] = [];

  for (const candidate of params.candidates.slice(0, 12)) {
    const state = [
      `Today: ${params.todayDate}`,
      `Available working hours: ${params.workdayStart} to ${params.workdayEnd}`,
      `Candidate task: ${candidate.title}`,
      candidate.description ? `Details: ${candidate.description}` : '',
      `Category: ${candidate.category}`,
      `Due date: ${candidate.dueDate || 'Not specified in source document'}`,
      `Estimated minutes: ${candidate.estimatedMinutes}`,
      `Existing user tasks: ${existingSummary}`,
    ]
      .filter(Boolean)
      .join('\n');

    const response = await createDecision({
      model: 'sarvam-prism',
      state,
      questions: {
        urgency: {
          type: 'score',
          scale: 5,
          instructions: 'Rate how urgent this task is (1 = can wait weeks, 5 = immediate deadline or critical exam/submission).',
        },
        deadline_risk: {
          type: 'noul',
          instructions: 'Is there a high risk of missing the deadline or falling behind if not started today?',
        },
        importance: {
          type: 'choice',
          choices: ['critical', 'important', 'routine'],
          instructions: 'Classify the academic or career importance of this task.',
        },
        schedule_suitability: {
          type: 'choice',
          choices: ['deep_focus', 'quick_win', 'deferrable'],
          instructions: 'Best scheduling mode for this task inside today’s working hours.',
        },
        is_duplicate: {
          type: 'noul',
          instructions: 'Does this candidate task appear to duplicate or substantially overlap with one of the existing user tasks?',
        },
        needs_clarification: {
          type: 'noul',
          instructions: 'Does this task lack critical details (such as a missing deadline or unclear required action) that warrant user review?',
        },
      },
    });

    evaluations.push(parsePrismEvaluation(candidate.id, response.model, response.decisions));
  }

  return evaluations;
}

const generatedPlanSchema = z.object({
  planTitle: z.string().min(1).max(160).default('Document Mission Plan'),
  summary: z.string().max(1200).default(''),
  dailySlots: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        type: z.enum(['task', 'break']).default('task'),
        priority: z.enum(['high', 'medium', 'low']).default('medium'),
        estimatedMinutes: z.number().min(5).max(240).default(30),
        steps: z.array(z.string().min(1).max(220)).max(10).default([]),
      })
    )
    .max(24)
    .default([]),
  weeklyPlan: z
    .array(
      z.object({
        dayLabel: z.string().min(1).max(40),
        focusTheme: z.string().min(1).max(140),
        tasks: z.array(z.string().min(1).max(160)).max(8).default([]),
        estimatedMinutes: z.number().min(0).max(960).default(60),
      })
    )
    .max(7)
    .default([]),
  priorityExplanations: z
    .array(
      z.object({
        title: z.string().min(1).max(160),
        reason: z.string().min(1).max(300),
      })
    )
    .max(15)
    .default([]),
});

/**
 * Generates daily missions, weekly study plan, subtasks, time slots, breaks, and priority explanations
 * using Sarvam 105B, then strictly enforces available working hours.
 */
export async function generateMissionPlanFromIntelligence(params: {
  targetDate: string;
  availableStart: string;
  availableEnd: string;
  breakMinutes: number;
  language: SupportedLanguageCode;
  approvedTasks: Array<{
    title: string;
    priority: string;
    dueDate: string;
    estimatedMinutes: number;
    requiredAction: string;
    prismNote?: string;
  }>;
  semanticContext: Array<{ sourceTitle: string; pageNumber: number; text: string }>;
}): Promise<MissionPlanGenerationResult> {
  const systemPrompt = [
    'You are TaskSaathi Mission Planner powered by Sarvam 105B.',
    'Generate a realistic daily mission schedule, weekly study plan, actionable subtasks, breaks, and priority explanations.',
    'Never exceed the available working hours window. Insert short breaks between heavy study blocks.',
    'Respond strictly in JSON matching:',
    '{',
    '  "planTitle": "string",',
    '  "summary": "string",',
    '  "dailySlots": [{"title": "string", "type": "task|break", "priority": "high|medium|low", "estimatedMinutes": 45, "steps": ["string"]}],',
    '  "weeklyPlan": [{"dayLabel": "Mon", "focusTheme": "string", "tasks": ["string"], "estimatedMinutes": 120}],',
    '  "priorityExplanations": [{"title": "string", "reason": "string"}]',
    '}',
  ].join('\n');

  const taskLines = params.approvedTasks
    .map(
      (t, i) =>
        `${i + 1}. ${t.title} [priority=${t.priority}, est=${t.estimatedMinutes}m, due=${t.dueDate || 'unspecified'}] ${t.requiredAction} ${t.prismNote ? `| Prism: ${t.prismNote}` : ''}`
    )
    .join('\n');

  const memoryLines = params.semanticContext
    .slice(0, 6)
    .map((m) => `- ${m.sourceTitle} (p.${m.pageNumber}): ${m.text.slice(0, 260)}`)
    .join('\n');

  const userPrompt = [
    `Target date: ${params.targetDate}`,
    `Working window: ${params.availableStart} to ${params.availableEnd}`,
    `Preferred break length: ${params.breakMinutes} minutes`,
    `Language: ${params.language}`,
    '',
    'Approved mission tasks:',
    taskLines,
    memoryLines ? `\nRelevant semantic context:\n${memoryLines}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const completion = await createChatCompletion({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0.3,
    maxTokens: 1800,
    timeoutMs: 40_000,
  });

  const parsed = generatedPlanSchema.parse(extractJsonObject(completion.content));

  const rawSlots: PlanSlot[] = parsed.dailySlots.map((slot, idx) => ({
    id: `mslot_${Date.now().toString(36)}_${idx}`,
    title: slot.title.trim().slice(0, 160),
    type: slot.type,
    priority: slot.priority,
    estimatedMinutes: Math.round(slot.estimatedMinutes),
    scheduledStart: params.availableStart,
    scheduledEnd: params.availableEnd,
    steps: slot.steps.map((s) => s.trim().slice(0, 220)).filter(Boolean).slice(0, 12),
  }));

  const { fittedSlots, totalScheduledMinutes, maxAvailableMinutes } = enforceAvailableHours(
    rawSlots,
    params.availableStart,
    params.availableEnd
  );

  return {
    planTitle: parsed.planTitle.trim().slice(0, 160),
    summary: parsed.summary.trim().slice(0, 1200),
    targetDate: params.targetDate,
    availableStart: params.availableStart,
    availableEnd: params.availableEnd,
    totalScheduledMinutes,
    maxAvailableMinutes,
    dailySlots: fittedSlots,
    weeklyPlan: parsed.weeklyPlan,
    priorityExplanations: parsed.priorityExplanations,
  };
}
