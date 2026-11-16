import { memo, useState, useRef, useCallback, useEffect } from "react";
import { NodeProps } from "@xyflow/react";
import { ChevronDown, ChevronUp, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { cardSkinClass } from "@/lib/cardStyles";
import { cardTypographyVars, cardTextScaleVars, cardFontBoostVars } from "@/lib/cardFonts";
import { DEFAULT_STICKY_TEXT_SCALE } from "@/lib/cardTextScale";
import { stickyColor } from "@/lib/stickyColors";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { NodeHandles } from "./NodeHandles";
import { CardImage } from "./CardImage";
import type { NodeColor } from "./ColorPalettePicker";
import { autoCardWidth, isLongContent, markdownPreview, stickyNoteWidth, withInlineImage } from "@/lib/cardText";

export interface ConceptBlockData {
  title: string;
  content: string;
  summary?: string;
  /** Tiny branch label shown above the title on generated hierarchy cards. */
  eyebrow?: string;
  color?: NodeColor;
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
  /** Freshly created sticky notes open straight into the editor. */
  autoEdit?: boolean;
  width?: number;
  headingFont?: string;
  bodyFont?: string;
  /** Per-card text scale; falls back to the Settings value. */
  textScale?: number;
  /** Legacy single card font. */
  cardFont?: string;
  onUpdate?: (data: Partial<ConceptBlockData>) => void;
  onDelete?: () => void;
}


const TEXTURE: Record<string, string> = {
  green: "border-topic-green/35",
  blue: "border-topic-blue/35",
  purple: "border-topic-purple/35",
  orange: "border-topic-orange/35",
  pink: "border-topic-pink/35",
  mint: "border-topic-mint/40",
  coral: "border-topic-coral/35",
  yellow: "border-topic-yellow/45",
  red: "border-red-400/35",
  gray: "border-border",
};

const WASH: Record<string, string> = {
  green: "before:bg-topic-green/[0.045]",
  blue: "before:bg-topic-blue/[0.045]",
  purple: "before:bg-topic-purple/[0.045]",
  orange: "before:bg-topic-orange/[0.05]",
  pink: "before:bg-topic-pink/[0.045]",
  mint: "before:bg-topic-mint/[0.06]",
  coral: "before:bg-topic-coral/[0.05]",
  yellow: "before:bg-topic-yellow/[0.07]",
  red: "before:bg-red-400/[0.05]",
  gray: "before:bg-muted/40",
};

const STICKY_INK = "#2B2A21";

function ConceptBlockComponent({ data, selected }: NodeProps) {
  const card = data as unknown as ConceptBlockData;
  const color = card.color || "blue";
  const isSticky = card.cardStyle === "sticky";
  const note = stickyColor(color);
  const long = !isSticky && isLongContent(card.content);
  const typographyVars = cardTypographyVars(
    card.headingFont || card.cardFont,
    // Legacy cardFont was a single heading choice. Body copy follows the
    // per-card body font, then the Settings default, or Mono for sticky notes.
    card.bodyFont || (isSticky ? "mono" : undefined),
  );
  const headingStyle = { fontFamily: "var(--card-heading-font)" };
  const bodyStyle = { fontFamily: "var(--card-body-font)" };
  const textScaleVars = cardTextScaleVars(card.textScale ?? (isSticky ? DEFAULT_STICKY_TEXT_SCALE : undefined));
  const fontBoostVars = cardFontBoostVars(
    card.headingFont || card.cardFont,
    card.bodyFont || (isSticky ? "mono" : undefined),
  );
  const expanded = card.alwaysExpanded ? true : (card.expanded ?? !long);

  const [editing, setEditing] = useState<"title" | "content" | null>(null);
  const [draftTitle, setDraftTitle] = useState(card.title || "");
  const [draftContent, setDraftContent] = useState(card.content || "");
  const [width, setWidth] = useState(() => {
    if (isSticky) return Math.max(200, Math.min(360, card.width || stickyNoteWidth(card.content)));
    return Math.max(180, Math.min(940, card.width || 370));
  });

  const bodyRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isResizing = useRef(false);
  const manuallyResized = useRef(false);

  useEffect(() => {
    setDraftTitle(card.title || "");
    setDraftContent(card.content || "");
  }, [card.title, card.content]);

  // A note that was just dropped on the board opens ready to type. The flag is
  // cleared immediately so a reload does not reopen every new note.
  const autoEditHandled = useRef(false);
  const { autoEdit, onUpdate } = card;
  useEffect(() => {
    if (!autoEdit || autoEditHandled.current) return;
    autoEditHandled.current = true;
    setEditing("content");
    onUpdate?.({ autoEdit: false });
  }, [autoEdit, onUpdate]);

  // Sticky paper widens a little as the note fills, then grows downwards. No
  // inner scrollbar is used anywhere in the note.
  useEffect(() => {
    if (!isSticky || manuallyResized.current) return;
    setWidth(stickyNoteWidth(`${card.title || ""} ${card.content || ""}`));
  }, [isSticky, card.title, card.content]);

  // Normal/document cards open a wider measure when there is a lot to read.
  useEffect(() => {
    if (isSticky || !expanded) return;
    const target = autoCardWidth(card.title, card.content, 370, 860);
    setWidth((current) => Math.max(current, target));
  }, [isSticky, expanded, card.title, card.content]);

  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, isSticky ? 120 : 90)}px`;
  }, [draftContent, editing, isSticky]);

  const save = useCallback(() => {
    if (!editing) return;
    if (editing === "title") {
      const title = draftTitle.trim();
      if (title !== card.title) card.onUpdate?.({ title });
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
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
      return;
    }
    // Enter saves the note; Shift+Enter adds a line. Normal cards behave the
    // same way, so the two editors share one mental model.
    if (isSticky) {
      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        save();
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      save();
    }
  };

  const handleResizeStart = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    isResizing.current = true;
    manuallyResized.current = true;
    const startX = e.clientX;
    const startWidth = width;
    const minWidth = isSticky ? 180 : 160;
    const maxWidth = isSticky ? 400 : 980;
    let latest = width;
    const handleMove = (move: PointerEvent) => {
      if (!isResizing.current) return;
      latest = Math.max(minWidth, Math.min(maxWidth, startWidth + (move.clientX - startX)));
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
  }, [width, card, isSticky]);

  const summary = card.summary?.trim() || markdownPreview(card.content);
  const showImage = !!card.imageUrl && !card.imageHidden;
  const collage = !isSticky && expanded && showImage && !card.alwaysExpanded && (card.content || "").length <= 120;
  const toggleExpanded = (e: React.MouseEvent) => {
    e.stopPropagation();
    card.onUpdate?.({ expanded: !expanded });
  };

  const body = long && !expanded ? (
    <MarkdownRenderer
      content={withInlineImage(summary, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(12.5px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  ) : (
    <MarkdownRenderer
      content={collage ? card.content : withInlineImage(card.content, showImage ? card.imageUrl : undefined, card.title)}
      className="text-[length:calc(13.5px*var(--card-text-scale,1)*var(--card-body-boost,1))]"
    />
  );

  const contentLength = (card.content || "").trim().length;
  // Let short cards stay compact. The previous fixed 200px floor made a card
  // with one line look as tall as a fully written idea, which felt forced.
  // Sticky paper is square until the text needs more room, so a note always
  // reads as a note instead of a wide strip.
  const cardMinHeight = isSticky
    ? width
    : Math.max(132, Math.min(210, 120 + contentLength * 0.22));

  return (
    <div
      className={cn(
        "drag-handle group relative cursor-grab select-none overflow-visible border transition-shadow duration-200 active:cursor-grabbing",
        isSticky ? "rounded-[3px]" : "rounded-[var(--node-radius)]",
        cardSkinClass(card.cardStyle),
        !isSticky && TEXTURE[color],
        !isSticky && WASH[color],
        !isSticky && "before:pointer-events-none before:absolute before:inset-0 before:rounded-[var(--node-radius)] before:content-['']",
        selected && "card-selected",
      )}
      style={{
        width,
        minHeight: cardMinHeight,
        ...typographyVars,
        ...bodyStyle,
        ...textScaleVars,
        ...fontBoostVars,
        ...(isSticky
          ? {
              backgroundColor: note.bg,
              borderColor: note.border,
              boxShadow: `0 1px 1px ${note.border}55, 0 6px 14px rgba(30, 27, 18, 0.12)`,
            }
          : {}),
      }}
    >
      <NodeHandles />

      {isSticky && (
        <span
          aria-hidden
          className="pointer-events-none absolute bottom-0 right-0 z-[2] h-[18px] w-[18px] rounded-br-[3px]"
          style={{ background: `linear-gradient(135deg, transparent 47%, ${note.fold} 49%)` }}
        />
      )}

      {isSticky ? (
        <div
          className="drag-handle relative z-[1] flex flex-col items-center justify-center px-4 py-4"
          // The paper is square and the text sits in the middle of it, so a
          // short note keeps its full paper area instead of hugging the top.
          style={{ minHeight: Math.max(200, cardMinHeight - 2) }}
        >
          {editing === "content" ? (
            <>
              <textarea
                ref={textareaRef}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                onKeyDown={handleKeyDown}
                onBlur={save}
                autoFocus
                className="nodrag nopan nowheel no-scrollbar block w-full min-w-0 resize-none select-text overflow-hidden whitespace-pre-wrap bg-transparent p-0 text-center text-[length:calc(17px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-[1.55] outline-none"
                style={{ ...bodyStyle, color: STICKY_INK }}
                placeholder="Write something…"
              />
              <p className="mt-1.5 select-none text-center text-[10px] leading-none text-[#2B2A21]/45">
                Enter saves · Shift+Enter adds a line · Esc discards
              </p>
            </>
          ) : (
            <div
              onClick={(e) => {
                // A click on the text (not on a link) starts editing. The note
                // padding still drags the card, which keeps moving it easy.
                if ((e.target as HTMLElement).closest("a, button")) return;
                e.stopPropagation();
                setEditing("content");
              }}
              onDoubleClick={(e) => {
                if ((e.target as HTMLElement).closest("a, button")) return;
                e.stopPropagation();
                setEditing("content");
              }}
              /* Plain text, not markdown: a newline in the editor must be a
                 real line, and a blank line must be a full blank line. */
              className="block w-full min-w-0 cursor-text select-text whitespace-pre-wrap break-words text-center text-[length:calc(17px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-[1.55] [overflow-wrap:anywhere]"
              style={{ ...bodyStyle, color: STICKY_INK }}
            >
              {card.content ? (
                <span>{card.content}</span>
              ) : (
                <span className="text-[#2B2A21]/40">Write something…</span>
              )}
            </div>
          )}
          {showImage && (
            <div className="mt-2 w-full">
              <CardImage src={card.imageUrl} alt={card.title || "Sticky note picture"} limited />
            </div>
          )}
          {editing !== "content" && (
            <button
              type="button"
              data-export-ignore="controls"
              onClick={(e) => { e.stopPropagation(); setEditing("content"); }}
              aria-label="Edit note"
              title="Edit note"
              className="nodrag absolute right-2 top-2 rounded-[4px] bg-black/[0.06] p-1 text-[#2B2A21]/45 opacity-0 transition-opacity hover:bg-black/10 hover:text-[#2B2A21]/70 focus:opacity-100 group-hover:opacity-100"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="drag-handle relative z-[1] px-4 pb-1.5 pt-3.5">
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
                className="nodrag nopan -mx-1 w-full select-text rounded-sm bg-foreground/[0.04] px-1 text-[length:calc(20px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-tight text-foreground outline-none ring-1 ring-foreground/15"
                style={headingStyle}
              />
            ) : (
              <h3
                onDoubleClick={(e) => { e.stopPropagation(); setEditing("title"); }}
                className="cursor-text select-none break-words text-[length:calc(20px*var(--card-text-scale,1)*var(--card-heading-boost,1))] font-semibold leading-[1.15] tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]"
                style={headingStyle}
                title={card.title}
              >
                {card.title || "Untitled"}
              </h3>
            )}
          </div>

          <div ref={bodyRef} className="relative z-[1] px-4 pb-3.5 pt-1">
            {editing === "content" ? (
              <>
                <textarea
                  ref={textareaRef}
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onBlur={save}
                  autoFocus
                  className="nodrag nopan nowheel no-scrollbar w-full resize-none select-text rounded-md border border-border/70 bg-background/70 p-2 font-mono text-[length:calc(12.5px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed text-foreground outline-none focus:border-foreground/25"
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
                className="cursor-text select-none text-[length:calc(13.5px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed text-foreground/85"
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
        </>
      )}

      <div className="nodrag resize-handle bottom-0 right-0 z-20" onPointerDown={handleResizeStart} />
    </div>
  );
}

export const ConceptBlock = memo(ConceptBlockComponent);
