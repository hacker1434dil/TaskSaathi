export type PersistSessionResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Awaits focus session persistence and captures failures cleanly so timers
 * never report a session as saved before Firestore resolves and never emit
 * unhandled promise rejections.
 */
export async function persistFocusSessionSafely<T>(
  saveFn: (payload: T) => Promise<void>,
  payload: T
): Promise<PersistSessionResult> {
  try {
    await saveFn(payload);
    return { ok: true };
  } catch (err) {
    const message =
      err instanceof Error && err.message.trim()
        ? err.message.trim()
        : 'Could not save focus session to history.';
    return { ok: false, error: message };
  }
}
