import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildReminderDeliveryKey,
  computeReminderTransitionOnToggle,
  findDuePendingReminders,
  getCanonicalReminderId,
  getDisplayableReminderTasks,
  resolveReminderStatusOnSave,
} from '../src/lib/reminders.ts';
import {
  isValidTimeString,
  minutesToTime,
  recalculateSlotDuration,
  timeToMinutes,
  validateSchedule,
} from '../src/lib/planner.ts';
import { persistFocusSessionSafely } from '../src/lib/focus.ts';
import type { PlanSlot } from '../src/types.ts';

function makeSlot(overrides: Partial<PlanSlot> = {}): PlanSlot {
  return {
    id: overrides.id ?? 'slot-1',
    title: overrides.title ?? 'Study Java',
    type: overrides.type ?? 'task',
    priority: overrides.priority ?? 'high',
    estimatedMinutes: overrides.estimatedMinutes ?? 60,
    scheduledStart: overrides.scheduledStart ?? '09:00',
    scheduledEnd: overrides.scheduledEnd ?? '10:00',
    steps: overrides.steps ?? [],
  };
}

// ---------- A. Reminder Management ----------

test('canonical reminder IDs are deterministic and Firestore-safe', () => {
  assert.equal(getCanonicalReminderId('task_abc-123'), 'rem_task_abc-123');
  assert.equal(getCanonicalReminderId('task/with spaces'), 'rem_task_with_spaces');
  assert.equal(getCanonicalReminderId('a'.repeat(200)).length, 128);
});

test('resolveReminderStatusOnSave handles create, edit, reschedule, clear, and completed tasks', () => {
  // Create without reminder
  assert.equal(resolveReminderStatusOnSave(null, ''), 'none');
  // Create with reminder
  assert.equal(resolveReminderStatusOnSave(null, '2026-12-25T10:00'), 'scheduled');
  // Edit without changing reminderTime preserves delivered status
  assert.equal(
    resolveReminderStatusOnSave(
      { reminderTime: '2026-12-25T10:00', reminderStatus: 'delivered', status: 'pending' },
      '2026-12-25T10:00'
    ),
    'delivered'
  );
  // Reschedule resets delivered reminder back to scheduled
  assert.equal(
    resolveReminderStatusOnSave(
      { reminderTime: '2026-12-25T10:00', reminderStatus: 'delivered', status: 'pending' },
      '2026-12-25T11:30'
    ),
    'scheduled'
  );
  // Clearing reminder resets to none
  assert.equal(
    resolveReminderStatusOnSave(
      { reminderTime: '2026-12-25T10:00', reminderStatus: 'scheduled', status: 'pending' },
      ''
    ),
    'none'
  );
  // Editing a completed task with a new reminder does not schedule it
  assert.equal(
    resolveReminderStatusOnSave(
      { reminderTime: '2026-12-25T10:00', reminderStatus: 'none', status: 'completed' },
      '2026-12-25T12:00'
    ),
    'none'
  );
  // Editing a completed task with an already-delivered reminder keeps delivered history
  assert.equal(
    resolveReminderStatusOnSave(
      { reminderTime: '2026-12-25T10:00', reminderStatus: 'delivered', status: 'completed' },
      '2026-12-25T10:00'
    ),
    'delivered'
  );
});

test('findDuePendingReminders prevents duplicates, ignores completed tasks, and supports rescheduling', () => {
  const pastTime = '2026-12-25T09:00';
  const rescheduledTime = '2026-12-25T09:30';
  const futureTime = '2026-12-25T15:00';
  const nowMs = new Date('2026-12-25T10:00').getTime();

  const tasks = [
    { id: 't1', title: 'Due task', status: 'pending' as const, reminderTime: pastTime, reminderStatus: 'scheduled' as const },
    { id: 't2', title: 'Completed task', status: 'completed' as const, reminderTime: pastTime, reminderStatus: 'scheduled' as const },
    { id: 't3', title: 'Already delivered', status: 'pending' as const, reminderTime: pastTime, reminderStatus: 'delivered' as const },
    { id: 't4', title: 'Future task', status: 'pending' as const, reminderTime: futureTime, reminderStatus: 'scheduled' as const },
    { id: 't5', title: 'Invalid time', status: 'pending' as const, reminderTime: 'not-a-date', reminderStatus: 'scheduled' as const },
  ];

  const deliveredKeys = new Set<string>();
  const firstRun = findDuePendingReminders(tasks, nowMs, deliveredKeys);
  assert.equal(firstRun.length, 1);
  assert.equal(firstRun[0].taskId, 't1');

  // Marking delivered prevents duplicate notification for the same reminder time
  deliveredKeys.add(firstRun[0].deliveryKey);
  assert.equal(findDuePendingReminders(tasks, nowMs, deliveredKeys).length, 0);

  // Rescheduling the same task ID to a new timestamp produces a new delivery key and delivers again
  const rescheduledTask = {
    ...tasks[0],
    reminderTime: rescheduledTime,
    reminderStatus: 'scheduled' as const,
  };
  const newKey = buildReminderDeliveryKey(rescheduledTask.id, rescheduledTime);
  assert.notEqual(newKey, firstRun[0].deliveryKey);
  const afterReschedule = findDuePendingReminders([rescheduledTask], nowMs, deliveredKeys);
  assert.equal(afterReschedule.length, 1);
  assert.equal(afterReschedule[0].deliveryKey, newKey);
});

test('computeReminderTransitionOnToggle and getDisplayableReminderTasks keep status accurate', () => {
  assert.deepEqual(
    computeReminderTransitionOnToggle({ reminderTime: '2026-12-25T10:00', reminderStatus: 'scheduled' }, 'completed'),
    { nextTaskReminderStatus: 'none', reminderDocAction: 'dismiss' }
  );
  assert.deepEqual(
    computeReminderTransitionOnToggle({ reminderTime: '2026-12-25T10:00', reminderStatus: 'none' }, 'pending'),
    { nextTaskReminderStatus: 'scheduled', reminderDocAction: 'schedule' }
  );
  assert.deepEqual(
    computeReminderTransitionOnToggle({ reminderTime: '2026-12-25T10:00', reminderStatus: 'delivered' }, 'completed'),
    { nextTaskReminderStatus: 'delivered', reminderDocAction: 'none' }
  );
  assert.deepEqual(
    computeReminderTransitionOnToggle({ reminderTime: '', reminderStatus: 'none' }, 'completed'),
    { nextTaskReminderStatus: 'none', reminderDocAction: 'none' }
  );

  const visible = getDisplayableReminderTasks([
    { status: 'pending' as const, reminderTime: '2026-12-25T10:00', reminderStatus: 'scheduled' as const },
    { status: 'completed' as const, reminderTime: '2026-12-25T10:00', reminderStatus: 'none' as const },
    { status: 'completed' as const, reminderTime: '2026-12-25T09:00', reminderStatus: 'delivered' as const },
    { status: 'pending' as const, reminderTime: '', reminderStatus: 'none' as const },
  ]);
  assert.equal(visible.length, 2);
});

// ---------- B. AI Planner ----------

test('time utilities and recalculateSlotDuration recalculate edited slots accurately', () => {
  assert.equal(isValidTimeString('09:05'), true);
  assert.equal(isValidTimeString('24:00'), false);
  assert.equal(timeToMinutes('09:30'), 570);
  assert.equal(minutesToTime(570), '09:30');

  const resized = recalculateSlotDuration(
    makeSlot({ scheduledStart: '09:00', scheduledEnd: '10:45', estimatedMinutes: 60 })
  );
  assert.equal(resized.estimatedMinutes, 105);

  const invalid = recalculateSlotDuration(
    makeSlot({ scheduledStart: '11:00', scheduledEnd: '10:00', estimatedMinutes: 60 })
  );
  assert.equal(invalid.estimatedMinutes, 60);
});

test('validateSchedule accepts valid back-to-back slots and catches invalid ranges/overlaps/bounds', () => {
  const validPlan = [
    makeSlot({ id: 's1', title: 'Assignment', scheduledStart: '09:00', scheduledEnd: '10:30' }),
    makeSlot({ id: 's2', title: 'Break', type: 'break', scheduledStart: '10:30', scheduledEnd: '10:45', estimatedMinutes: 15 }),
    makeSlot({ id: 's3', title: 'Presentation', scheduledStart: '10:45', scheduledEnd: '12:00', estimatedMinutes: 75 }),
  ];
  assert.equal(validateSchedule(validPlan, '09:00', '18:00').valid, true);

  // Overlapping slots (even when supplied out of chronological order)
  const overlapping = [
    makeSlot({ id: 's2', title: 'Java Study', scheduledStart: '10:00', scheduledEnd: '11:30' }),
    makeSlot({ id: 's1', title: 'Assignment', scheduledStart: '09:00', scheduledEnd: '10:15' }),
  ];
  const overlapResult = validateSchedule(overlapping, '09:00', '18:00');
  assert.equal(overlapResult.valid, false);
  assert.ok(overlapResult.slotErrors.s1?.some((m) => m.includes('overlaps')));
  assert.ok(overlapResult.slotErrors.s2?.some((m) => m.includes('overlaps')));

  // End time before or equal to start time
  const reversed = [makeSlot({ id: 's1', title: 'Workout', scheduledStart: '14:00', scheduledEnd: '13:30' })];
  assert.equal(validateSchedule(reversed, '09:00', '18:00').valid, false);
  const zeroLen = [makeSlot({ id: 's1', title: 'Workout', scheduledStart: '14:00', scheduledEnd: '14:00' })];
  assert.equal(validateSchedule(zeroLen, '09:00', '18:00').valid, false);

  // Invalid HH:MM format
  const badFormat = [makeSlot({ id: 's1', title: 'Read', scheduledStart: '9:00', scheduledEnd: '10:00' })];
  assert.equal(validateSchedule(badFormat, '09:00', '18:00').valid, false);

  // Outside working hours (before start and after end)
  const outOfBounds = [
    makeSlot({ id: 's1', title: 'Early Task', scheduledStart: '08:30', scheduledEnd: '09:30' }),
    makeSlot({ id: 's2', title: 'Late Task', scheduledStart: '17:30', scheduledEnd: '18:30' }),
  ];
  const boundsResult = validateSchedule(outOfBounds, '09:00', '18:00');
  assert.equal(boundsResult.valid, false);
  assert.ok(boundsResult.slotErrors.s1?.some((m) => m.includes('before your available start')));
  assert.ok(boundsResult.slotErrors.s2?.some((m) => m.includes('after your available end')));

  // Invalid working hours window
  assert.equal(validateSchedule(validPlan, '18:00', '09:00').valid, false);
  // Empty title
  assert.equal(validateSchedule([makeSlot({ id: 's1', title: '   ' })], '09:00', '18:00').valid, false);
});

// ---------- C. Focus Mode Persistence ----------

test('persistFocusSessionSafely awaits async save completion before returning ok', async () => {
  const events: string[] = [];
  const saveFn = async () => {
    events.push('write-started');
    await new Promise((resolve) => setTimeout(resolve, 25));
    events.push('write-finished');
  };

  const result = await persistFocusSessionSafely(saveFn, { mode: 'focus', durationMinutes: 25 });
  events.push('after-await');

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(events, ['write-started', 'write-finished', 'after-await']);
});

test('persistFocusSessionSafely captures rejected writes without unhandled promise rejections', async () => {
  const failingSave = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    throw new Error('Missing or insufficient permissions.');
  };

  const result = await persistFocusSessionSafely(failingSave, { mode: 'focus', durationMinutes: 25 });
  assert.deepEqual(result, { ok: false, error: 'Missing or insufficient permissions.' });

  const nonErrorFail = async () => {
    throw 'offline';
  };
  const fallbackResult = await persistFocusSessionSafely(nonErrorFail, { mode: 'focus', durationMinutes: 25 });
  assert.equal(fallbackResult.ok, false);
  assert.ok(fallbackResult.error.length > 0);
});

// ---------- D. QA Regression Checks ----------

test('sanitizeDateKey and sanitizeTimeKey strip invalid AI outputs before Firestore writes', async () => {
  const { sanitizeDateKey, sanitizeTimeKey } = await import('../src/lib/validation.ts');
  assert.equal(sanitizeDateKey('2026-12-25'), '2026-12-25');
  assert.equal(sanitizeDateKey('tomorrow'), '');
  assert.equal(sanitizeDateKey('25/12/2026'), '');
  assert.equal(sanitizeTimeKey('09:45'), '09:45');
  assert.equal(sanitizeTimeKey('23:59'), '23:59');
  assert.equal(sanitizeTimeKey('24:00'), '');
  assert.equal(sanitizeTimeKey('5pm'), '');
});

test('getTimestampMillis sorts Firestore-like timestamps chronologically', async () => {
  const { getTimestampMillis } = await import('../src/lib/dates.ts');
  const older = { seconds: 1700000000, nanoseconds: 0 };
  const newer = { toMillis: () => 1700000500123 };
  const dateObj = new Date(1700000200000);

  assert.equal(getTimestampMillis(older), 1700000000000);
  assert.equal(getTimestampMillis(newer), 1700000500123);
  assert.equal(getTimestampMillis(dateObj), 1700000200000);
  assert.equal(getTimestampMillis(null), 0);
  assert.equal(getTimestampMillis({}), 0);

  const sorted = [older, newer, dateObj].sort((a, b) => getTimestampMillis(b) - getTimestampMillis(a));
  assert.equal(sorted[0], newer);
  assert.equal(sorted[1], dateObj);
  assert.equal(sorted[2], older);
});

test('validateSchedule handles exact 15-minute window and empty slot list', () => {
  const fifteenMinSlot = [
    makeSlot({ id: 's1', title: 'Quick review', scheduledStart: '09:00', scheduledEnd: '09:15', estimatedMinutes: 15 }),
  ];
  assert.equal(validateSchedule(fifteenMinSlot, '09:00', '09:15').valid, true);
  assert.equal(validateSchedule([], '09:00', '18:00').valid, false);
});

// ---------- E. Mission Assistant Helpers ----------

test('resolveTaskStage and stage navigation follow the 5-stage Mission Board workflow', async () => {
  const { resolveTaskStage, getNextMissionStage, getPrevMissionStage } = await import('../src/lib/missions.ts');
  const baseTask = {
    id: 'm1',
    ownerId: 'u1',
    title: 'Revise DBMS joins',
    description: '',
    notes: '',
    priority: 'high' as const,
    status: 'pending' as const,
    category: 'Study' as const,
    dueDate: '',
    dueTime: '',
    reminderTime: '',
    reminderStatus: 'none' as const,
    estimatedMinutes: 0,
    subtasks: [],
    completedDateKey: '',
    isDemo: false,
  };

  assert.equal(resolveTaskStage(baseTask), 'captured');
  assert.equal(resolveTaskStage({ ...baseTask, dueDate: '2026-12-26', estimatedMinutes: 45 }), 'reviewed');
  assert.equal(resolveTaskStage(baseTask, undefined, new Set(['revise dbms joins'])), 'planned');
  assert.equal(
    resolveTaskStage({
      ...baseTask,
      subtasks: [{ id: 's1', title: 'Read chapter', completed: true }],
    }),
    'in_progress'
  );
  assert.equal(resolveTaskStage({ ...baseTask, status: 'completed' }), 'completed');

  assert.equal(getNextMissionStage('captured'), 'reviewed');
  assert.equal(getNextMissionStage('completed'), null);
  assert.equal(getPrevMissionStage('captured'), null);
  assert.equal(getPrevMissionStage('in_progress'), 'planned');
});

test('rankTopMissions, buildReplanPromptFromTasks, and buildPlainTextRecap stay grounded in real data', async () => {
  const {
    rankTopMissions,
    buildWeeklyHorizon,
    buildReplanPromptFromTasks,
    buildPlainTextRecap,
  } = await import('../src/lib/missions.ts');

  const today = '2026-12-26';
  const tasks = [
    {
      id: 't-low',
      ownerId: 'u1',
      title: 'Clean desk',
      description: '',
      notes: '',
      priority: 'low' as const,
      status: 'pending' as const,
      category: 'Personal' as const,
      dueDate: '2026-12-30',
      dueTime: '',
      reminderTime: '',
      reminderStatus: 'none' as const,
      estimatedMinutes: 20,
      subtasks: [],
      completedDateKey: '',
      isDemo: false,
    },
    {
      id: 't-overdue',
      ownerId: 'u1',
      title: 'Submit OS lab report',
      description: '',
      notes: '',
      priority: 'high' as const,
      status: 'pending' as const,
      category: 'Study' as const,
      dueDate: '2026-12-25',
      dueTime: '17:00',
      reminderTime: '',
      reminderStatus: 'none' as const,
      estimatedMinutes: 60,
      subtasks: [],
      completedDateKey: '',
      isDemo: false,
    },
    {
      id: 't-done',
      ownerId: 'u1',
      title: 'Morning run',
      description: '',
      notes: '',
      priority: 'medium' as const,
      status: 'completed' as const,
      category: 'Health' as const,
      dueDate: today,
      dueTime: '',
      reminderTime: '',
      reminderStatus: 'none' as const,
      estimatedMinutes: 30,
      subtasks: [],
      completedDateKey: today,
      isDemo: false,
    },
  ];

  const ranked = rankTopMissions(tasks, {}, null, 3, today);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].task.id, 't-overdue');
  assert.ok(ranked[0].reason.includes('Past its target deadline'));

  const horizon = buildWeeklyHorizon(tasks, 0, 7);
  assert.equal(horizon.length, 7);

  const replan = buildReplanPromptFromTasks(tasks, today);
  assert.ok(replan.naturalLanguageInput.includes('Submit OS lab report'));
  assert.ok(!replan.naturalLanguageInput.includes('Morning run'));

  const recap = buildPlainTextRecap({
    dateLabel: 'Saturday, 26 December 2026',
    completedToday: [tasks[2]],
    pendingToday: [tasks[1]],
    focusMinutesToday: 45,
  });
  assert.ok(recap.includes('Focus logged today: 45 min'));
  assert.ok(recap.includes('[x] Morning run'));
  assert.ok(recap.includes('[ ] Submit OS lab report'));
});


