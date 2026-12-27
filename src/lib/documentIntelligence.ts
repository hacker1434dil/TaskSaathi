/**
 * Pure, testable logic for TaskSaathi's Document-to-Mission Intelligence pipeline:
 * - Page-preserving document chunking
 * - Owner-isolated cosine similarity ranking
 * - Anti-hallucination deadline verification
 * - Sarvam Prism probability parsing & low-confidence review flagging
 * - Strict available-hours schedule capping
 */

import type {
  DocumentPageText,
  KnowledgeChunkRecord,
  PlanSlot,
  PrismDecisionEvaluation,
  SemanticSearchHit,
  TaskPriority,
} from '../types.ts';

export const MAX_DOCUMENT_UPLOAD_BYTES = 20 * 1024 * 1024;
export const EMBEDDING_DIMENSION = 768;
export const PRISM_LOW_CONFIDENCE_THRESHOLD = 0.62;
export const PRISM_CLARIFICATION_THRESHOLD = 0.5;
export const PRISM_DUPLICATE_THRESHOLD = 0.6;

export const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/markdown',
]);

export interface DocumentChunkDraft {
  pageNumber: number;
  chunkIndex: number;
  text: string;
}

/**
 * Splits document pages into bounded, overlapping text chunks while preserving exact page numbers.
 */
export function chunkDocumentPages(
  pages: DocumentPageText[],
  options: { maxChars?: number; overlapChars?: number; maxChunks?: number } = {}
): DocumentChunkDraft[] {
  const maxChars = Math.max(200, Math.min(1400, options.maxChars ?? 900));
  const overlapChars = Math.max(0, Math.min(250, options.overlapChars ?? 120));
  const maxChunks = Math.max(1, Math.min(100, options.maxChunks ?? 40));

  const chunks: DocumentChunkDraft[] = [];
  let chunkIndex = 0;

  for (const page of pages) {
    if (chunks.length >= maxChunks) break;
    const cleaned = (page.text || '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;

    let cursor = 0;
    while (cursor < cleaned.length && chunks.length < maxChunks) {
      let end = Math.min(cleaned.length, cursor + maxChars);
      if (end < cleaned.length) {
        const lastSpace = cleaned.lastIndexOf(' ', end);
        if (lastSpace > cursor + Math.floor(maxChars * 0.6)) {
          end = lastSpace;
        }
      }
      const slice = cleaned.slice(cursor, end).trim();
      if (slice.length > 0) {
        chunks.push({
          pageNumber: Math.max(1, Math.floor(page.pageNumber || 1)),
          chunkIndex: chunkIndex++,
          text: slice.slice(0, 1500),
        });
      }
      if (end >= cleaned.length) break;
      const nextCursor = Math.max(cursor + 1, end - overlapChars);
      cursor = nextCursor;
    }
  }

  return chunks;
}

/**
 * Safe cosine similarity between two numeric vectors.
 * Returns 0 for empty, mismatched, zero-magnitude, or non-finite vectors.
 */
export function cosineSimilarity(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!Number.isFinite(denom) || denom === 0) return 0;
  return dot / denom;
}

/**
 * Ranks semantic memory chunks strictly isolated to `ownerId`.
 * Chunks belonging to any other owner are unconditionally discarded before scoring.
 */
export function rankChunksBySimilarity(
  queryEmbedding: ReadonlyArray<number>,
  chunks: ReadonlyArray<Pick<KnowledgeChunkRecord, 'id' | 'ownerId' | 'sourceId' | 'sourceTitle' | 'sourceKind' | 'pageNumber' | 'text' | 'embedding'>>,
  options: { ownerId: string; topK?: number; minScore?: number }
): SemanticSearchHit[] {
  const topK = Math.max(1, Math.min(20, options.topK ?? 6));
  const minScore = options.minScore ?? 0.1;

  if (!options.ownerId || queryEmbedding.length === 0) return [];

  const scored: SemanticSearchHit[] = [];
  for (const chunk of chunks) {
    if (chunk.ownerId !== options.ownerId) continue;
    if (!Array.isArray(chunk.embedding) || chunk.embedding.length !== queryEmbedding.length) continue;
    const score = cosineSimilarity(queryEmbedding, chunk.embedding);
    if (score >= minScore) {
      scored.push({
        id: chunk.id,
        sourceId: chunk.sourceId,
        sourceTitle: chunk.sourceTitle,
        sourceKind: chunk.sourceKind,
        pageNumber: chunk.pageNumber,
        text: chunk.text,
        score: Number(score.toFixed(4)),
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

const MONTH_NAMES = [
  ['jan', 'january'],
  ['feb', 'february'],
  ['mar', 'march'],
  ['apr', 'april'],
  ['may', 'may'],
  ['jun', 'june'],
  ['jul', 'july'],
  ['aug', 'august'],
  ['sep', 'sept', 'september'],
  ['oct', 'october'],
  ['nov', 'november'],
  ['dec', 'december'],
];

/**
 * Anti-hallucination guard for extracted due dates and exam dates.
 * Accepts a YYYY-MM-DD date ONLY if it is a valid calendar date AND its day/month
 * (or exact ISO/numeric date) is grounded in the source document text.
 */
export function sanitizeExtractedDueDate(rawDate: string | null | undefined, sourceText: string): string {
  const candidate = (rawDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return '';

  const [yStr, mStr, dStr] = candidate.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) {
    return '';
  }

  // Verify calendar validity (e.g., reject 2026-02-30)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return '';
  }

  const lowerSource = (sourceText || '').toLowerCase();
  if (!lowerSource) return '';

  // Exact ISO match
  if (lowerSource.includes(candidate)) return candidate;

  // Numeric DD/MM or MM/DD or DD-MM patterns
  const dayRegex = new RegExp(`(^|\\D)0?${day}(\\D|$)`);
  const monthRegex = new RegExp(`(^|\\D)0?${month}(\\D|$)`);
  const slashDashNumeric = new RegExp(
    `\\b0?${day}[/\\-.]0?${month}(?:[/\\-.](?:${year}|${yStr.slice(2)}))?\\b|\\b0?${month}[/\\-.]0?${day}(?:[/\\-.](?:${year}|${yStr.slice(2)}))?\\b`
  );
  if (slashDashNumeric.test(lowerSource)) return candidate;

  // Month name + day match (e.g., "14 May", "May 14th", "14th October")
  const aliases = MONTH_NAMES[month - 1] || [];
  const hasMonthWord = aliases.some((alias) => new RegExp(`\\b${alias}\\b`).test(lowerSource));
  if (hasMonthWord && dayRegex.test(lowerSource)) return candidate;

  // Short-circuit: if neither exact nor month+day appears, treat as potentially invented
  if (!hasMonthWord && !monthRegex.test(lowerSource)) return '';
  return '';
}

function readNoul(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.min(1, raw));
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const key of ['noul', 'probability', 'yes', 'value']) {
      if (typeof obj[key] === 'number' && Number.isFinite(obj[key])) {
        return Math.max(0, Math.min(1, obj[key] as number));
      }
    }
  }
  return null;
}

function readChoice(raw: unknown): { choice: string | null; probabilities: Record<string, number> } {
  const probabilities: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return { choice: null, probabilities };
  const obj = raw as Record<string, unknown>;

  const probSource =
    (obj.probabilities && typeof obj.probabilities === 'object'
      ? (obj.probabilities as Record<string, unknown>)
      : null) ||
    (obj.probs && typeof obj.probs === 'object'
      ? (obj.probs as Record<string, unknown>)
      : null) ||
    (obj.choices && typeof obj.choices === 'object' && !Array.isArray(obj.choices)
      ? (obj.choices as Record<string, unknown>)
      : null);

  let bestKey: string | null = null;
  let bestProb = -1;
  if (probSource) {
    for (const [k, v] of Object.entries(probSource)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        probabilities[k] = Math.max(0, Math.min(1, v));
        if (probabilities[k] > bestProb) {
          bestProb = probabilities[k];
          bestKey = k;
        }
      }
    }
  }

  const explicitChoice =
    typeof obj.choice === 'string'
      ? obj.choice
      : typeof obj.selected === 'string'
        ? obj.selected
        : bestKey;
  return { choice: explicitChoice, probabilities };
}

function readScore(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.score === 'number' && Number.isFinite(obj.score)) return obj.score;
    if (typeof obj.expected_score === 'number' && Number.isFinite(obj.expected_score)) {
      return obj.expected_score;
    }
    if (obj.probabilities && typeof obj.probabilities === 'object') {
      let weighted = 0;
      let total = 0;
      for (const [k, v] of Object.entries(obj.probabilities as Record<string, unknown>)) {
        const lvl = Number(k);
        if (Number.isFinite(lvl) && typeof v === 'number' && Number.isFinite(v)) {
          weighted += lvl * v;
          total += v;
        }
      }
      if (total > 0) return Number((weighted / total).toFixed(2));
    }
  }
  return null;
}

/**
 * Parses actual probabilities returned by Sarvam Prism (`POST /v2/systemone`).
 * Never invents fallback probabilities when a field is missing.
 */
export function parsePrismEvaluation(
  candidateId: string,
  model: string,
  rawDecisions: Record<string, unknown>
): PrismDecisionEvaluation {
  const urgencyScore = readScore(rawDecisions.urgency);
  const deadlineRiskProbability = readNoul(rawDecisions.deadline_risk);
  const importanceParsed = readChoice(rawDecisions.importance);
  const scheduleParsed = readChoice(rawDecisions.schedule_suitability);
  const duplicateProbability = readNoul(rawDecisions.is_duplicate);
  const clarificationProbability = readNoul(rawDecisions.needs_clarification);

  const importanceChoice =
    importanceParsed.choice === 'critical' ||
    importanceParsed.choice === 'important' ||
    importanceParsed.choice === 'routine'
      ? importanceParsed.choice
      : null;

  const scheduleSuitability =
    scheduleParsed.choice === 'deep_focus' ||
    scheduleParsed.choice === 'quick_win' ||
    scheduleParsed.choice === 'deferrable'
      ? scheduleParsed.choice
      : null;

  const topImportanceProb = importanceChoice
    ? (importanceParsed.probabilities[importanceChoice] ?? 0.5)
    : 0.4;
  const riskConfidence =
    deadlineRiskProbability !== null ? Math.abs(deadlineRiskProbability - 0.5) * 2 : 0.4;
  const confidence = Number(Math.max(0, Math.min(1, (topImportanceProb + Math.max(riskConfidence, 0.3)) / 2)).toFixed(2));

  let recommendedPriority: TaskPriority = 'medium';
  if (
    importanceChoice === 'critical' ||
    (urgencyScore !== null && urgencyScore >= 4) ||
    (deadlineRiskProbability !== null && deadlineRiskProbability >= 0.7)
  ) {
    recommendedPriority = 'high';
  } else if (
    importanceChoice === 'routine' &&
    (urgencyScore === null || urgencyScore <= 2.4) &&
    (deadlineRiskProbability === null || deadlineRiskProbability < 0.35)
  ) {
    recommendedPriority = 'low';
  }

  const requiresReview =
    confidence < PRISM_LOW_CONFIDENCE_THRESHOLD ||
    (clarificationProbability !== null && clarificationProbability >= PRISM_CLARIFICATION_THRESHOLD) ||
    (duplicateProbability !== null && duplicateProbability >= PRISM_DUPLICATE_THRESHOLD) ||
    importanceChoice === null;

  const reasons: string[] = [];
  if (urgencyScore !== null) reasons.push(`Urgency ${urgencyScore.toFixed(1)}/5`);
  if (deadlineRiskProbability !== null) {
    reasons.push(`Deadline risk ${Math.round(deadlineRiskProbability * 100)}%`);
  }
  if (importanceChoice) reasons.push(`Importance: ${importanceChoice}`);
  if (duplicateProbability !== null && duplicateProbability >= PRISM_DUPLICATE_THRESHOLD) {
    reasons.push(`Possible duplicate (${Math.round(duplicateProbability * 100)}%)`);
  }
  if (clarificationProbability !== null && clarificationProbability >= PRISM_CLARIFICATION_THRESHOLD) {
    reasons.push(`Clarification needed (${Math.round(clarificationProbability * 100)}%)`);
  }
  if (reasons.length === 0) reasons.push('Insufficient decision signal — review manually');

  return {
    candidateId,
    model,
    urgencyScore,
    deadlineRiskProbability,
    importanceChoice,
    importanceProbabilities: importanceParsed.probabilities,
    scheduleSuitability,
    duplicateProbability,
    clarificationProbability,
    recommendedPriority,
    confidence,
    requiresReview,
    explanation: reasons.join(' · '),
  };
}

export function timeKeyToMinutes(timeKey: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((timeKey || '').trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTimeKey(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Ensures generated slots never exceed available working hours.
 * Sequentially fits slots starting from `workdayStart`, trimming or dropping overflow slots.
 */
export function enforceAvailableHours(
  slots: ReadonlyArray<PlanSlot>,
  workdayStart: string,
  workdayEnd: string
): { fittedSlots: PlanSlot[]; totalScheduledMinutes: number; maxAvailableMinutes: number } {
  const startMin = timeKeyToMinutes(workdayStart);
  const endMin = timeKeyToMinutes(workdayEnd);
  const maxAvailableMinutes = Math.max(0, endMin - startMin);

  if (maxAvailableMinutes === 0) {
    return { fittedSlots: [], totalScheduledMinutes: 0, maxAvailableMinutes: 0 };
  }

  const fittedSlots: PlanSlot[] = [];
  let cursor = startMin;
  let totalScheduledMinutes = 0;

  for (const slot of slots) {
    const remaining = endMin - cursor;
    if (remaining < 5) break;

    const requested = Math.max(
      5,
      Math.min(240, Math.round(slot.estimatedMinutes || (slot.type === 'break' ? 10 : 30)))
    );
    const allocated = Math.min(requested, remaining);
    if (slot.type === 'task' && allocated < 10) break;

    fittedSlots.push({
      ...slot,
      estimatedMinutes: allocated,
      scheduledStart: minutesToTimeKey(cursor),
      scheduledEnd: minutesToTimeKey(cursor + allocated),
      steps: Array.isArray(slot.steps) ? slot.steps.slice(0, 12) : [],
    });

    cursor += allocated;
    totalScheduledMinutes += allocated;
  }

  return { fittedSlots, totalScheduledMinutes, maxAvailableMinutes };
}
