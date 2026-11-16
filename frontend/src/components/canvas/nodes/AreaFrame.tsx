import { memo, useState, useEffect, useCallback, useRef } from "react";
import { NodeProps, NodeResizer } from "@xyflow/react";
import { cn } from "@/lib/utils";

export interface AreaFrameData {
  label: string;
  color?: string;
  subtitle?: string;
  /** Set right after a drag creates the group so the title opens for typing. */
  autoEditLabel?: boolean;
  /** Generated frames refit themselves until the reader resizes them. */
  autoFit?: boolean;
  /** Cards wrapped by an auto-generated frame. */
  memberIds?: string[];
  onUpdate?: (data: Partial<AreaFrameData>) => void;
  onLabelContextMenu?: (x: number, y: number) => void;
}

const TINTS: Record<string, string> = {
  green: "border-topic-green/45 bg-topic-green/[0.045] text-topic-green",
  blue: "border-topic-blue/45 bg-topic-blue/[0.045] text-topic-blue",
  purple: "border-topic-purple/45 bg-topic-purple/[0.045] text-topic-purple",
  orange: "border-topic-orange/50 bg-topic-orange/[0.05] text-topic-orange",
  pink: "border-topic-pink/45 bg-topic-pink/[0.045] text-topic-pink",
  mint: "border-topic-mint/55 bg-topic-mint/[0.06] text-topic-mint",
  coral: "border-topic-coral/50 bg-topic-coral/[0.05] text-topic-coral",
  yellow: "border-topic-yellow/55 bg-topic-yellow/[0.07] text-topic-yellow",
  red: "border-red-400/45 bg-red-400/[0.045] text-red-500",
  gray: "border-border bg-muted/20 text-muted-foreground",
};

/** The group title inherits the frame colour instead of always being yellow. */
const LABEL_COLORS: Record<string, string> = {
  green: "text-topic-green",
  blue: "text-topic-blue",
  purple: "text-topic-purple",
  orange: "text-topic-orange",
  pink: "text-topic-pink",
  mint: "text-topic-mint",
  coral: "text-topic-coral",
  yellow: "text-topic-yellow",
  red: "text-red-500",
  gray: "text-muted-foreground",
};

/**
 * A named, tinted outline that groups cards - the Hepta-style category frame.
 * It is created from a selection (or the toolbar) and sits behind the cards, so
 * a board reads as sections without extra containers. Its title sits inside the
 * top edge, and a freshly dragged group opens its title for typing immediately.
 */
function AreaFrameComponent({ data, selected }: NodeProps) {
  const area = data as unknown as AreaFrameData;
  const color = area.color || "green";
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(area.label || "Group 1");
  const [multiLine, setMultiLine] = useState(false);
  const autoEdited = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const displayRef = useRef<HTMLSpanElement>(null);
  const updateRef = useRef(area.onUpdate);
  const protectUntilRef = useRef(0);
  updateRef.current = area.onUpdate;

  useEffect(() => setLabel(area.label || "Group 1"), [area.label]);

  useEffect(() => {
    if (!area.autoEditLabel || autoEdited.current) return;
    autoEdited.current = true;
    // Wait for React Flow to finish mounting/selecting the new group before
    // opening the title, otherwise its focus handling closes the field again.
    const timer = window.setTimeout(() => {
      protectUntilRef.current = Date.now() + 900;
      setEditing(true);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [area.autoEditLabel]);

  useEffect(() => {
    if (!editing) return;
    // React Flow focuses the selected node just after it appears. Win that
    // little race without locking the field open forever.
    const timers = [0, 60, 180, 360].map((delay) => window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [editing]);

  useEffect(() => {
    const field = inputRef.current;
    if (editing && field) {
      // Start at exactly one line, then grow only when the title actually
      // wraps. Measuring from `auto` alone can leave a blank second line.
      field.style.height = "auto";
      const lineHeight = parseFloat(getComputedStyle(field).lineHeight) || 27;
      const nextHeight = Math.max(lineHeight, field.scrollHeight);
      field.style.height = `${nextHeight}px`;
      setMultiLine(nextHeight > lineHeight * 1.35 || label.includes("\n"));
      return;
    }
    const display = displayRef.current;
    if (!display) {
      setMultiLine(false);
      return;
    }
    const measure = () => {
      const lineHeight = parseFloat(getComputedStyle(display).lineHeight) || 27;
      setMultiLine(display.scrollHeight > lineHeight * 1.35 || label.includes("\n"));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(display);
    return () => observer.disconnect();
  }, [editing, label]);

  const save = useCallback(() => {
    protectUntilRef.current = 0;
    setEditing(false);
    const next = label.trim();
    if (next && next !== area.label) {
      area.onUpdate?.({ label: next, autoEditLabel: false });
    } else {
      if (!next) setLabel(area.label || "Group 1");
      // Clear the one-shot trigger once the title has been handled.
      if (area.autoEditLabel) area.onUpdate?.({ autoEditLabel: false });
    }
  }, [label, area]);

  const handleBlur = useCallback(() => {
    if (Date.now() < protectUntilRef.current) {
      // The node itself stole focus while it was being selected. Return the
      // focus to the freshly opened title instead of silently closing it.
      window.setTimeout(() => inputRef.current?.focus(), 20);
      return;
    }
    save();
  }, [save]);

  return (
    <div
      className={cn(
        "relative h-full w-full rounded-[10px] border-2 border-dashed transition-colors pointer-events-none",
        TINTS[color] ?? TINTS.gray,
        selected && "ring-2 ring-foreground/30 ring-offset-2 ring-offset-background",
      )}
    >
      <NodeResizer
        minWidth={180}
        minHeight={110}
        isVisible={selected}
        lineClassName="!border-foreground/30 !rounded-[10px] !pointer-events-auto"
        handleClassName="!h-2.5 !w-2.5 !rounded-[3px] !border-border !bg-background !pointer-events-auto"
      />

      <div className="pointer-events-none absolute inset-0 rounded-[10px]" />

      {/* The group title sits inside the top-left of its region. It remains a
          child of the area node so dragging/resizing the region carries it. */}
      <div className="drag-handle pointer-events-auto absolute left-3.5 right-4 top-2.5 flex max-w-[calc(100%-1.75rem)] cursor-grab items-start gap-2 active:cursor-grabbing">
        <div
          className={cn(
            "min-w-0 w-full",
            multiLine && "border-l-2 border-foreground/20 pl-3",
            LABEL_COLORS[color] ?? LABEL_COLORS.gray,
            editing ? "opacity-100" : "opacity-95",
          )}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            area.onLabelContextMenu?.(event.clientX, event.clientY);
          }}
        >
          {editing ? (
            <textarea
              ref={inputRef}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={handleBlur}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  save();
                }
                if (e.key === "Escape") {
                  protectUntilRef.current = 0;
                  setLabel(area.label || "Group 1");
                  setEditing(false);
                  if (area.autoEditLabel) updateRef.current?.({ autoEditLabel: false });
                }
              }}
              autoFocus
              rows={1}
              className="nodrag nopan w-full max-w-full resize-none overflow-hidden bg-transparent font-display text-[length:calc(26px*var(--card-text-scale,1))] italic leading-[1.05] text-current outline-none placeholder:text-muted-foreground/60"
              placeholder="Group name…"
            />
          ) : (
            <span
              ref={displayRef}
              onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }}
              className="block w-full max-w-full select-none whitespace-pre-wrap break-words font-display text-[length:calc(26px*var(--card-text-scale,1))] italic leading-[1.05] tracking-[-0.025em] drop-shadow-[0_1px_0_hsl(var(--background))]"
              title="Drag to move · double-click to rename · right-click for group settings"
            >
              {area.label || "Group 1"}
            </span>
          )}
        </div>
        {area.subtitle && (
          <span className="mt-1.5 max-w-[220px] truncate text-[11px] font-normal text-muted-foreground/70">
            {area.subtitle}
          </span>
        )}
      </div>
    </div>
  );
}

export const AreaFrame = memo(AreaFrameComponent);
