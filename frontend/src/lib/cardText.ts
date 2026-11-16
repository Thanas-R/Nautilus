/** Text helpers shared by the card components. */

/**
 * A markdown-preserving preview for collapsed cards. Unlike markdownSummary it
 * does not flatten headings, lists or emphasis, so the preview keeps the card's
 * formatting instead of turning into a wall of plain text.
 */
export function markdownPreview(markdown: string, maxLength = 460): string {
  const text = (markdown || "").trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const paragraph = cut.lastIndexOf("\n\n");
  const line = cut.lastIndexOf("\n");
  const end =
    paragraph > Math.floor(maxLength * 0.35)
      ? paragraph
      : line > Math.floor(maxLength * 0.55)
        ? line
        : maxLength;
  // Collapsed cards already carry a "Show more" control, so the preview stops
  // at a clean paragraph/line boundary without a trailing ellipsis.
  return text.slice(0, end).trimEnd();
}

/**
 * Put a generated picture between two text blocks instead of pinning it to the
 * very bottom of a card. Existing markdown images always win, so a picture is
 * never inserted twice.
 */
export function withInlineImage(content: string, imageUrl?: string, alt?: string): string {
  const text = content || "";
  if (!imageUrl || !/^(https?:|data:image\/)/i.test(imageUrl)) return text;
  if (/!\[[^\]]*\]\([^)]+\)/.test(text)) return text;
  const caption = (alt || "Figure").replace(/[[\]]/g, " ").trim() || "Figure";
  const image = `![${caption}](${imageUrl})`;
  const blocks = text.split(/\n{2,}/).filter(Boolean);
  if (blocks.length < 2) return `${text.trimEnd()}${text.trim() ? "\n\n" : ""}${image}`;
  const insertAt = Math.max(1, Math.ceil(blocks.length / 2));
  blocks.splice(insertAt, 0, image);
  return blocks.join("\n\n");
}

/** Plain-language preview of markdown, used where markdown cannot render. */
export function markdownSummary(markdown: string, maxLength = 240): string {
  const text = (markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/[*_~`]{1,3}/g, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf(", "));
  return `${cut.slice(0, lastStop > 120 ? lastStop + 1 : maxLength).trim()}…`;
}

/** Cards above this many characters start collapsed until selected. */
export const LONG_CARD_CHARS = 300;

export function isLongContent(content?: string): boolean {
  return (content || "").length > LONG_CARD_CHARS;
}

/**
 * A card grows sideways before it grows tall: dense markdown gets a wider
 * measure so tables, code and paragraphs stay readable. The value is only a
 * starting point - the card can still be resized smaller by hand.
 */
export function autoCardWidth(
  title?: string,
  content?: string,
  base = 370,
  max = 820,
): number {
  const chars = (title || "").length + (content || "").length;
  if (chars > 2200) return max;
  if (chars > 1400) return Math.min(max, base + 240);
  if (chars > 700) return Math.min(max, base + 120);
  return base;
}

/**
 * Sticky notes have no inner scrollbar. As their text grows the paper gets a
 * little wider (up to a comfortable reading measure) and then grows downwards.
 * The base width is also the paper's minimum height, so short notes stay square.
 */
export function stickyNoteWidth(content?: string): number {
  const characters = (content || "").trim().length;
  if (characters > 360) return 340;
  if (characters > 200) return 310;
  if (characters > 100) return 275;
  return 250;
}
