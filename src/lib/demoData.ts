import type { DailyPlanItem, TaskItem } from '../types';
import { toDateKey, todayDateKey } from './dates';

export function buildDemoTasks(ownerId: string): Array<Omit<TaskItem, 'id' | 'createdAt' | 'updatedAt'>> {
  const today = todayDateKey();
  const tomorrowD = new Date();
  tomorrowD.setDate(tomorrowD.getDate() + 1);
  const tomorrow = toDateKey(tomorrowD);

  const yesterdayD = new Date();
  yesterdayD.setDate(yesterdayD.getDate() - 1);
  const yesterday = toDateKey(yesterdayD);

  return [
    {
      ownerId,
      title: 'Complete Data Structures assignment',
      description: 'Finish binary tree traversal problems and submit PDF before deadline.',
      notes: 'Double check time complexity notes on Q4.',
      priority: 'high',
      status: 'pending',
      category: 'Study',
      dueDate: today,
      dueTime: '17:00',
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: 90,
      subtasks: [
        { id: 'demo-st-1', title: 'Review lecture notes on recursion', completed: true },
        { id: 'demo-st-2', title: 'Implement inorder and preorder traversal', completed: false },
        { id: 'demo-st-3', title: 'Write complexity analysis and export PDF', completed: false },
      ],
      completedDateKey: '',
      isDemo: true,
    },
    {
      ownerId,
      title: 'Prepare project presentation slides',
      description: 'Structure a 6-slide summary covering problem, approach, and next steps.',
      notes: 'Keep each slide focused on one clear idea.',
      priority: 'high',
      status: 'pending',
      category: 'Work',
      dueDate: tomorrow,
      dueTime: '11:00',
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: 60,
      subtasks: [
        { id: 'demo-st-4', title: 'Draft outline for 6 slides', completed: false },
        { id: 'demo-st-5', title: 'Add key charts and screenshots', completed: false },
      ],
      completedDateKey: '',
      isDemo: true,
    },
    {
      ownerId,
      title: 'Revise Java OOP concepts',
      description: 'Practice inheritance, polymorphism, and interfaces with two small examples.',
      notes: '',
      priority: 'medium',
      status: 'pending',
      category: 'Study',
      dueDate: today,
      dueTime: '15:30',
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: 60,
      subtasks: [],
      completedDateKey: '',
      isDemo: true,
    },
    {
      ownerId,
      title: '30-minute evening walk',
      description: 'Step away from screens for fresh air and light cardio.',
      notes: '',
      priority: 'medium',
      status: 'completed',
      category: 'Health',
      dueDate: today,
      dueTime: '18:30',
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: 30,
      subtasks: [],
      completedDateKey: today,
      isDemo: true,
    },
    {
      ownerId,
      title: 'Organize study desk and weekly notes',
      description: 'Clear loose papers and sort notebooks by subject.',
      notes: '',
      priority: 'low',
      status: 'completed',
      category: 'Personal',
      dueDate: yesterday,
      dueTime: '20:00',
      reminderTime: '',
      reminderStatus: 'none',
      estimatedMinutes: 20,
      subtasks: [],
      completedDateKey: yesterday,
      isDemo: true,
    },
  ];
}

export function buildDemoPlan(ownerId: string): Omit<DailyPlanItem, 'id' | 'createdAt' | 'updatedAt'> {
  return {
    ownerId,
    planTitle: 'Sample Balanced Study & Focus Day',
    summary:
      'Sample preview schedule (not AI-generated). High-priority assignment work is placed first during peak morning focus, followed by short breaks and lighter evening review.',
    targetDate: todayDateKey(),
    availableStart: '09:00',
    availableEnd: '17:00',
    slots: [
      {
        id: 'demo-slot-1',
        title: 'Complete Data Structures assignment',
        type: 'task',
        priority: 'high',
        estimatedMinutes: 90,
        scheduledStart: '09:00',
        scheduledEnd: '10:30',
        steps: ['Review recursion notes', 'Solve tree traversal problems', 'Check edge cases'],
      },
      {
        id: 'demo-slot-2',
        title: 'Short stretch & hydration break',
        type: 'break',
        priority: 'low',
        estimatedMinutes: 15,
        scheduledStart: '10:30',
        scheduledEnd: '10:45',
        steps: [],
      },
      {
        id: 'demo-slot-3',
        title: 'Revise Java OOP concepts',
        type: 'task',
        priority: 'medium',
        estimatedMinutes: 60,
        scheduledStart: '10:45',
        scheduledEnd: '11:45',
        steps: ['Summarize interfaces vs abstract classes', 'Write one polymorphism example'],
      },
      {
        id: 'demo-slot-4',
        title: 'Lunch & screen-free break',
        type: 'break',
        priority: 'low',
        estimatedMinutes: 45,
        scheduledStart: '11:45',
        scheduledEnd: '12:30',
        steps: [],
      },
      {
        id: 'demo-slot-5',
        title: 'Prepare project presentation slides',
        type: 'task',
        priority: 'high',
        estimatedMinutes: 60,
        scheduledStart: '12:30',
        scheduledEnd: '13:30',
        steps: ['Create slide outline', 'Design key points', 'Rehearse once aloud'],
      },
    ],
    accepted: true,
    isDemo: true,
  };
}
