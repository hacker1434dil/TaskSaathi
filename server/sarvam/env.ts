/**
 * Centralized server-side secret and environment variable validation helpers.
 *
 * Security invariants:
 * - Reads secrets strictly from `process.env` on the Express server.
 * - Rejects empty strings, whitespace-only values, and common placeholder tokens.
 * - Never logs, returns, hashes, or exposes secret values or metadata (length/prefix).
 */

const EXACT_PLACEHOLDERS = new Set([
  'my_sarvam_api_key',
  'your_sarvam_api_key',
  'your_api_key',
  'sarvam_api_key',
  'api_key',
  'placeholder',
  'replace_me',
  'changeme',
  'change_me',
  'todo',
  'none',
  'null',
  'undefined',
  'your-key-here',
  'your_key_here',
  'example_key',
  'xxx',
]);

export function isPlaceholderSecret(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (EXACT_PLACEHOLDERS.has(lower)) return true;
  if (
    (trimmed.startsWith('<') && trimmed.endsWith('>')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    return true;
  }
  if (
    lower.startsWith('my_sarvam_') ||
    lower.startsWith('your_sarvam_') ||
    lower.startsWith('your_api_key') ||
    lower.startsWith('replace_with_') ||
    lower.startsWith('sk_example_')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns a trimmed environment variable value if present and non-placeholder; otherwise ''.
 */
export function getEnvSecret(name: string): string {
  const raw = process.env[name];
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || isPlaceholderSecret(trimmed)) return '';
  return trimmed;
}

/**
 * Shared single source of truth for reading `process.env.SARVAM_API_KEY`.
 */
export function getSarvamApiKey(): string {
  return getEnvSecret('SARVAM_API_KEY');
}

/**
 * Returns boolean configuration status only. Never reveals secret contents.
 */
export function isSarvamApiKeyConfigured(): boolean {
  return getSarvamApiKey().length > 0;
}

/**
 * Returns the list of required env var names that are missing or contain placeholder values.
 */
export function getMissingEnvVars(requirements: ReadonlyArray<string>): string[] {
  const missing: string[] = [];
  for (const name of requirements) {
    if (!getEnvSecret(name)) {
      missing.push(name);
    }
  }
  return missing;
}
