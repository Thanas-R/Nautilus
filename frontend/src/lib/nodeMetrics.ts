import type { Node } from "@xyflow/react";
import { DEFAULT_CARD_TEXT_SCALE, DEFAULT_STICKY_TEXT_SCALE } from "./cardTextScale";
import { autoCardWidth, isLongContent, markdownPreview, stickyNoteWidth } from "./cardText";

/**
 * Size estimates for cards that React Flow has not measured yet.
 *
 * Generation lays a graph out before any card is on screen, so a fixed 230px
 * fallback used to place tall cards as if they were short. Once the real card
 * rendered with an image and a full body it grew into the card below. These
 * estimates mirror the rendered card kinds closely enough that dagre reserves
 * the right amount of room from the first pass.
 */
export const FALLBACK_NODE_SIZE = { width: 340, height: 230 };

type CardKind = "document" | "content" | "concept" | "sticky" | "other";

interface CardData {
  title?: unknown;
  subtitle?: unknown;
  eyebrow?: unknown;
  content?: unknown;
  summary?: unknown;
  bulletPoints?: unknown;
  imageUrl?: unknown;
  imageHidden?: unknown;
  alwaysExpanded?: unknown;
  expanded?: unknown;
  width?: unknown;
  source?: unknown;
  textScale?: unknown;
  cardStyle?: unknown;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cardKind(node: Node, data: CardData): CardKind {
  if (node.type === "documentCard") return "document";
  if (node.type === "content") return "content";
  if (node.type === "concept") return data.cardStyle === "sticky" ? "sticky" : "concept";
  return "other";
}

/** Cards inherit the Settings text scale from a CSS variable on the document. */
function globalTextScale(): number {
  if (typeof document === "undefined") return DEFAULT_CARD_TEXT_SCALE;
  const inline = Number(document.documentElement.style.getPropertyValue("--card-text-scale"));
  if (Number.isFinite(inline) && inline > 0) return inline;
  const computed = Number(getComputedStyle(document.documentElement).getPropertyValue("--card-text-scale"));
  return Number.isFinite(computed) && computed > 0 ? computed : DEFAULT_CARD_TEXT_SCALE;
}

function isExpanded(data: CardData, content: string): boolean {
  if (data.alwaysExpanded === true) return true;
  if (typeof data.expanded === "boolean") return data.expanded;
  return !isLongContent(content);
}

function storedWidth(node: Node, data: CardData, kind: CardKind): number {
  const measured = positive(node.measured?.width) ?? positive(node.width) ?? positive(data.width);
  if (measured) return measured;
  if (kind === "document") return 460;
  if (kind === "content") return 340;
  if (kind === "concept") return 370;
  return FALLBACK_NODE_SIZE.width;
}

/** The width a card will settle on after its own auto-widening effect runs. */
export function estimateNodeWidth(node: Node): number {
  const data = (node.data ?? {}) as CardData;
  const kind = cardKind(node, data);
  const content = text(data.content);
  if (kind === "sticky") {
    return clamp(positive(data.width) ?? stickyNoteWidth(content), 180, 400);
  }
  if (kind === "other") return storedWidth(node, data, kind);

  const width = storedWidth(node, data, kind);
  if (!isExpanded(data, content)) return width;
  const [base, max] = kind === "document" ? [460, 880] : kind === "content" ? [340, 860] : [370, 860];
  return clamp(
    Math.max(width, autoCardWidth(text(data.title), content, base, max)),
    180,
    1000,
  );
}

function plainLength(line: string): number {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`#>|]/g, "")
    .trim().length;
}

function wrappedLines(length: number, perLine: number): number {
  return Math.max(1, Math.ceil(length / Math.max(8, perLine)));
}

/**
 * Approximate markdown height. Blocks are measured one by one so bullets and
 * short paragraphs keep their line breaks instead of being flattened into one
 * long run of text.
 */
function markdownHeight(markdown: string, width: number, fontSize: number, lineHeight: number): number {
  const source = markdown.trim();
  if (!source) return 0;
  const inner = Math.max(140, width);
  const perLine = Math.max(10, inner / Math.max(8, fontSize * 0.5));
  const line = fontSize * lineHeight;
  let height = 0;

  source.split(/\n{2,}/).forEach((block, index) => {
    const lines = block.split("\n").filter((entry) => entry.trim());
    if (lines.length === 0) return;

    const heading = /^(#{1,6})\s+/.exec(block);
    if (heading) {
      const level = heading[1].length;
      const factor = level === 1 ? 1.45 : level === 2 ? 1.25 : level === 3 ? 1.1 : 1;
      const wrapped = lines.reduce((sum, entry) => sum + wrappedLines(plainLength(entry), perLine), 0);
      height += wrapped * fontSize * factor * 1.2 + 8 + (index > 0 ? 8 : 0);
      return;
    }

    const wrapped = lines.reduce((sum, entry) => sum + wrappedLines(plainLength(entry), perLine), 0);
    const list = /^\s*([-*+]|\d+\.)\s+/.test(block);
    height += wrapped * line + (list ? Math.max(0, lines.length - 1) * 6 + 12 : 10);
  });

  return Math.max(0, height - 10);
}

function markdownImageHeight(width: number): number {
  // A rendered markdown image is capped at 240px, has 12px margins and usually
  // carries a one-line caption.
  return Math.min(240, width * 0.7) + 24 + 2 + 22;
}

function collageImageHeight(width: number): number {
  return Math.min(260, width * 0.7) + 8 + 22;
}

function collapsedPreview(data: CardData, kind: CardKind): string {
  const summary = text(data.summary).trim();
  if (summary) return summary;
  const bullets = Array.isArray(data.bulletPoints)
    ? data.bulletPoints.filter((point): point is string => typeof point === "string")
    : [];
  if (bullets.length > 0) return bullets.map((point) => `- ${point}`).join("\n");
  const content = text(data.content);
  if (kind === "content") return markdownPreview(content, 260);
  return markdownPreview(content);
}

export function estimateNodeHeight(node: Node, width = estimateNodeWidth(node)): number {
  const data = (node.data ?? {}) as CardData;
  const kind = cardKind(node, data);
  const content = text(data.content);

  if (kind === "other") return FALLBACK_NODE_SIZE.height;

  const scale = clamp(
    positive(data.textScale) ?? (kind === "sticky" ? DEFAULT_STICKY_TEXT_SCALE : globalTextScale()),
    0.75,
    2,
  );

  if (kind === "sticky") {
    const fontSize = 17 * scale;
    const perLine = Math.max(8, (width - 32) / Math.max(8, fontSize * 0.5));
    const lines = wrappedLines((content || "Write something").length, perLine);
    const picture = data.imageUrl && data.imageHidden !== true ? markdownImageHeight(width - 32) : 0;
    return Math.ceil(Math.max(width, 32 + lines * fontSize * 1.55 + 32 + picture));
  }

  const document = kind === "document";
  const headingSize = document ? 24 : kind === "content" ? 19 : 20;
  const bodySize = document ? 14 : kind === "content" ? 13 : 13.5;
  const bodyLine = document ? 1.65 : 1.625;
  const horizontal = document ? 40 : 32;
  const headerTop = document ? 16 : 14;
  const headerBottom = document ? 8 : 6;
  const bodyTop = 4;
  const bodyBottom = document ? 16 : 14;

  const inner = Math.max(120, width - horizontal);
  const titleLines = wrappedLines((text(data.title) || "Untitled").length, inner / Math.max(8, headingSize * scale * 0.5));
  let height = headerTop + headerBottom + titleLines * headingSize * scale * (document ? 1.12 : 1.15);
  if (text(data.eyebrow)) height += 18;
  if (document && text(data.subtitle)) height += 22;

  const expanded = isExpanded(data, content);
  const shown = expanded ? content : collapsedPreview(data, kind);
  const hasImage = !!text(data.imageUrl) && data.imageHidden !== true;
  const collage = expanded && hasImage && data.alwaysExpanded !== true && content.length <= 120;
  const textHeight = markdownHeight(shown, inner, bodySize * scale, bodyLine);

  height += bodyTop + bodyBottom;
  if (collage) {
    height += Math.max(textHeight, collageImageHeight(inner * 0.42));
  } else {
    height += textHeight;
    if (hasImage) height += markdownImageHeight(inner);
    else if (/!\[[^\]]*\]\([^)]+\)/.test(shown)) height += markdownImageHeight(inner);
  }

  // A collapsed long card carries a "Show more" pill.
  if (!expanded && isLongContent(content)) height += document || kind === "concept" ? 36 : 34;
  if (text(data.source)) height += 26;

  if (kind === "concept") {
    height = Math.max(height, Math.max(132, Math.min(210, 120 + content.length * 0.22)));
  }

  // A small safety margin keeps sub-pixel line wrapping from eating the gap.
  return Math.ceil(height * 1.04);
}

/** Rendered card size when known, otherwise a content-aware estimate. */
export function nodeSize(node: Node): { width: number; height: number } {
  const width = estimateNodeWidth(node);
  const measuredHeight = positive(node.measured?.height)
    ?? positive(node.height)
    ?? positive(node.style?.height);
  return {
    width,
    height: Math.max(1, measuredHeight ?? estimateNodeHeight(node, width)),
  };
}
