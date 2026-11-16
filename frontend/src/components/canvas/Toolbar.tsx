import { MousePointer2, FileText, Pencil, Type, Trash2, StickyNote, BoxSelect, MoreHorizontal, Frame, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { useIsMobile } from "@/hooks/use-mobile";
import { useEffect, useRef, useState } from "react";
import { STICKY_COLORS } from "@/lib/stickyColors";

type ToolbarOrientation = "horizontal" | "vertical";

interface ToolbarProps {
  activeTool: string;
  onToolChange: (tool: string) => void;
  onAddContent: () => void;
  onAddDocument: () => void;
  onAddSticky: (color: string) => void;
  onAddArea: () => void;
  onClear: () => void;
  orientation?: ToolbarOrientation;
  /** Bare row of buttons for the shared mobile top bar (no glass shell). */
  inline?: boolean;
}

// The original rail was one continuous column. Group sits above Sticky so the
// two selection tools read top-to-bottom, then the card tools follow.
const desktopTools = ["select", "region", "area", "sticky", "content", "document", "draw", "text"];

const toolMeta: Record<string, { icon: React.ElementType; label: string; hint?: string }> = {
  select: { icon: MousePointer2, label: "Select", hint: "Move cards and pan the board" },
  region: { icon: BoxSelect, label: "Select region", hint: "Drag a region to select the cards inside" },
  sticky: { icon: StickyNote, label: "Sticky note", hint: "Pick a paper colour" },
  content: { icon: Square, label: "Add card", hint: "A flexible idea card" },
  document: { icon: FileText, label: "Document card", hint: "Long-form markdown and tables" },
  area: { icon: Frame, label: "Group selection", hint: "Wrap the selected cards into a group" },
  draw: { icon: Pencil, label: "Draw", hint: "Pen, shapes and highlighter" },
  text: { icon: Type, label: "Text / heading", hint: "Body text through H1" },
};

const mobileMainTools = ["select", "sticky", "draw"];
const mobileExtraTools = ["region", "area", "content", "document", "text"];

// Inline (mobile top bar) mode spreads the tool row across the available
// width and folds whatever does not fit into the 3-dot menu.
const inlineToolOrder = ["select", "region", "sticky", "content", "document", "area", "draw", "text"];
const INLINE_BUTTON_SLOT = 40;

function StickyPalette({ onPick, compact = false }: { onPick: (color: string) => void; compact?: boolean }) {
  return (
    <div className={cn("glass-toolbar p-3", compact ? "w-[228px]" : "w-[246px]")}>
      <div className="mb-2 flex items-baseline justify-between px-0.5">
        <span className="text-[11px] font-semibold text-foreground">Sticky notes</span>
        <span className="text-[10px] text-muted-foreground">Pick a colour</span>
      </div>
      <div className="grid grid-cols-4 gap-2">
        {STICKY_COLORS.map((color) => (
          <button
            key={color.id}
            onClick={() => onPick(color.id)}
            title={color.label}
            aria-label={`${color.label} sticky note`}
            className="group relative h-[52px] w-[52px] rounded-[3px] shadow-[0_1px_2px_rgba(0,0,0,0.12)] transition-transform hover:-translate-y-0.5 hover:shadow-[0_3px_8px_rgba(0,0,0,0.16)]"
            style={{
              backgroundColor: color.bg,
              clipPath: "polygon(0 0, 100% 0, 100% 78%, 78% 100%, 0 100%)",
            }}
          >
            <span
              className="absolute bottom-0 right-0 h-[12px] w-[12px]"
              style={{ background: `linear-gradient(135deg, transparent 48%, ${color.fold} 50%)` }}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toolbar({
  activeTool,
  onToolChange,
  onAddContent,
  onAddDocument,
  onAddSticky,
  onAddArea,
  onClear,
  orientation = "vertical",
  inline = false,
}: ToolbarProps) {
  const isMobile = useIsMobile();
  const [showMore, setShowMore] = useState(false);
  const [stickyOpen, setStickyOpen] = useState(false);
  const [inlineVisible, setInlineVisible] = useState(3);
  const toolbarRef = useRef<HTMLDivElement>(null);

  // The inline row is the full width of the mobile top bar. Measure it so the
  // number of visible tools follows the device width instead of assuming one.
  useEffect(() => {
    if (!inline) return;
    const element = toolbarRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const available = element.clientWidth;
      if (!available) return;
      const count = Math.max(2, Math.min(
        inlineToolOrder.length,
        Math.floor((available - 46) / INLINE_BUTTON_SLOT),
      ));
      setInlineVisible((current) => (current === count ? current : count));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [inline]);

  const visibleTools = inline ? inlineToolOrder.slice(0, inlineVisible) : mobileMainTools;
  const overflowTools = inline ? inlineToolOrder.slice(inlineVisible) : mobileExtraTools;

  // A palette is a popover, not a mode: clicking anywhere else dismisses it.
  useEffect(() => {
    if (!showMore && !stickyOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(event.target as Node)) {
        setShowMore(false);
        setStickyOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowMore(false);
        setStickyOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showMore, stickyOpen]);

  const handleToolClick = (toolId: string) => {
    if (toolId === "sticky") {
      setStickyOpen((open) => !open);
      return;
    }
    setStickyOpen(false);
    if (toolId === "content") onAddContent();
    else if (toolId === "document") onAddDocument();
    else if (toolId === "area") onAddArea();
    else onToolChange(toolId);
    setShowMore(false);
  };

  const pickSticky = (color: string) => {
    onAddSticky(color);
    setStickyOpen(false);
    setShowMore(false);
  };

  const button = (id: string, extra?: string) => {
    const meta = toolMeta[id];
    if (!meta) return null;
    const Icon = meta.icon;
    const active =
      activeTool === id ||
      (id === "area" && activeTool === "group-region") ||
      (id === "sticky" && stickyOpen);
    return (
      <motion.button
        key={id}
        initial={{ opacity: 0, y: -3 }}
        animate={{ opacity: 1, y: 0 }}
        onClick={() => handleToolClick(id)}
        className={cn(
          "group/tool relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all duration-150 hover:bg-muted/60 hover:text-foreground",
          active && "bg-foreground/[0.055] text-foreground",
          extra,
        )}
        aria-label={meta.label}
      >
        <Icon className="h-4 w-4" strokeWidth={1.75} />
        <span
          className={cn(
            "pointer-events-none absolute z-[90] w-max max-w-[210px] whitespace-normal rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-left text-[10px] font-medium leading-snug text-popover-foreground opacity-0 shadow-lg backdrop-blur-md transition-opacity duration-150 delay-100 group-hover/tool:opacity-100",
            inline
              ? "top-full left-1/2 mt-2 -translate-x-1/2"
              : orientation === "horizontal"
                ? "bottom-full left-1/2 mb-2 -translate-x-1/2"
                : "left-full top-1/2 ml-2 -translate-y-1/2",
          )}
        >
          <span className="block">{meta.label}</span>
          {meta.hint && <span className="mt-0.5 block font-normal text-muted-foreground">{meta.hint}</span>}
        </span>
      </motion.button>
    );
  };

  const separator = (key: string) =>
    orientation === "horizontal"
      ? <div key={key} className="mx-1 h-5 w-px shrink-0 bg-border/50" />
      : <div key={key} className="my-1.5 h-px w-full shrink-0 bg-border/60" />;

  if (isMobile) {
    return (
      <div ref={toolbarRef} className={cn("relative", inline ? "flex min-w-0 flex-1 items-center" : "")}>
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            "flex flex-row items-center gap-0.5",
            inline ? "min-w-0 flex-1 justify-between" : "glass-toolbar p-1",
          )}
        >
          {visibleTools.map((id) => button(id))}
          <div className="mx-0.5 h-5 w-px shrink-0 bg-border/50" />
          <button
            onClick={() => { setShowMore((open) => !open); setStickyOpen(false); }}
            className={cn(
              "group/tool relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-all hover:bg-muted/60 hover:text-foreground",
              showMore && "bg-foreground/[0.055] text-foreground",
            )}
            aria-label="More tools"
          >
            <MoreHorizontal className="h-4 w-4" strokeWidth={1.75} />
            <span
              className={cn(
                "pointer-events-none absolute left-1/2 z-[90] -translate-x-1/2 whitespace-nowrap rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-[10px] font-medium text-popover-foreground opacity-0 shadow-lg backdrop-blur-md transition-opacity delay-100 group-hover/tool:opacity-100",
                inline ? "top-full mt-2" : "bottom-full mb-2",
              )}
            >
              More tools
            </span>
          </button>
          {!inline && (
            <>
              <div className="mx-1 h-5 w-px bg-border/50" />
              <button onClick={onClear} className="group/tool relative flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive" aria-label="Clear canvas">
                <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                <span className="pointer-events-none absolute bottom-full left-1/2 z-[90] mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-[10px] font-medium text-popover-foreground opacity-0 shadow-lg backdrop-blur-md transition-opacity delay-100 group-hover/tool:opacity-100">
                  Clear canvas
                </span>
              </button>
            </>
          )}
        </motion.div>

        <AnimatePresence>
          {(showMore || stickyOpen) && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.96 }}
              transition={{ duration: 0.14 }}
              className={cn("absolute z-[85]", inline ? "left-0 top-full mt-2" : "bottom-full left-0 mb-2")}
            >
              {stickyOpen ? (
                <StickyPalette onPick={pickSticky} compact />
              ) : (
                <div className="glass-toolbar flex flex-row items-center gap-0.5 p-1">
                  {overflowTools.map((id) => button(id))}
                  {inline && (
                    <>
                      <div className="mx-1 h-5 w-px bg-border/50" />
                      <button
                        onClick={onClear}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                        aria-label="Clear canvas"
                        title="Clear canvas"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                      </button>
                    </>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div ref={toolbarRef} className="relative">
      <motion.div
        initial={{ opacity: 0, y: orientation === "horizontal" ? 10 : 0, x: orientation === "vertical" ? -10 : 0 }}
        animate={{ opacity: 1, y: 0, x: 0 }}
        className={cn(
          "glass-toolbar flex p-1.5",
          orientation === "horizontal" ? "flex-row items-center gap-0.5" : "flex-col gap-0.5",
        )}
      >
        {desktopTools.flatMap((id) => [
          button(id),
          id === "area" ? separator("group-sticky") : null,
        ])}
        {separator("clear")}
        <button
          onClick={onClear}
          className="group/tool relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
          aria-label="Clear canvas"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.75} />
          <span
            className={cn(
              "pointer-events-none absolute z-[90] whitespace-nowrap rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-[10px] font-medium text-popover-foreground opacity-0 shadow-lg backdrop-blur-md transition-opacity delay-100 group-hover/tool:opacity-100",
              orientation === "horizontal"
                ? "bottom-full left-1/2 mb-2 -translate-x-1/2"
                : "left-full top-1/2 ml-2 -translate-y-1/2",
            )}
          >
            Clear canvas
          </span>
        </button>
      </motion.div>

      <AnimatePresence>
        {stickyOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className={cn(
              "absolute z-[85]",
              orientation === "horizontal"
                ? "bottom-full left-0 mb-2"
                : "left-full top-0 ml-2",
            )}
          >
            <StickyPalette onPick={pickSticky} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
