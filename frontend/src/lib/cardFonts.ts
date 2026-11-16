import type { CSSProperties } from "react";

/** Legacy ids (`heading`, `body`, `brand`) still resolve, but are not offered. */
export type CardFont =
  | "sans"
  | "serif"
  | "display"
  | "mono"
  | "script"
  | "grotesk"
  | "heading"
  | "body"
  | "brand";

type FontDefinition = {
  id: CardFont;
  label: string;
  className: string;
  family: string;
};

const SANS: FontDefinition = {
  id: "sans",
  label: "Sans",
  className: "font-sans",
  family: "'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
};

const SERIF: FontDefinition = {
  id: "serif",
  label: "Serif",
  className: "font-reading",
  family: "'Lora', 'Iowan Old Style', Georgia, 'Times New Roman', serif",
};

const DISPLAY: FontDefinition = {
  id: "display",
  label: "Display",
  className: "font-display",
  family: "'Fraunces', 'Lora', Georgia, serif",
};

const MONO: FontDefinition = {
  id: "mono",
  label: "Mono",
  className: "font-mono",
  family: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
};

const SCRIPT: FontDefinition = {
  id: "script",
  label: "Script",
  className: "font-nautilus",
  family: "'Caveat', cursive",
};

const GROTESK: FontDefinition = {
  id: "grotesk",
  label: "Grotesk",
  className: "font-grotesk",
  family: "'Space Grotesk', 'Inter', ui-sans-serif, system-ui, sans-serif",
};

/** The full family list is offered for both card headings and card body copy. */
export const CARD_FONTS: FontDefinition[] = [DISPLAY, SERIF, SANS, GROTESK, MONO, SCRIPT];

export const DEFAULT_HEADING_FONT: CardFont = "display";
export const DEFAULT_BODY_FONT: CardFont = "sans";

const BY_ID = new Map<string, FontDefinition>([
  ...CARD_FONTS.map((item) => [item.id, item] as const),
  // Legacy cards stored the roles instead of a family name.
  ["heading", DISPLAY],
  ["body", SERIF],
  ["brand", DISPLAY],
]);

export function normaliseCardFont(font?: string, fallback: CardFont = DEFAULT_HEADING_FONT): CardFont {
  if (font && BY_ID.has(font)) return BY_ID.get(font)!.id;
  return fallback;
}

export function cardFontFamily(font?: string, fallback: CardFont = DEFAULT_HEADING_FONT): string {
  return BY_ID.get(normaliseCardFont(font, fallback))?.family || "";
}

/**
 * Card typography is applied through two CSS variables so per-card choices
 * override the global Settings values without losing inheritance.
 */
export function cardTypographyVars(
  headingFont?: string,
  bodyFont?: string,
): CSSProperties {
  const vars: Record<string, string> = {};
  if (headingFont) vars["--card-heading-font"] = cardFontFamily(headingFont, DEFAULT_HEADING_FONT);
  if (bodyFont) vars["--card-body-font"] = cardFontFamily(bodyFont, DEFAULT_BODY_FONT);
  return vars as CSSProperties;
}

/** Per-card body scale; cards without an override inherit the Settings value. */
export function cardTextScaleVars(scale?: number): CSSProperties {
  if (!scale || !Number.isFinite(scale)) return {};
  return { "--card-text-scale": String(scale) } as CSSProperties;
}

/**
 * Script faces (Caveat) have a much smaller x-height than the text faces, so
 * the same pixel size reads noticeably smaller. Only the script choice is
 * compensated; every other font keeps the normal measure.
 */
export function cardFontBoostVars(headingFont?: string, bodyFont?: string): CSSProperties {
  const vars: Record<string, string> = {};
  if (headingFont) vars["--card-heading-boost"] = normaliseCardFont(headingFont) === "script" ? "1.2" : "1";
  if (bodyFont) vars["--card-body-boost"] = normaliseCardFont(bodyFont) === "script" ? "1.2" : "1";
  return vars as CSSProperties;
}
