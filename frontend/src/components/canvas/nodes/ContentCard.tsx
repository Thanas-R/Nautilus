import { memo, useCallback, useEffect, useRef, useState } from "react";
import { NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { NodeHandles } from "./NodeHandles";
import { CardImage } from "./CardImage";
import { cardSkinClass } from "@/lib/cardStyles";
import { cardTypographyVars, cardTextScaleVars, cardFontBoostVars } from "@/lib/cardFonts";
import { autoCardWidth, isLongContent, markdownPreview, withInlineImage } from "@/lib/cardText";

export interface ContentCardData {
  title: string;
  content: string;
  /** Tiny branch label shown above the title on generated hierarchy cards. */
  eyebrow?: string;
  /** Markdown shown while the card is collapsed. */
  summary?: string;
  highlights?: Array<{
    text: string;
    color: "green" | "orange" | "blue" | "yellow";
  }>;
  source?: string;
  color?: string;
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
  onUpdate?: (data: Partial<ContentCardData>) => void;
  onDelete?: () => void;
}

function ContentCardComponent({ data, selected }: NodeProps) {
  const card = data as unknown as ContentCardData;
  const long = isLongContent(card.content);
  const typographyVars = cardTypographyVars(card.headingFont || card.cardFont, card.bodyFont);
  const textScaleVars = cardTextScaleVars(card.textScale);
  const fontBoostVars = cardFontBoostVars(card.headingFont || card.cardFont, card.bodyFont);
  const headingStyle = { fontFamily: "var(--card-heading-font)" };
  const bodyStyle = { fontFamily: "var(--card-body-font)" };
  const expanded = card.alwaysExpanded ? true : (card.expanded ?? !long);

  const [editing, setEditing] = useState<"title" | "content" | null>(null);
  const [draftTitle, setDraftTitle] = useState(card.title || "");
  const [draftContent, setDraftContent] = useState(card.content || "");
  const [width, setWidth] = useState(() => Math.max(190, Math.min(940, card.width || 340)));

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isResizing = useRef(false);

  useEffect(() => {
    setDraftTitle(card.title || "");
    setDraftContent(card.content || "");
  }, [card.title, card.content]);

  // Dense markdown opens a wider measure; manual resizing still wins.
  useEffect(() => {
    if (!expanded) return;
    const target = autoCardWidth(card.title, card.content, 340, 860);
    setWidth((current) => Math.max(current, target));
  }, [expanded, card.title, card.content]);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, 80)}px`;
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
      latest = Math.max(180, Math.min(980, startWidth + (move.clientX - startX)));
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

  const showImage = !!card.imageUrl && !card.imageHidden;
  const collage = expanded && showImage && !card.alwaysExpanded && (card.content || "").length <= 120;
  const toggleExpanded = (e: React.MouseEvent) => {
    e.stopPropagation();
    card.onUpdate?.({ expanded: !expanded });
  };

  const summary = card.summary?.trim() || markdownPreview(card.content, 260);
  const body = long && !expanded ? (
    <MarkdownRenderer
      content={withInlineImage(summary, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(12px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  ) : (
    <MarkdownRenderer
      content={collage ? card.content : withInlineImage(card.content, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(13px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  );

  return (
    <div
      className={cn(
        "drag-handle group relative cursor-grab select-none overflow-visible rounded-[var(--node-radius)] border border-border/70 transition-shadow active:cursor-grabbing",
        cardSkinClass(card.cardStyle),
        selected && "card-selected",
      )}
      style={{ width, ...typographyVars, ...bodyStyle, ...textScaleVars, ...fontBoostVars }}
    >
      <NodeHandles />

      <div className="drag-handle relative px-4 pb-1.5 pt-3.5">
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
            className="nodrag nopan -mx-1 w-full select-text rounded-sm bg-foreground/[0.04] px-1 text-[length:calc(19px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-tight text-foreground outline-none ring-1 ring-foreground/15"
            style={headingStyle}
          />
        ) : (
          <h4
            onDoubleClick={(e) => { e.stopPropagation(); setEditing("title"); }}
            className="cursor-text select-none break-words text-[length:calc(19px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]"
            style={headingStyle}
          >
            {card.title || "Untitled"}
          </h4>
        )}
      </div>

      <div className="relative px-4 pb-3.5">
        {editing === "content" ? (
          <>
            <textarea
              ref={textareaRef}
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              onKeyDown={handleKeyDown}
              onBlur={save}
              autoFocus
              className="nodrag nopan nowheel no-scrollbar w-full resize-none select-text rounded-md border border-border/70 bg-background/70 p-2 font-mono text-[length:calc(12px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed outline-none focus:border-foreground/25"
              placeholder="Write in markdown…"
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
            className="cursor-text select-none text-[length:calc(13px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed text-foreground/80"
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
                className="nodrag mt-2.5 flex w-full items-center justify-center gap-1 rounded-full border border-border/70 bg-background/60 px-2 py-1 text-[10px] font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                {expanded ? <ChevronUp className="h-2.5 w-2.5" /> : <ChevronDown className="h-2.5 w-2.5" />}
                {expanded ? "Show less" : "Show more"}
              </button>
            )}
          </div>
        )}

        {card.source && (
          <p className="mt-2 border-t border-border/40 pt-1 text-[10px] italic text-muted-foreground/60">Source: {card.source}</p>
        )}
      </div>

      <div className="nodrag resize-handle bottom-0 right-0 z-20" onPointerDown={handleResizeStart} />
    </div>
  );
}

export const ContentCard = memo(ContentCardComponent);
