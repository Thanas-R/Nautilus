/**
 * One-time storage rename.
 *
 * The app used to be called "Caveat" (chat/canvas data) and "Turtle" (drawing
 * data). Browsers still hold those keys on people's machines, so every read is
 * migrated to the `nautilus-*` namespace instead of silently losing a canvas.
 * Old keys are copied, never deleted, which makes the migration idempotent and
 * safe if someone downgrades.
 */

const LEGACY_PREFIXES: Array<[string, string]> = [
  ["caveat-", "nautilus-"],
  ["turtle-canvas-", "nautilus-drawing-"],
  ["turtle-", "nautilus-"],
];

export const STORAGE_PREFIX = "nautilus";

export function storageKey(name: string): string {
  return name.startsWith(`${STORAGE_PREFIX}-`) ? name : `${STORAGE_PREFIX}-${name}`;
}

/** Copy legacy keys into the current namespace. Runs once per page load. */
export function migrateStorageKeys(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      const match = LEGACY_PREFIXES.find(([old]) => key.startsWith(old));
      if (!match) continue;
      const [oldPrefix, newPrefix] = match;
      const nextKey = newPrefix + key.slice(oldPrefix.length);
      if (localStorage.getItem(nextKey) !== null) continue;
      const value = localStorage.getItem(key);
      if (value !== null) localStorage.setItem(nextKey, value);
    }
  } catch {
    // Storage can be unavailable (private mode); nothing to migrate then.
  }
}
