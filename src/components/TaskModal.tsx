import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  LIMITS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  type Subtask,
  type TaskCategory,
  type TaskItem,
  type TaskPriority,
} from '../types';
import { makeSafeId, todayDateKey } from '../lib/dates';
import { sanitizeSubtasks, validateTaskInput } from '../lib/validation';
import { useI18n } from '../i18n';
import { TranslateControl } from './TranslateControl';

export interface TaskFormPayload {
  title: string;
  description: string;
  notes: string;
  priority: TaskPriority;
  category: TaskCategory;
  dueDate: string;
  dueTime: string;
  reminderTime: string;
  estimatedMinutes: number;
  subtasks: Subtask[];
}

interface TaskModalProps {
  open: boolean;
  initialTask: TaskItem | null;
  saving?: boolean;
  isDemoMode?: boolean;
  onToast?: (tone: 'success' | 'error' | 'info', text: string) => void;
  onClose: () => void;
  onSave: (payload: TaskFormPayload, taskId?: string) => Promise<void>;
}

export function TaskModal({
  open,
  initialTask,
  saving = false,
  isDemoMode = false,
  onToast,
  onClose,
  onSave,
}: TaskModalProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [category, setCategory] = useState<TaskCategory>('Study');
  const [dueDate, setDueDate] = useState(todayDateKey());
  const [dueTime, setDueTime] = useState('');
  const [reminderTime, setReminderTime] = useState('');
  const [estimatedMinutes, setEstimatedMinutes] = useState(30);
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    if (initialTask) {
      setTitle(initialTask.title);
      setDescription(initialTask.description);
      setNotes(initialTask.notes);
      setPriority(initialTask.priority);
      setCategory(initialTask.category);
      setDueDate(initialTask.dueDate);
      setDueTime(initialTask.dueTime);
      setReminderTime(initialTask.reminderTime);
      setEstimatedMinutes(initialTask.estimatedMinutes);
      setSubtasks(initialTask.subtasks || []);
    } else {
      setTitle('');
      setDescription('');
      setNotes('');
      setPriority('medium');
      setCategory('Study');
      setDueDate(todayDateKey());
      setDueTime('');
      setReminderTime('');
      setEstimatedMinutes(30);
      setSubtasks([]);
    }
    setNewSubtask('');
    setError('');
  }, [open, initialTask]);

  if (!open) return null;

  const handleAddSubtask = () => {
    const trimmed = newSubtask.trim();
    if (!trimmed) return;
    if (subtasks.length >= LIMITS.subtasksMax) {
      setError(`You can add up to ${LIMITS.subtasksMax} subtasks per task.`);
      return;
    }
    setSubtasks((prev) => [
      ...prev,
      { id: makeSafeId('st'), title: trimmed.slice(0, LIMITS.subtaskTitleMax), completed: false },
    ]);
    setNewSubtask('');
    setError('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateTaskInput({
      title,
      description,
      notes,
      dueDate,
      dueTime,
      estimatedMinutes,
      category,
      priority,
    });
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setError('');
    try {
      await onSave(
        {
          title: title.trim(),
          description: description.trim(),
          notes: notes.trim(),
          priority,
          category,
          dueDate,
          dueTime,
          reminderTime: reminderTime.trim(),
          estimatedMinutes: Math.max(0, Math.round(estimatedMinutes)),
          subtasks: sanitizeSubtasks(subtasks),
        },
        initialTask?.id
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save task. Please try again.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="task-modal-title"
    >
      <div className="w-full max-w-xl my-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="task-modal-title" className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
            {initialTask ? t.tasks.editTask : t.tasks.addTask}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="px-3.5 py-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-sm text-red-700 dark:text-red-300" role="alert">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="task-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Task title *
            </label>
            <input
              id="task-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={LIMITS.titleMax}
              placeholder="e.g., Prepare college presentation slides"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm focus:ring-2 focus:ring-violet-600/30 focus:border-violet-600 outline-none"
              autoFocus
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="task-priority" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Priority
              </label>
              <select
                id="task-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600"
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="task-category" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Category
              </label>
              <select
                id="task-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TaskCategory)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600"
              >
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="task-duration" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Est. minutes
              </label>
              <input
                id="task-duration"
                type="number"
                min={0}
                max={1440}
                value={estimatedMinutes}
                onChange={(e) => setEstimatedMinutes(Number(e.target.value) || 0)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums outline-none focus:border-violet-600"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="task-due-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Due date
              </label>
              <input
                id="task-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums outline-none focus:border-violet-600"
              />
            </div>
            <div>
              <label htmlFor="task-due-time" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Due time
              </label>
              <input
                id="task-due-time"
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums outline-none focus:border-violet-600"
              />
            </div>
            <div>
              <label htmlFor="task-reminder" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Reminder time
              </label>
              <input
                id="task-reminder"
                type="datetime-local"
                value={reminderTime}
                onChange={(e) => setReminderTime(e.target.value)}
                className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm tabular-nums outline-none focus:border-violet-600"
              />
            </div>
          </div>
          {reminderTime && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Reminders trigger in-app and via browser notifications while TaskSaathi is open (FCM server delivery can be attached later).
            </p>
          )}

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="task-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.tasks.descriptionLabel}
              </label>
              <TranslateControl
                text={description}
                isDemoMode={isDemoMode}
                onApply={(translated) => setDescription(translated.slice(0, LIMITS.descriptionMax))}
                onToast={onToast}
              />
            </div>
            <textarea
              id="task-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={LIMITS.descriptionMax}
              placeholder="What does done look like?"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600 resize-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label htmlFor="task-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t.tasks.notesLabel}
              </label>
              <TranslateControl
                text={notes}
                isDemoMode={isDemoMode}
                onApply={(translated) => setNotes(translated.slice(0, LIMITS.notesMax))}
                onToast={onToast}
              />
            </div>
            <textarea
              id="task-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={LIMITS.notesMax}
              placeholder="Links, references, or quick context"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600 resize-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Subtasks ({subtasks.length}/{LIMITS.subtasksMax})
            </label>
            <div className="flex gap-2 mb-2">
              <input
                type="text"
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddSubtask();
                  }
                }}
                maxLength={LIMITS.subtaskTitleMax}
                placeholder="Add a smaller step..."
                className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm outline-none focus:border-violet-600"
              />
              <button
                type="button"
                onClick={handleAddSubtask}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-medium whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>
            {subtasks.length > 0 && (
              <ul className="space-y-1.5">
                {subtasks.map((st) => (
                  <li
                    key={st.id}
                    className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={st.completed}
                      onChange={() =>
                        setSubtasks((prev) =>
                          prev.map((item) =>
                            item.id === st.id ? { ...item, completed: !item.completed } : item
                          )
                        )
                      }
                      className="rounded border-slate-300 text-violet-700 focus:ring-violet-600"
                    />
                    <span className={`flex-1 truncate ${st.completed ? 'line-through text-slate-400' : 'text-slate-800 dark:text-slate-200'}`}>
                      {st.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubtasks((prev) => prev.filter((item) => item.id !== st.id))}
                      aria-label="Remove subtask"
                      className="text-slate-400 hover:text-red-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium whitespace-nowrap"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-sm font-medium transition-colors whitespace-nowrap disabled:opacity-60"
            >
              {saving ? t.common.loading : initialTask ? t.common.save : t.tasks.addTask}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
