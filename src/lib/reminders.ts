import type { ReminderStatus, TaskItem, TaskStatus } from '../types';

export function getCanonicalReminderId(taskId: string): string {
  const safe = taskId.replace(/[^a-zA-Z0-9_\-]/g, '_');
  return `rem_${safe}`.slice(0, 128);
}

/**
 * Keys reminder delivery by both task ID and exact scheduled reminder time so
 * rescheduling a task to a new timestamp allows delivery again without losing
 * duplicate protection for the current schedule.
 */
export function buildReminderDeliveryKey(taskId: string, reminderTime: string): string {
  return `${taskId}::${reminderTime.trim()}`;
}

export function resolveReminderStatusOnSave(
  previousTask: Pick<TaskItem, 'reminderTime' | 'reminderStatus' | 'status'> | null,
  nextReminderTime: string,
  nextTaskStatus?: TaskStatus
): ReminderStatus {
  const trimmedNext = nextReminderTime.trim();
  if (!trimmedNext) {
    return 'none';
  }

  const effectiveStatus: TaskStatus = nextTaskStatus ?? previousTask?.status ?? 'pending';
  if (effectiveStatus === 'completed') {
    if (
      previousTask &&
      previousTask.reminderTime.trim() === trimmedNext &&
      previousTask.reminderStatus === 'delivered'
    ) {
      return 'delivered';
    }
    return 'none';
  }

  if (previousTask && previousTask.reminderTime.trim() === trimmedNext) {
    return previousTask.reminderStatus === 'delivered' ? 'delivered' : 'scheduled';
  }

  return 'scheduled';
}

export function findDuePendingReminders(
  tasks: Array<Pick<TaskItem, 'id' | 'title' | 'status' | 'reminderTime' | 'reminderStatus'>>,
  nowMs: number,
  deliveredKeys: ReadonlySet<string>
): Array<{
  taskId: string;
  title: string;
  reminderTime: string;
  deliveryKey: string;
}> {
  const due: Array<{
    taskId: string;
    title: string;
    reminderTime: string;
    deliveryKey: string;
  }> = [];

  for (const task of tasks) {
    if (task.status !== 'pending') continue;
    const trimmed = task.reminderTime.trim();
    if (!trimmed) continue;
    if (task.reminderStatus !== 'scheduled') continue;

    const deliveryKey = buildReminderDeliveryKey(task.id, trimmed);
    if (deliveredKeys.has(deliveryKey)) continue;

    const targetMs = new Date(trimmed).getTime();
    if (Number.isNaN(targetMs) || targetMs > nowMs) continue;

    due.push({
      taskId: task.id,
      title: task.title,
      reminderTime: trimmed,
      deliveryKey,
    });
  }

  return due;
}

export function computeReminderTransitionOnToggle(
  task: Pick<TaskItem, 'reminderTime' | 'reminderStatus'>,
  nextStatus: TaskStatus
): {
  nextTaskReminderStatus: ReminderStatus;
  reminderDocAction: 'none' | 'dismiss' | 'schedule';
} {
  const hasReminderTime = Boolean(task.reminderTime.trim());
  if (!hasReminderTime) {
    return { nextTaskReminderStatus: 'none', reminderDocAction: 'none' };
  }

  if (nextStatus === 'completed') {
    if (task.reminderStatus === 'delivered') {
      return { nextTaskReminderStatus: 'delivered', reminderDocAction: 'none' };
    }
    return { nextTaskReminderStatus: 'none', reminderDocAction: 'dismiss' };
  }

  // Restoring task to pending
  if (task.reminderStatus === 'delivered') {
    return { nextTaskReminderStatus: 'delivered', reminderDocAction: 'none' };
  }
  return { nextTaskReminderStatus: 'scheduled', reminderDocAction: 'schedule' };
}

export function getDisplayableReminderTasks<
  T extends Pick<TaskItem, 'status' | 'reminderTime' | 'reminderStatus'>
>(tasks: T[]): T[] {
  return tasks.filter((task) => {
    if (!task.reminderTime.trim()) return false;
    if (task.reminderStatus === 'delivered') return true;
    return task.status === 'pending' && task.reminderStatus === 'scheduled';
  });
}
