import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

/**
 * Automated Cloud Firestore Security Rules test suite using @firebase/rules-unit-testing.
 *
 * Isolation guarantees:
 * - Always runs against an offline `demo-*` project ID inside the local Firestore Emulator.
 * - Never reads, writes, or deploys to production Firebase.
 *
 * Run via:
 *   npm run test:rules
 * (Requires Java 25+ installed locally or in CI for firebase-tools 16+.)
 */

const DEMO_PROJECT_ID = 'demo-tasksaathi';
const RULES_PATH = path.resolve('firestore.rules');

const ALICE_UID = 'user_alice';
const BOB_UID = 'user_bob';
const UNVERIFIED_UID = 'user_unverified';

let testEnv: RulesTestEnvironment;

function makeUserDoc(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    uid,
    email: `${uid}@example.com`,
    displayName: `Test User ${uid}`,
    photoURL: 'https://example.com/avatar.png',
    demoSeeded: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makePreferencesDoc(uid: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId: uid,
    preferredLanguage: 'en-IN',
    ttsSpeaker: 'shubh_enhi_ads',
    ttsAutoSpeak: false,
    theme: 'light',
    notificationsEnabled: true,
    defaultFocusMinutes: 25,
    defaultShortBreakMinutes: 5,
    defaultLongBreakMinutes: 15,
    workdayStart: '09:00',
    workdayEnd: '18:00',
    preferredBreakMinutes: 10,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeTaskDoc(ownerId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    title: 'Revise Data Structures',
    description: 'Review AVL tree rotations and BST deletion cases.',
    notes: 'Focus on time complexity proofs.',
    priority: 'high',
    status: 'pending',
    category: 'Study',
    dueDate: '2026-12-28',
    dueTime: '17:00',
    reminderTime: '2026-12-28T16:30',
    reminderStatus: 'scheduled',
    estimatedMinutes: 60,
    subtasks: [{ id: 'sub_1', title: 'Sketch LL/RR/LR/RL rotations', completed: false }],
    completedDateKey: '',
    isDemo: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeDailyPlanDoc(ownerId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    planTitle: 'Focused Study Plan',
    summary: 'Two deep-work blocks with a short break.',
    targetDate: '2026-12-28',
    availableStart: '09:00',
    availableEnd: '18:00',
    slots: [],
    accepted: true,
    isDemo: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeSlotDoc(ownerId: string, planId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    planId,
    title: 'Deep Work: Trees & Graphs',
    type: 'task',
    priority: 'high',
    estimatedMinutes: 60,
    scheduledStart: '09:00',
    scheduledEnd: '10:00',
    steps: ['Read notes for 10 min', 'Solve 3 practice problems'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeDocumentSourceDoc(ownerId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    title: 'CS301 Mid-Sem Syllabus',
    filename: 'cs301_syllabus.pdf',
    docType: 'syllabus',
    subject: 'Data Structures',
    jobId: 'job_12345',
    status: 'indexed',
    pageCount: 4,
    chunkCount: 8,
    summary: 'Covers trees, graphs, sorting, and dynamic programming.',
    topics: ['Binary Trees', 'AVL Rotations', 'Shortest Paths'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeFocusSessionDoc(ownerId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    taskId: 'task_1',
    taskTitle: 'Revise Data Structures',
    mode: 'focus',
    durationMinutes: 25,
    completedMinutes: 25,
    dateKey: '2026-12-27',
    createdAt: serverTimestamp(),
    ...overrides,
  };
}

function aliceCtx() {
  return testEnv.authenticatedContext(ALICE_UID, {
    email: 'alice@example.com',
    email_verified: true,
  });
}

function bobCtx() {
  return testEnv.authenticatedContext(BOB_UID, {
    email: 'bob@example.com',
    email_verified: true,
  });
}

function unverifiedCtx() {
  return testEnv.authenticatedContext(UNVERIFIED_UID, {
    email: 'unverified@example.com',
    email_verified: false,
  });
}

function unauthCtx() {
  return testEnv.unauthenticatedContext();
}

before(async () => {
  const hostEnv = process.env.FIRESTORE_EMULATOR_HOST;
  const [host, portStr] = hostEnv ? hostEnv.split(':') : ['127.0.0.1', '8080'];
  const port = Number(portStr) || 8080;

  testEnv = await initializeTestEnvironment({
    projectId: DEMO_PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(RULES_PATH, 'utf-8'),
      host,
      port,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

// =====================================================================
// A. Authentication
// =====================================================================

test('A1: unauthenticated users cannot read, list, create, update, or delete protected documents', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users', ALICE_UID), makeUserDoc(ALICE_UID));
    await setDoc(doc(db, 'tasks', 'task_a1'), makeTaskDoc(ALICE_UID));
    await setDoc(doc(db, 'dailyPlans', 'plan_a1'), makeDailyPlanDoc(ALICE_UID));
    await setDoc(
      doc(db, 'dailyPlans', 'plan_a1', 'slots', 'slot_a1'),
      makeSlotDoc(ALICE_UID, 'plan_a1')
    );
    await setDoc(doc(db, 'documentSources', 'doc_a1'), makeDocumentSourceDoc(ALICE_UID));
  });

  const db = unauthCtx().firestore();
  await assertFails(getDoc(doc(db, 'users', ALICE_UID)));
  await assertFails(getDoc(doc(db, 'tasks', 'task_a1')));
  await assertFails(getDocs(query(collection(db, 'tasks'), where('ownerId', '==', ALICE_UID))));
  await assertFails(setDoc(doc(db, 'tasks', 'task_unauth'), makeTaskDoc(ALICE_UID)));
  await assertFails(updateDoc(doc(db, 'tasks', 'task_a1'), { title: 'Hacked', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(db, 'tasks', 'task_a1')));
  await assertFails(getDoc(doc(db, 'dailyPlans', 'plan_a1')));
  await assertFails(getDoc(doc(db, 'dailyPlans', 'plan_a1', 'slots', 'slot_a1')));
  await assertFails(getDoc(doc(db, 'documentSources', 'doc_a1')));
});

test('A2: authenticated users with unverified emails are denied access', async () => {
  const db = unverifiedCtx().firestore();
  await assertFails(setDoc(doc(db, 'users', UNVERIFIED_UID), makeUserDoc(UNVERIFIED_UID)));
  await assertFails(setDoc(doc(db, 'tasks', 'task_u1'), makeTaskDoc(UNVERIFIED_UID)));
});

test('A3: authenticated verified users can create and access their own records (and cannot list users/preferences)', async () => {
  const db = aliceCtx().firestore();
  await assertSucceeds(setDoc(doc(db, 'users', ALICE_UID), makeUserDoc(ALICE_UID)));
  await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID)));
  await assertFails(getDocs(collection(db, 'users')));

  await assertSucceeds(
    setDoc(doc(db, 'userPreferences', ALICE_UID), makePreferencesDoc(ALICE_UID))
  );
  await assertSucceeds(getDoc(doc(db, 'userPreferences', ALICE_UID)));
  await assertFails(getDocs(collection(db, 'userPreferences')));

  await assertSucceeds(setDoc(doc(db, 'tasks', 'task_own'), makeTaskDoc(ALICE_UID)));
  await assertSucceeds(getDoc(doc(db, 'tasks', 'task_own')));
  const ownTasks = await assertSucceeds(
    getDocs(query(collection(db, 'tasks'), where('ownerId', '==', ALICE_UID)))
  );
  assert.equal(ownTasks.size, 1);

  await assertSucceeds(
    setDoc(doc(db, 'documentSources', 'doc_own'), makeDocumentSourceDoc(ALICE_UID))
  );
  await assertSucceeds(getDoc(doc(db, 'documentSources', 'doc_own')));
});

// =====================================================================
// B. User Isolation
// =====================================================================

test('B1: User A cannot access User B data and blanket list queries without owner filter fail', async () => {
  const aliceDb = aliceCtx().firestore();
  const bobDb = bobCtx().firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'users', ALICE_UID), makeUserDoc(ALICE_UID)));
  await assertSucceeds(setDoc(doc(aliceDb, 'tasks', 'task_alice'), makeTaskDoc(ALICE_UID)));
  await assertSucceeds(setDoc(doc(aliceDb, 'dailyPlans', 'plan_alice'), makeDailyPlanDoc(ALICE_UID)));
  await assertSucceeds(
    setDoc(doc(aliceDb, 'documentSources', 'doc_alice'), makeDocumentSourceDoc(ALICE_UID))
  );

  // Bob cannot read Alice's docs or spoof Alice's ownerId
  await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID)));
  await assertFails(getDoc(doc(bobDb, 'tasks', 'task_alice')));
  await assertFails(getDoc(doc(bobDb, 'dailyPlans', 'plan_alice')));
  await assertFails(getDoc(doc(bobDb, 'documentSources', 'doc_alice')));
  await assertFails(getDocs(collection(bobDb, 'tasks')));
  await assertFails(getDocs(query(collection(bobDb, 'tasks'), where('ownerId', '==', ALICE_UID))));
  await assertFails(setDoc(doc(bobDb, 'tasks', 'task_spoof'), makeTaskDoc(ALICE_UID)));

  // Alice cannot read Bob's missing/other profile either
  await assertSucceeds(setDoc(doc(bobDb, 'tasks', 'task_bob'), makeTaskDoc(BOB_UID)));
  await assertFails(getDoc(doc(aliceDb, 'tasks', 'task_bob')));
});

test('B2: User B cannot modify or delete User A records', async () => {
  const aliceDb = aliceCtx().firestore();
  const bobDb = bobCtx().firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'tasks', 'task_alice_mod'), makeTaskDoc(ALICE_UID)));
  await assertSucceeds(
    setDoc(doc(aliceDb, 'dailyPlans', 'plan_alice_mod'), makeDailyPlanDoc(ALICE_UID))
  );

  await assertFails(
    updateDoc(doc(bobDb, 'tasks', 'task_alice_mod'), {
      title: 'Unauthorized Edit',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(doc(bobDb, 'tasks', 'task_alice_mod')));
  await assertFails(
    updateDoc(doc(bobDb, 'dailyPlans', 'plan_alice_mod'), {
      planTitle: 'Hijacked Plan',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(doc(bobDb, 'dailyPlans', 'plan_alice_mod')));
});

test('B3: parent plan ownership is enforced before accessing or creating child slots', async () => {
  const aliceDb = aliceCtx().firestore();
  const bobDb = bobCtx().firestore();

  await assertSucceeds(setDoc(doc(aliceDb, 'dailyPlans', 'plan_parent'), makeDailyPlanDoc(ALICE_UID)));
  await assertSucceeds(
    setDoc(
      doc(aliceDb, 'dailyPlans', 'plan_parent', 'slots', 'slot_1'),
      makeSlotDoc(ALICE_UID, 'plan_parent')
    )
  );

  // Bob cannot read, list, update, delete, or attach his own slot to Alice's parent plan
  await assertFails(getDoc(doc(bobDb, 'dailyPlans', 'plan_parent', 'slots', 'slot_1')));
  await assertFails(getDocs(collection(bobDb, 'dailyPlans', 'plan_parent', 'slots')));
  await assertFails(
    setDoc(
      doc(bobDb, 'dailyPlans', 'plan_parent', 'slots', 'slot_bob_inject'),
      makeSlotDoc(BOB_UID, 'plan_parent')
    )
  );
  await assertFails(
    updateDoc(doc(bobDb, 'dailyPlans', 'plan_parent', 'slots', 'slot_1'), {
      title: 'Tampered Slot',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(deleteDoc(doc(bobDb, 'dailyPlans', 'plan_parent', 'slots', 'slot_1')));

  // Atomic batch creating parent plan + child slot together succeeds via getAfter()
  const batch = writeBatch(aliceDb);
  batch.set(doc(aliceDb, 'dailyPlans', 'plan_batch'), makeDailyPlanDoc(ALICE_UID));
  batch.set(
    doc(aliceDb, 'dailyPlans', 'plan_batch', 'slots', 'slot_batch_1'),
    makeSlotDoc(ALICE_UID, 'plan_batch')
  );
  await assertSucceeds(batch.commit());
});

// =====================================================================
// C. Daily Plans & Slots Subcollection
// =====================================================================

test('C1: creating a valid parent plan with empty slots array is allowed; non-empty embedded slots are denied', async () => {
  const db = aliceCtx().firestore();
  await assertSucceeds(setDoc(doc(db, 'dailyPlans', 'plan_empty'), makeDailyPlanDoc(ALICE_UID)));

  // Reject non-empty embedded slots array on create
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_embedded'),
      makeDailyPlanDoc(ALICE_UID, {
        slots: [
          {
            id: 'slot_1',
            title: 'Embedded Slot',
            type: 'task',
            priority: 'high',
            estimatedMinutes: 30,
            scheduledStart: '09:00',
            scheduledEnd: '09:30',
            steps: ['Step 1'],
          },
        ],
      })
    )
  );

  // Reject mutating embedded slots array from [] to non-empty on update
  await assertFails(
    updateDoc(doc(db, 'dailyPlans', 'plan_empty'), {
      slots: [
        {
          id: 'slot_1',
          title: 'Injected Slot',
          type: 'task',
          priority: 'high',
          estimatedMinutes: 30,
          scheduledStart: '09:00',
          scheduledEnd: '09:30',
          steps: ['Step 1'],
        },
      ],
      updatedAt: serverTimestamp(),
    })
  );
});

test('C2: valid child slot creation succeeds; invalid slot fields and inverted times are denied', async () => {
  const db = aliceCtx().firestore();
  await assertSucceeds(setDoc(doc(db, 'dailyPlans', 'plan_slots'), makeDailyPlanDoc(ALICE_UID)));

  const maxSteps = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}`);
  await assertSucceeds(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'slot_ok'),
      makeSlotDoc(ALICE_UID, 'plan_slots', { steps: maxSteps })
    )
  );

  // Inverted time window
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'slot_bad_time'),
      makeSlotDoc(ALICE_UID, 'plan_slots', { scheduledStart: '11:00', scheduledEnd: '10:00' })
    )
  );
  // Invalid slot type
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'slot_bad_type'),
      makeSlotDoc(ALICE_UID, 'plan_slots', { type: 'meeting' })
    )
  );
  // Out-of-range estimatedMinutes
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'slot_bad_min'),
      makeSlotDoc(ALICE_UID, 'plan_slots', { estimatedMinutes: 601 })
    )
  );
  // Mismatched planId
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'slot_bad_parent'),
      makeSlotDoc(ALICE_UID, 'other_plan_id')
    )
  );
  // Invalid slot ID with spaces/unsafe chars
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_slots', 'slots', 'bad slot id!'),
      makeSlotDoc(ALICE_UID, 'plan_slots')
    )
  );
});

// =====================================================================
// D. Nested Validation, Malformed Fields, Unexpected Fields & Sizes
// =====================================================================

test('D1: invalid intermediate elements in subtasks (0..24), steps (0..11), and topics (0..24) are denied', async () => {
  const db = aliceCtx().firestore();

  // Valid 25 subtasks succeeds; malformed index 12 fails; 26 items fails
  const validSubtasks = Array.from({ length: 25 }, (_, i) => ({
    id: `st_${i}`,
    title: `Subtask ${i + 1}`,
    completed: i % 2 === 0,
  }));
  await assertSucceeds(
    setDoc(doc(db, 'tasks', 'task_25_sub'), makeTaskDoc(ALICE_UID, { subtasks: validSubtasks }))
  );

  const badMidSubtasks = [...validSubtasks];
  badMidSubtasks[12] = { id: 'st_12', title: '', completed: false };
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_bad_mid_sub'), makeTaskDoc(ALICE_UID, { subtasks: badMidSubtasks }))
  );

  const shadowSubtasks: Array<Record<string, unknown>> = [...validSubtasks];
  shadowSubtasks[7] = {
    id: 'st_7',
    title: 'Sneaky',
    completed: false,
    extra: true,
  };
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_shadow_sub'), makeTaskDoc(ALICE_UID, { subtasks: shadowSubtasks }))
  );

  await assertFails(
    setDoc(
      doc(db, 'tasks', 'task_26_sub'),
      makeTaskDoc(ALICE_UID, {
        subtasks: [...validSubtasks, { id: 'st_25', title: 'Overflow', completed: false }],
      })
    )
  );

  // Slot steps: malformed intermediate index 6 denied; 13 items denied
  await assertSucceeds(setDoc(doc(db, 'dailyPlans', 'plan_val'), makeDailyPlanDoc(ALICE_UID)));
  const badMidSteps = Array.from({ length: 12 }, (_, i) => `Step ${i + 1}`);
  badMidSteps[6] = '';
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_val', 'slots', 'slot_bad_step'),
      makeSlotDoc(ALICE_UID, 'plan_val', { steps: badMidSteps })
    )
  );
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_val', 'slots', 'slot_13_steps'),
      makeSlotDoc(ALICE_UID, 'plan_val', {
        steps: Array.from({ length: 13 }, (_, i) => `Step ${i + 1}`),
      })
    )
  );

  // Document topics: valid 25 succeeds; malformed intermediate index 13 denied; 26 denied
  const validTopics = Array.from({ length: 25 }, (_, i) => `Topic ${i + 1}`);
  await assertSucceeds(
    setDoc(
      doc(db, 'documentSources', 'doc_25_topics'),
      makeDocumentSourceDoc(ALICE_UID, { topics: validTopics })
    )
  );
  const badMidTopics = [...validTopics];
  badMidTopics[13] = '';
  await assertFails(
    setDoc(
      doc(db, 'documentSources', 'doc_bad_topic'),
      makeDocumentSourceDoc(ALICE_UID, { topics: badMidTopics })
    )
  );
  await assertFails(
    setDoc(
      doc(db, 'documentSources', 'doc_26_topics'),
      makeDocumentSourceDoc(ALICE_UID, { topics: [...validTopics, 'Overflow Topic'] })
    )
  );
});

test('D2: malformed fields, unexpected shadow fields, and oversized values are denied', async () => {
  const db = aliceCtx().firestore();

  // Malformed task fields
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_bad_prio'), makeTaskDoc(ALICE_UID, { priority: 'urgent' }))
  );
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_bad_date'), makeTaskDoc(ALICE_UID, { dueDate: '28-12-2026' }))
  );
  await assertFails(
    setDoc(
      doc(db, 'tasks', 'task_bad_rem'),
      makeTaskDoc(ALICE_UID, { reminderStatus: 'scheduled', reminderTime: '' })
    )
  );
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_client_ts'), makeTaskDoc(ALICE_UID, { createdAt: new Date() }))
  );

  // Malicious photoURL on user profile
  await assertFails(
    setDoc(
      doc(db, 'users', ALICE_UID),
      makeUserDoc(ALICE_UID, { photoURL: 'javascript:alert(1)' })
    )
  );

  // Unexpected shadow fields
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_shadow'), makeTaskDoc(ALICE_UID, { isAdmin: true }))
  );

  // Oversized values
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_big_title'), makeTaskDoc(ALICE_UID, { title: 'a'.repeat(161) }))
  );
  await assertFails(
    setDoc(
      doc(db, 'tasks', 'task_big_desc'),
      makeTaskDoc(ALICE_UID, { description: 'd'.repeat(1001) })
    )
  );
  await assertFails(
    setDoc(doc(db, 'tasks', 'task_big_notes'), makeTaskDoc(ALICE_UID, { notes: 'n'.repeat(2001) }))
  );
  await assertFails(
    setDoc(
      doc(db, 'dailyPlans', 'plan_big_sum'),
      makeDailyPlanDoc(ALICE_UID, { summary: 's'.repeat(1201) })
    )
  );
});

// =====================================================================
// E. Deletion & Updates (Ownership, Complete/Restore, Append-Only Logs)
// =====================================================================

test('E1: task completion and restoration follow exact allowed update groups; owner hijack is blocked', async () => {
  const db = aliceCtx().firestore();
  await assertSucceeds(setDoc(doc(db, 'tasks', 'task_life'), makeTaskDoc(ALICE_UID)));

  // Complete task atomically with reminderStatus sync
  await assertSucceeds(
    updateDoc(doc(db, 'tasks', 'task_life'), {
      status: 'completed',
      completedDateKey: '2026-12-27',
      reminderStatus: 'delivered',
      updatedAt: serverTimestamp(),
    })
  );

  // Restore task back to pending
  await assertSucceeds(
    updateDoc(doc(db, 'tasks', 'task_life'), {
      status: 'pending',
      completedDateKey: '',
      reminderStatus: 'none',
      updatedAt: serverTimestamp(),
    })
  );

  // Mixing edit field (title) and completion field (status) in one update violates affectedKeys allowlist
  await assertFails(
    updateDoc(doc(db, 'tasks', 'task_life'), {
      title: 'Sneaky Mixed Edit',
      status: 'completed',
      updatedAt: serverTimestamp(),
    })
  );

  // Owner hijack blocked
  await assertFails(
    updateDoc(doc(db, 'tasks', 'task_life'), {
      ownerId: BOB_UID,
      updatedAt: serverTimestamp(),
    })
  );

  // Owner can delete own task
  await assertSucceeds(deleteDoc(doc(db, 'tasks', 'task_life')));
});

test('E2: focusSessions are strictly append-only (update denied) and deletable only by owner', async () => {
  const aliceDb = aliceCtx().firestore();
  const bobDb = bobCtx().firestore();

  await assertSucceeds(
    setDoc(doc(aliceDb, 'focusSessions', 'fs_1'), makeFocusSessionDoc(ALICE_UID))
  );
  await assertFails(
    updateDoc(doc(aliceDb, 'focusSessions', 'fs_1'), { completedMinutes: 90 })
  );
  await assertFails(deleteDoc(doc(bobDb, 'focusSessions', 'fs_1')));
  await assertSucceeds(deleteDoc(doc(aliceDb, 'focusSessions', 'fs_1')));
});
