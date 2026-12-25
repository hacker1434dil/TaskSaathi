import type { PlanSlot } from '../types';

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTimeString(value: string): boolean {
  return HH_MM_REGEX.test(value.trim());
}

export function timeToMinutes(hhmm: string): number {
  const trimmed = hhmm.trim();
  if (!isValidTimeString(trimmed)) return NaN;
  const [h, m] = trimmed.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function recalculateSlotDuration(slot: PlanSlot): PlanSlot {
  const startMin = timeToMinutes(slot.scheduledStart);
  const endMin = timeToMinutes(slot.scheduledEnd);
  if (Number.isNaN(startMin) || Number.isNaN(endMin) || endMin <= startMin) {
    return slot;
  }
  return {
    ...slot,
    estimatedMinutes: endMin - startMin,
  };
}

export interface ScheduleValidationResult {
  valid: boolean;
  errors: string[];
  slotErrors: Record<string, string[]>;
}

export function validateSchedule(
  slots: PlanSlot[],
  availableStart: string,
  availableEnd: string
): ScheduleValidationResult {
  const errors: string[] = [];
  const slotErrors: Record<string, string[]> = {};

  const pushSlotError = (slotId: string, message: string) => {
    if (!slotErrors[slotId]) slotErrors[slotId] = [];
    if (!slotErrors[slotId].includes(message)) {
      slotErrors[slotId].push(message);
    }
    if (!errors.includes(message)) {
      errors.push(message);
    }
  };

  const windowStart = timeToMinutes(availableStart);
  const windowEnd = timeToMinutes(availableEnd);

  if (Number.isNaN(windowStart) || Number.isNaN(windowEnd)) {
    errors.push('Available working hours must use valid HH:MM start and end times.');
    return { valid: false, errors, slotErrors };
  }

  if (windowEnd <= windowStart) {
    errors.push('Available end time must be later than the start time.');
    return { valid: false, errors, slotErrors };
  }

  if (slots.length === 0) {
    errors.push('Schedule must contain at least one time slot.');
    return { valid: false, errors, slotErrors };
  }

  const parsedRanges: Array<{
    slot: PlanSlot;
    startMin: number;
    endMin: number;
  }> = [];

  for (const slot of slots) {
    const label = slot.title.trim() || 'Untitled slot';
    if (!slot.title.trim()) {
      pushSlotError(slot.id, 'Every slot must have a title.');
    }

    const startMin = timeToMinutes(slot.scheduledStart);
    const endMin = timeToMinutes(slot.scheduledEnd);

    if (Number.isNaN(startMin) || Number.isNaN(endMin)) {
      pushSlotError(slot.id, `"${label}" must have valid start and end times (HH:MM).`);
      continue;
    }

    if (endMin <= startMin) {
      pushSlotError(slot.id, `"${label}" end time must be later than its start time.`);
      continue;
    }

    if (startMin < windowStart) {
      pushSlotError(
        slot.id,
        `"${label}" starts at ${slot.scheduledStart}, before your available start (${availableStart}).`
      );
    }

    if (endMin > windowEnd) {
      pushSlotError(
        slot.id,
        `"${label}" ends at ${slot.scheduledEnd}, after your available end (${availableEnd}).`
      );
    }

    parsedRanges.push({ slot, startMin, endMin });
  }

  parsedRanges.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  for (let i = 1; i < parsedRanges.length; i++) {
    const prev = parsedRanges[i - 1];
    const curr = parsedRanges[i];
    if (curr.startMin < prev.endMin) {
      const prevLabel = prev.slot.title.trim() || 'Untitled slot';
      const currLabel = curr.slot.title.trim() || 'Untitled slot';
      const msg = `"${prevLabel}" (${prev.slot.scheduledStart}–${prev.slot.scheduledEnd}) overlaps with "${currLabel}" (${curr.slot.scheduledStart}–${curr.slot.scheduledEnd}).`;
      pushSlotError(prev.slot.id, msg);
      pushSlotError(curr.slot.id, msg);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    slotErrors,
  };
}
