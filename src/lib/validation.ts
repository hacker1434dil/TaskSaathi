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

export function sanitizeSlots(slots: PlanSlot[]): PlanSlot[] {
  return slots.slice(0, LIMITS.planSlotsMax).map((slot, idx) => {
    const start = TIME_RE.test(slot.scheduledStart) && slot.scheduledStart ? slot.scheduledStart : '09:00';
    let end = TIME_RE.test(slot.scheduledEnd) && slot.scheduledEnd ? slot.scheduledEnd : '09:30';
    if (end <= start) {
      const [h, m] = start.split(':').map(Number);
      const bumped = Math.min(23 * 60 + 59, h * 60 + m + 30);
      end = `${String(Math.floor(bumped / 60)).padStart(2, '0')}:${String(bumped % 60).padStart(2, '0')}`;
    }
    return {
      id: (slot.id || `slot-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `slot-${idx + 1}`,
      title: sanitizeString(slot.title, LIMITS.planTitleMax) || `Slot ${idx + 1}`,
      type: slot.type === 'break' ? 'break' : 'task',
      priority: slot.priority === 'high' || slot.priority === 'low' ? slot.priority : 'medium',
      estimatedMinutes: Math.max(1, Math.min(600, Math.round(slot.estimatedMinutes || 30))),
      scheduledStart: start,
      scheduledEnd: end,
      steps: (slot.steps || [])
        .map((s) => sanitizeString(s, LIMITS.slotStepMax))
        .filter(Boolean)
        .slice(0, 12),
    };
  });
}
