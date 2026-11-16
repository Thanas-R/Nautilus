import { memo, useState, useRef, useEffect } from "react";
import { Handle, Position, NodeProps, NodeResizer } from "@xyflow/react";
import { cn } from "@/lib/utils";
import { cardTypographyVars, cardFontBoostVars } from "@/lib/cardFonts";
import { levelFromFontSize, textLevel, type TextLevel } from "@/lib/textLevels";

export type TextVariant = "plain" | "quote" | "label";

export interface TextNodeData {
  text: string;
  /** Heading scale: body text through H1. */
  level?: TextLevel;
  fontSize?: number;
  color?: string;
  headingFont?: string;
  /** Legacy text font. */
  font?: string;
  align?: "left" | "center" | "right";
  variant?: TextVariant;
  /** Opens the editor as soon as the node is created. */
  autoEdit?: boolean;
  onUpdate?: (data: Partial<TextNodeData>) => void;
  onDelete?: () => void;
}

/**
 * The Text tool is a heading-style text card: one editable block that can be
 * promoted from body text through H1, with a font family, colour and alignment.
 */
function TextNodeComponent({ data, selected }: NodeProps) {
  const nodeData = data as unknown as TextNodeData;
  const [isEditing, setIsEditing] = useState(false);
  const [editText, setEditText] = useState(nodeData.text);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const autoEdited = useRef(false);
  const typographyVars = cardTypographyVars(nodeData.headingFont || nodeData.font, undefined);
  const fontBoostVars = cardFontBoostVars(nodeData.headingFont || nodeData.font, undefined);
  const level = textLevel(nodeData.level ?? levelFromFontSize(nodeData.fontSize));
  const variant = nodeData.variant || "plain";

  useEffect(() => {
    setEditText(nodeData.text);
  }, [nodeData.text]);

  const { autoEdit, onUpdate } = nodeData;
  useEffect(() => {
    if (!autoEdit || autoEdited.current) return;
    autoEdited.current = true;
    setIsEditing(true);
    onUpdate?.({ autoEdit: false });
  }, [autoEdit, onUpdate]);

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  useEffect(() => {
    const node = inputRef.current;
    if (!node || !isEditing) return;
    node.style.height = "auto";
    node.style.height = `${Math.max(node.scrollHeight, level.fontSize * 1.4)}px`;
  }, [editText, isEditing, level.fontSize]);

  const handleSave = () => {
    const next = editText.trim();
    if (next !== nodeData.text) nodeData.onUpdate?.({ text: next });
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSave();
      return;
    }
    if (e.key === "Escape") {
      setEditText(nodeData.text);
      setIsEditing(false);
    }
  };

  const textStyle = {
    fontFamily: "var(--card-heading-font)",
    fontSize: `calc(${nodeData.fontSize || level.fontSize}px * var(--card-text-scale, 1) * var(--card-heading-boost, 1))`,
    fontWeight: level.fontWeight,
    lineHeight: level.lineHeight,
    letterSpacing: level.letterSpacing,
    color: nodeData.color || undefined,
    textAlign: nodeData.align || "left",
  } as React.CSSProperties;

  return (
    <div
      className={cn(
        "drag-handle relative w-fit max-w-[880px] min-w-[80px] cursor-grab rounded-[10px]",
        selected && "ring-2 ring-foreground/20 ring-offset-2 ring-offset-background",
      )}
      style={{ ...typographyVars, ...fontBoostVars }}
    >
      {selected && (
        <NodeResizer
          minWidth={80}
          minHeight={24}
          lineClassName="!border-foreground/25"
          handleClassName="!h-2 !w-2 !rounded-[2px] !border-border !bg-background"
        />
      )}

      <Handle type="target" position={Position.Top} className="!h-0 !w-0 !border-none !bg-transparent" />
      <Handle type="target" position={Position.Left} className="!h-0 !w-0 !border-none !bg-transparent" />

      {isEditing ? (
        <textarea
          ref={inputRef}
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          onBlur={handleSave}
          onKeyDown={handleKeyDown}
          onDoubleClick={(e) => e.stopPropagation()}
          className={cn(
            "nodrag nopan nowheel w-[min(720px,80vw)] resize-none rounded-md border border-foreground/15 bg-background/85 p-2 outline-none",
            variant === "label" && "uppercase tracking-[0.14em]",
          )}
          style={textStyle}
          rows={Math.max(1, editText.split("\n").length)}
          placeholder="Type something…"
        />
      ) : (
        <div
          onDoubleClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
          className={cn(
            "cursor-text select-none whitespace-pre-wrap",
            variant === "quote" && "border-l-2 border-topic-yellow/70 pl-3 italic",
            variant === "label" && "inline-block rounded-full border border-border/70 bg-muted/30 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em]",
          )}
          style={textStyle}
        >
          {nodeData.text || <span className="text-muted-foreground/50">Type something…</span>}
        </div>
      )}

      <Handle type="source" position={Position.Bottom} className="!h-0 !w-0 !border-none !bg-transparent" />
      <Handle type="source" position={Position.Right} className="!h-0 !w-0 !border-none !bg-transparent" />
    </div>
  );
}

export const TextNode = memo(TextNodeComponent);
