/**
 * Prompt intents that are not generation.
 *
 * Not every prompt on a canvas asks for new knowledge. "Group these cards",
 * "select everything" and "add a sticky note about X" are editing commands, and
 * forcing a generation for them leaves the user with an unrelated card and a
 * half-finished board. This classifier is deliberately conservative: it only
 * recognises explicit imperative forms, so "group theory" still generates.
 */

export type PromptIntent =
  | { kind: "group" }
  | { kind: "select-all" }
  | { kind: "sticky"; notes: string[] }
  | { kind: "generate" };

const MAX_NOTES = 4;

function cleanNote(raw: string): string {
  return raw
    .replace(/^(?:a|an|the)\s+/i, "")
    .replace(/\b(?:please|now|here)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, "")
    .trim();
}

function stickyNotesFrom(prompt: string): string[] | null {
  const match = prompt.match(
    /^(?:please\s+)?(?:add|create|make|put|drop|insert)\s+(?:some\s+)?(?:a\s+|an\s+|the\s+)?(?:new\s+)?sticky(?:\s+notes?)?\b(.*)$/i,
  ) || prompt.match(/^(?:please\s+)?sticky\s*notes?\b(.*)$/i);
  if (!match) return null;

  const rest = (match[1] || "").replace(/^\s*(?:about|for|on|saying|with|that says|to)\s*/i, "");
  if (!rest.trim()) return [""];

  // "notes about A, B and C" becomes three notes; a sentence stays one.
  const parts = rest
    .split(/\s*(?:,|;|\band\b|\n)\s*/i)
    .map(cleanNote)
    .filter(Boolean);
  if (parts.length <= 1) {
    const single = cleanNote(rest);
    return single ? [single] : [""];
  }
  return parts.slice(0, MAX_NOTES);
}

export function classifyPrompt(raw: string): PromptIntent {
  const prompt = (raw || "").trim();
  if (!prompt) return { kind: "generate" };
  const lower = prompt.toLowerCase();

  // A short imperative is a command; a long explanatory request is generation.
  const short = lower.length <= 170;

  const wantsGroup =
    /^(?:please\s+)?group\b/.test(lower) &&
    /\b(?:cards?|selected|selection|these|them|ideas?|nodes?|shapes?|everything|all)\b/.test(lower);
  if (short && wantsGroup) return { kind: "group" };

  const wantsSelectAll =
    /^(?:please\s+)?select\s+(?:all|everything)\b/.test(lower) ||
    /^(?:please\s+)?select\s+(?:the\s+)?(?:cards?|nodes?|items?)\b/.test(lower);
  if (short && wantsSelectAll) return { kind: "select-all" };

  const notes = stickyNotesFrom(prompt);
  if (short && notes) return { kind: "sticky", notes };

  return { kind: "generate" };
}
