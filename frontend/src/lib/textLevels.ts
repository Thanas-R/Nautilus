export type TextLevel = "text" | "h3" | "h2" | "h1";

export type TextLevelDefinition = {
  id: TextLevel;
  label: string;
  short: string;
  fontSize: number;
  fontWeight: number;
  lineHeight: number;
  letterSpacing: string;
};

export const TEXT_LEVELS: TextLevelDefinition[] = [
  { id: "text", label: "Text", short: "T", fontSize: 17, fontWeight: 400, lineHeight: 1.55, letterSpacing: "-0.005em" },
  { id: "h3", label: "Heading 3", short: "H3", fontSize: 23, fontWeight: 600, lineHeight: 1.24, letterSpacing: "-0.015em" },
  { id: "h2", label: "Heading 2", short: "H2", fontSize: 31, fontWeight: 600, lineHeight: 1.14, letterSpacing: "-0.022em" },
  { id: "h1", label: "Heading 1", short: "H1", fontSize: 42, fontWeight: 600, lineHeight: 1.04, letterSpacing: "-0.03em" },
];

const BY_ID = new Map(TEXT_LEVELS.map((level) => [level.id, level]));

export function textLevel(id?: string): TextLevelDefinition {
  return (id && BY_ID.get(id as TextLevel)) || BY_ID.get("h1")!;
}

/** Legacy text nodes stored only a pixel size; map it back onto the scale. */
export function levelFromFontSize(fontSize?: number): TextLevel {
  if (!fontSize) return "text";
  if (fontSize >= 36) return "h1";
  if (fontSize >= 27) return "h2";
  if (fontSize >= 20) return "h3";
  return "text";
}
