import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

let idCounter = 0;

/**
 * Collision-free id for nodes and edges.
 *
 * `Date.now()` on its own repeats when several items are created in the same
 * millisecond (pasting a batch of files, adding nodes from a loop, etc.), which
 * made React Flow treat distinct nodes as the same one. A monotonic counter
 * guarantees uniqueness inside a session while staying unique across reloads.
 */
export function createId(prefix: string): string {
  idCounter = (idCounter + 1) % 1000000;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}
