import { memo, useState, useRef, useCallback, useEffect, type CSSProperties } from "react";
import { NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { NodeHandles } from "./NodeHandles";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { cardSkinClass } from "@/lib/cardStyles";
import { cardTypographyVars, cardTextScaleVars, cardFontBoostVars } from "@/lib/cardFonts";
import { CardImage } from "./CardImage";
import { autoCardWidth, isLongContent, markdownPreview, withInlineImage } from "@/lib/cardText";

export interface DocumentCardData {
  title: string;
  subtitle?: string;
  /** Tiny branch label shown above the title on generated hierarchy cards. */
  eyebrow?: string;
  content: string;
  bulletPoints?: string[];
  /** Markdown shown while the card is collapsed. */
  summary?: string;
  color?: "green" | "blue" | "purple" | "orange" | "pink" | "mint" | "coral" | "yellow" | "red" | "gray";
  icon?: string;
  imageUrl?: string;
  cardStyle?: string;
  imageOnlyExpanded?: boolean;
  /** Per-card Picture toggle. Independent of expand/collapse. */
  imageHidden?: boolean;
  /** Right-click "Expand card": full body, wider measure, image collage. */
  expanded?: boolean;
  /** Flowchart cards always show their full body and have no expand control. */
  alwaysExpanded?: boolean;
  width?: number;
  headingFont?: string;
  bodyFont?: string;
  /** Per-card text scale; falls back to the Settings value. */
  textScale?: number;
  /** Legacy single card font. */
  cardFont?: string;
  onUpdate?: (data: Partial<DocumentCardData>) => void;
  onDelete?: () => void;
}

const ACCENT: Record<string, string> = {
  green: "var(--topic-green)",
  blue: "var(--topic-blue)",
  purple: "var(--topic-purple)",
  orange: "var(--topic-orange)",
  pink: "var(--topic-pink)",
  mint: "var(--topic-mint)",
  coral: "var(--topic-coral)",
  yellow: "var(--topic-yellow)",
  red: "var(--topic-red)",
  gray: "var(--topic-gray)",
};

/**
 * The long-form, paper-like card. It is the default first card on a Converge
 * board and the root of a tree-style flowchart. Markdown accents default to the
 * topic green (#30A65B) because a document's emphasis should read as ink, not
 * as a link-blue.
 */
function DocumentCardComponent({ data, selected }: NodeProps) {
  const card = data as unknown as DocumentCardData;
  const color = card.color || "green";
  const long = isLongContent(card.content);
  const typographyVars = cardTypographyVars(card.headingFont || card.cardFont, card.bodyFont);
  const textScaleVars = cardTextScaleVars(card.textScale);
  const fontBoostVars = cardFontBoostVars(card.headingFont || card.cardFont, card.bodyFont);
  const headingStyle = { fontFamily: "var(--card-heading-font)" };
  const bodyStyle = { fontFamily: "var(--card-body-font)" };
  const accent = ACCENT[color] || ACCENT.green;
  const expanded = card.alwaysExpanded ? true : (card.expanded ?? !long);

  const [editing, setEditing] = useState<"title" | "content" | null>(null);
  const [draftTitle, setDraftTitle] = useState(card.title || "");
  const [draftContent, setDraftContent] = useState(card.content || "");
  const [width, setWidth] = useState(() => Math.max(240, Math.min(980, card.width || 460)));

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isResizing = useRef(false);

  useEffect(() => {
    setDraftTitle(card.title || "");
    setDraftContent(card.content || "");
  }, [card.title, card.content]);

  // Dense documents get a wider measure before they grow taller.
  useEffect(() => {
    if (!expanded) return;
    const target = autoCardWidth(card.title, card.content, 460, 880);
    setWidth((current) => Math.max(current, target));
  }, [expanded, card.title, card.content]);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, 120)}px`;
  }, [draftContent, editing]);

  const save = useCallback(() => {
    if (!editing) return;
    if (editing === "title") {
      const title = draftTitle.trim();
      if (title && title !== card.title) card.onUpdate?.({ title });
    } else if (draftContent !== card.content) {
      card.onUpdate?.({ content: draftContent });
    }
    setEditing(null);
  }, [editing, draftTitle, draftContent, card]);

  const cancel = useCallback(() => {
    setDraftTitle(card.title || "");
    setDraftContent(card.content || "");
    setEditing(null);
  }, [card.title, card.content]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); cancel(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      save();
    }
  };

  const handleResizeStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    isResizing.current = true;
    const startX = e.clientX;
    const startWidth = width;
    let latest = width;
    const handleMove = (move: PointerEvent) => {
      if (!isResizing.current) return;
      latest = Math.max(220, Math.min(1000, startWidth + (move.clientX - startX)));
      setWidth(latest);
    };
    const handleUp = () => {
      isResizing.current = false;
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleUp);
      if (latest !== card.width) card.onUpdate?.({ width: latest });
    };
    document.addEventListener("pointermove", handleMove);
    document.addEventListener("pointerup", handleUp);
  }, [width, card]);

  const summary = card.summary?.trim()
    || (card.bulletPoints?.length ? card.bulletPoints.map((point) => `- ${point}`).join("\n") : "")
    || markdownPreview(card.content);
  const showImage = !!card.imageUrl && !card.imageHidden;
  const collage = expanded && showImage && !card.alwaysExpanded && (card.content || "").length <= 120;
  const toggleExpanded = (e: React.MouseEvent) => {
    e.stopPropagation();
    card.onUpdate?.({ expanded: !expanded });
  };

  const body = long && !expanded ? (
    <MarkdownRenderer
      content={withInlineImage(summary, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(13px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  ) : (
    <MarkdownRenderer
      content={collage ? card.content : withInlineImage(card.content, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(14px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  );

  return (
    <div
      className={cn(
        "document-accent drag-handle group relative cursor-grab select-none overflow-visible rounded-[var(--node-radius)] border border-border/70 active:cursor-grabbing",
        cardSkinClass(card.cardStyle),
        "shadow-[0_1px_2px_hsl(var(--foreground)/0.04)] transition-shadow",
        selected && "card-selected",
      )}
      style={{ width, ...typographyVars, ...bodyStyle, ...textScaleVars, ...fontBoostVars, "--card-accent": accent } as CSSProperties}
    >
      <NodeHandles />

      <div className="drag-handle relative px-5 pb-2 pt-4">
        <div className="min-w-0 flex-1">
          {card.eyebrow && (
            <p className="mb-1 truncate text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/75">
              {card.eyebrow}
            </p>
          )}
          {editing === "title" ? (
            <input
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={save}
              autoFocus
              spellCheck={false}
              className="nodrag nopan -mx-1 w-full select-text rounded-sm bg-foreground/[0.04] px-1 text-[length:calc(24px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-tight text-foreground outline-none ring-1 ring-foreground/15"
              style={headingStyle}
            />
          ) : (
            <h2
              onDoubleClick={(e) => { e.stopPropagation(); setEditing("title"); }}
              className="cursor-text select-none break-words text-[length:calc(24px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-[1.12] tracking-[-0.025em] text-foreground [overflow-wrap:anywhere]"
              style={headingStyle}
            >
              {card.title || "Untitled"}
            </h2>
          )}
          {card.subtitle && (
            <p className="mt-1.5 select-none text-[11px] uppercase tracking-[0.14em] text-muted-foreground/80">{card.subtitle}</p>
          )}
        </div>
      </div>

      <div className="relative px-5 pb-4 pt-1">
        {editing === "content" ? (
          <>
            <textarea
              ref={textareaRef}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={save}
              autoFocus
              className="nodrag nopan nowheel no-scrollbar w-full resize-none select-text rounded-md border border-border/70 bg-muted/20 p-2.5 font-mono text-[length:calc(12.5px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed text-foreground outline-none focus:border-foreground/25"
              placeholder="Write the card in markdown…"
              style={bodyStyle}
            />
            <p className="mt-1 text-[10px] text-muted-foreground/70">
              Enter saves · Shift+Enter adds a line · Esc discards
            </p>
          </>
        ) : (
          <div
            onDoubleClick={(e) => {
              if ((e.target as HTMLElement).closest("a, button, input, textarea")) return;
              e.stopPropagation();
              setEditing("content");
            }}
            className="cursor-text select-none text-[length:calc(14px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-[1.65] text-foreground/85"
            style={bodyStyle}
          >
            {collage ? (
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">{body}</div>
                <div className="w-[42%] shrink-0">
                  <CardImage src={card.imageUrl} alt={card.title} limited />
                </div>
              </div>
            ) : (
              body
            )}
            {long && !card.alwaysExpanded && (
              <button
                type="button"
                onClick={toggleExpanded}
                className="nodrag mt-3 flex w-full items-center justify-center gap-1 rounded-full border border-border/70 bg-background/60 px-2.5 py-1 text-[10.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                {expanded ? "Show less" : "Show more"}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="nodrag resize-handle bottom-0 right-0 z-20" onPointerDown={handleResizeStart} />
    </div>
  );
}

export const DocumentCard = memo(DocumentCardComponent);
