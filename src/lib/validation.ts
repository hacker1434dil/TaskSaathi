import { LIMITS, type PlanSlot, type Subtask, type TaskCategory, type TaskPriority } from '../types';

const DATE_RE = /^$|^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^$|^([01]\d|2[0-3]):[0-5]\d$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?Z?)?$/;

export function sanitizeString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function sanitizeDateKey(val: string): string {
  const trimmed = val.trim().slice(0, 10);
  if (!trimmed) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

export function sanitizeTimeKey(val: string): string {
  const trimmed = val.trim().slice(0, 5);
  if (!trimmed) return '';
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed) ? trimmed : '';
}

export function sanitizeReminderTime(val: string): string {
  const normalized = val.trim().replace(' ', 'T').slice(0, 32);
  if (!normalized) return '';
  return DATETIME_RE.test(normalized) ? normalized : '';
}

export function validateTaskInput(input: {
  title: string;
  description: string;
  notes: string;
  dueDate: string;
  dueTime: string;
  estimatedMinutes: number;
  category: TaskCategory;
  priority: TaskPriority;
}): string | null {
  const title = input.title.trim();
  if (!title) return 'Task title is required.';
  if (title.length > LIMITS.titleMax) return `Title must be ${LIMITS.titleMax} characters or fewer.`;
  if (input.description.length > LIMITS.descriptionMax) {
    return `Description must be ${LIMITS.descriptionMax} characters or fewer.`;
  }
  if (input.notes.length > LIMITS.notesMax) {
    return `Notes must be ${LIMITS.notesMax} characters or fewer.`;
  }
  if (!DATE_RE.test(input.dueDate)) return 'Please choose a valid due date.';
  if (!TIME_RE.test(input.dueTime)) return 'Please choose a valid due time (HH:MM).';
  if (!Number.isFinite(input.estimatedMinutes) || input.estimatedMinutes < 0 || input.estimatedMinutes > 1440) {
    return 'Estimated duration must be between 0 and 1440 minutes.';
  }
  return null;
}

export function sanitizeSubtasks(subtasks: Subtask[]): Subtask[] {
  return subtasks
    .filter((st) => st.title.trim().length > 0)
    .slice(0, LIMITS.subtasksMax)
    .map((st, idx) => ({
      id: (st.id || `st-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `st-${idx + 1}`,
      title: st.title.trim().slice(0, LIMITS.subtaskTitleMax),
      completed: Boolean(st.completed),
    }));
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minutesToHhmm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Sanitizes plan slots and guarantees non-overlapping sequential time windows
 * within [00:00, 23:59]. If a slot overlaps the previous slot, it is shifted
 * forward immediately after the previous slot ends.
 */
export function sanitizeSlots(slots: PlanSlot[]): PlanSlot[] {
  let prevEndMinutes = 0;
  const result: PlanSlot[] = [];

  for (let idx = 0; idx < Math.min(slots.length, LIMITS.planSlotsMax); idx++) {
    const slot = slots[idx];
    const rawStart =
      TIME_RE.test(slot.scheduledStart) && slot.scheduledStart ? slot.scheduledStart : '09:00';
    let startMin = Math.max(prevEndMinutes, hhmmToMinutes(rawStart));
    if (startMin >= 23 * 60 + 55) {
      break;
    }

    const safeEstimated = Math.max(1, Math.min(600, Math.round(slot.estimatedMinutes || 30)));
    const rawEndValid = TIME_RE.test(slot.scheduledEnd) && slot.scheduledEnd ? slot.scheduledEnd : '';
    const requestedDur =
      rawEndValid && hhmmToMinutes(rawEndValid) > hhmmToMinutes(rawStart)
        ? hhmmToMinutes(rawEndValid) - hhmmToMinutes(rawStart)
        : safeEstimated;
    const endMin = Math.min(23 * 60 + 59, startMin + requestedDur);
    if (endMin <= startMin) break;

    prevEndMinutes = endMin;

    result.push({
      id: (slot.id || `slot-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `slot-${idx + 1}`,
      title: sanitizeString(slot.title, LIMITS.planTitleMax) || `Slot ${idx + 1}`,
      type: slot.type === 'break' ? 'break' : 'task',
      priority: slot.priority === 'high' || slot.priority === 'low' ? slot.priority : 'medium',
      estimatedMinutes: safeEstimated,
      scheduledStart: minutesToHhmm(startMin),
      scheduledEnd: minutesToHhmm(endMin),
      steps: (slot.steps || [])
        .map((s) => sanitizeString(s, LIMITS.slotStepMax))
        .filter(Boolean)
        .slice(0, 12),
    });
  }

  return result;
}

export function detectSlotOverlaps(
  slots: ReadonlyArray<Pick<PlanSlot, 'scheduledStart' | 'scheduledEnd' | 'title'>>
): Array<{ firstIndex: number; secondIndex: number; firstTitle: string; secondTitle: string }> {
  const ordered = slots
    .map((slot, index) => ({
      index,
      title: slot.title,
      start: hhmmToMinutes(slot.scheduledStart),
      end: hhmmToMinutes(slot.scheduledEnd),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  const overlaps: Array<{
    firstIndex: number;
    secondIndex: number;
    firstTitle: string;
    secondTitle: string;
  }> = [];

  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (curr.start < prev.end) {
      overlaps.push({
        firstIndex: prev.index,
        secondIndex: curr.index,
        firstTitle: prev.title,
        secondTitle: curr.title,
      });
    }
  }
  return overlaps;
}

export function normalizeTaskDedupeKey(title: string, dueDate: string): string {
  const cleanTitle = title.trim().toLowerCase().replace(/\s+/g, ' ');
  const cleanDate = sanitizeDateKey(dueDate || '');
  return `${cleanTitle}::${cleanDate}`;
}

export function buildExistingTaskKeySet(
  tasks: ReadonlyArray<{ title: string; dueDate: string; status?: string }>
): Set<string> {
  const keys = new Set<string>();
  for (const t of tasks) {
    if (t.status === 'completed') continue;
    const key = normalizeTaskDedupeKey(t.title, t.dueDate || '');
    if (key !== '::') keys.add(key);
  }
  return keys;
}

export function deduplicateTaskCandidates<T>(
  candidates: ReadonlyArray<T>,
  extractFields: (item: T) => { title: string; dueDate: string },
  existingTasks: ReadonlyArray<{ title: string; dueDate: string; status?: string }>
): { unique: T[]; skippedCount: number } {
  const seen = buildExistingTaskKeySet(existingTasks);
  const unique: T[] = [];
  let skippedCount = 0;

  for (const item of candidates) {
    const { title, dueDate } = extractFields(item);
    const key = normalizeTaskDedupeKey(title, dueDate);
    if (seen.has(key)) {
      skippedCount += 1;
      continue;
    }
    seen.add(key);
    unique.push(item);
  }

  return { unique, skippedCount };
}

