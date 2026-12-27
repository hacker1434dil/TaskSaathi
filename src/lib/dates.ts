import type { FocusSessionItem, TaskItem } from '../types.ts';

export function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayDateKey(): string {
  return toDateKey(new Date());
}

export function formatGreeting(name?: string | null): string {
  const hour = new Date().getHours();
  const firstName = (name || 'there').split(' ')[0];
  if (hour < 12) return `Good morning, ${firstName}`;
  if (hour < 17) return `Good afternoon, ${firstName}`;
  return `Good evening, ${firstName}`;
}

export function formatCurrentDateLabel(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function formatDueLabel(dueDate: string, dueTime: string): string {
  if (!dueDate) return 'No due date';
  const today = todayDateKey();
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrow = toDateKey(tomorrowDate);

  let dayPart = dueDate;
  if (dueDate === today) {
    dayPart = 'Today';
  } else if (dueDate === tomorrow) {
    dayPart = 'Tomorrow';
  } else {
    const parsed = new Date(`${dueDate}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      dayPart = parsed.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }
  }
  return dueTime ? `${dayPart}, ${formatTimeLabel(dueTime)}` : dayPart;
}

export function formatTimeLabel(hhmm: string): string {
  if (!hhmm || !hhmm.includes(':')) return hhmm;
  const [hRaw, mRaw] = hhmm.split(':').map(Number);
  if (Number.isNaN(hRaw) || Number.isNaN(mRaw)) return hhmm;
  const period = hRaw >= 12 ? 'PM' : 'AM';
  const h = hRaw % 12 || 12;
  return `${h}:${String(mRaw).padStart(2, '0')} ${period}`;
}

export function isTaskOverdue(task: TaskItem): boolean {
  if (task.status === 'completed' || !task.dueDate) return false;
  const today = todayDateKey();
  if (task.dueDate < today) return true;
  if (task.dueDate === today && task.dueTime) {
    const now = new Date();
    const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    return task.dueTime < currentHHMM;
  }
  return false;
}

export function getLast7DayKeys(): Array<{ key: string; shortLabel: string; fullLabel: string }> {
  const result: Array<{ key: string; shortLabel: string; fullLabel: string }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    result.push({
      key: toDateKey(d),
      shortLabel: d.toLocaleDateString(undefined, { weekday: 'short' }),
      fullLabel: d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
    });
  }
  return result;
}

export function calculateStreakDays(tasks: TaskItem[], sessions: FocusSessionItem[]): number {
  const activeDates = new Set<string>();
  for (const t of tasks) {
    if (t.status === 'completed' && t.completedDateKey) activeDates.add(t.completedDateKey);
  }
  for (const s of sessions) {
    if (s.mode === 'focus' && s.dateKey) activeDates.add(s.dateKey);
  }

  let streak = 0;
  const cursor = new Date();
  // Allow streak to stay alive if today has nothing yet but yesterday did
  const todayKey = toDateKey(cursor);
  if (!activeDates.has(todayKey)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (activeDates.has(toDateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export function getMotivationalMessage(percentComplete: number, totalToday: number): string {
  if (totalToday === 0) {
    return 'A clear slate is a calm start. Pick one small task to kick off your day.';
  }
  if (percentComplete === 100) {
    return 'You completed every planned task for today. Take a well-earned breather.';
  }
  if (percentComplete >= 75) {
    return 'Strong momentum today. Just a little more to wrap up cleanly.';
  }
  if (percentComplete >= 40) {
    return 'Steady progress adds up fast. Focus on the next small step.';
  }
  if (percentComplete > 0) {
    return 'Great start—getting the first task done breaks the inertia.';
  }
  return 'Small steps. Real progress. Start with the easiest five-minute win.';
}

export function getTimestampMillis(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'object') {
    const maybe = val as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof maybe.toMillis === 'function') {
      try {
        const ms = maybe.toMillis();
        if (Number.isFinite(ms)) return ms;
      } catch {
        // ignore invalid timestamp object
      }
    }
    if (typeof maybe.seconds === 'number' && Number.isFinite(maybe.seconds)) {
      const nanos = typeof maybe.nanoseconds === 'number' ? maybe.nanoseconds : 0;
      return maybe.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return 0;
}

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}
