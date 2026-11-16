import { useEffect, useRef, useState } from "react";
import { Pen, Brush, Highlighter, Eraser, X, Square, Circle, ArrowRight, Minus, Trash2, Undo2, Redo2, Type, PaintBucket, CircleDashed } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { PALETTE_COLORS } from "./nodes/ColorPalettePicker";

export interface DrawingTool {
  type: "pen" | "brush" | "highlighter" | "eraser" | "rectangle" | "circle" | "arrow" | "line" | "text";
  color: string;
  size: number;
  /** Fill rectangles and circles with a translucent tint of the ink colour. */
  fill?: boolean;
  /** Draw lines, shapes and arrows with a dashed stroke. */
  dashed?: boolean;
}

interface DrawingToolbarProps {
  isActive: boolean;
  currentTool: DrawingTool;
  onToolChange: (tool: DrawingTool) => void;
  onClose: () => void;
  onClearDrawings?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

const tools = [
  { id: "pen", icon: Pen, label: "Pen", key: "P" },
  { id: "brush", icon: Brush, label: "Brush", key: "B" },
  { id: "highlighter", icon: Highlighter, label: "Highlighter", key: "H" },
  { id: "line", icon: Minus, label: "Line", key: "L" },
  { id: "rectangle", icon: Square, label: "Rectangle", key: "R" },
  { id: "circle", icon: Circle, label: "Circle", key: "C" },
  { id: "arrow", icon: ArrowRight, label: "Arrow", key: "A" },
  { id: "text", icon: Type, label: "Text", key: "T" },
  { id: "eraser", icon: Eraser, label: "Eraser", key: "E" },
] as const;

const sizes = [2, 4, 8, 12, 20];

export function DrawingToolbar({
  isActive,
  currentTool,
  onToolChange,
  onClose,
  onClearDrawings,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: DrawingToolbarProps) {
  const [showSizePicker, setShowSizePicker] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Close an open palette as soon as the user clicks back on the canvas or
  // another control. A popover should never outlive the interaction that
  // opened it.
  useEffect(() => {
    if (!showColorPicker && !showSizePicker) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setShowColorPicker(false);
        setShowSizePicker(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowColorPicker(false);
        setShowSizePicker(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [showColorPicker, showSizePicker]);

  // Single-letter shortcuts while the drawing toolbar is up. Typing in the
  // floating text box or the prompt must never switch tools.
  useEffect(() => {
    if (!isActive) return;
    const shortcuts: Record<string, DrawingTool["type"]> = {
      p: "pen", b: "brush", h: "highlighter", e: "eraser",
      l: "line", r: "rectangle", c: "circle", a: "arrow", t: "text",
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
      const next = shortcuts[event.key.toLowerCase()];
      if (!next) return;
      event.preventDefault();
      onToolChange({ ...currentTool, type: next });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, currentTool, onToolChange]);

  if (!isActive) return null;

  return (
    <motion.div
      ref={rootRef}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      className="glass-toolbar pointer-events-auto flex max-w-[calc(100vw-2rem)] flex-row flex-wrap items-center justify-center gap-0.5 p-1.5 md:gap-1 md:p-2"
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onMouseMove={(e) => e.stopPropagation()}
    >
      {/* Undo/Redo */}
      <button
        onClick={onUndo}
        disabled={!canUndo}
        className={cn(
          "p-2 rounded-lg transition-all",
          canUndo ? "hover:bg-muted/60 text-muted-foreground" : "opacity-30 cursor-not-allowed text-muted-foreground"
        )}
        title="Undo (Cmd+Z)"
      >
        <Undo2 className="w-4 h-4" />
      </button>
      <button
        onClick={onRedo}
        disabled={!canRedo}
        className={cn(
          "p-2 rounded-lg transition-all",
          canRedo ? "hover:bg-muted/60 text-muted-foreground" : "opacity-30 cursor-not-allowed text-muted-foreground"
        )}
        title="Redo (Cmd+Shift+Z)"
      >
        <Redo2 className="w-4 h-4" />
      </button>

      <div className="h-6 w-px bg-border mx-1" />

      {/* Tool buttons */}
      {tools.map((tool) => {
        const Icon = tool.icon;
        const isSelected = currentTool.type === tool.id;
        return (
          <button
            key={tool.id}
            onClick={() => { onToolChange({ ...currentTool, type: tool.id as DrawingTool["type"] }); setShowColorPicker(false); setShowSizePicker(false); }}
            className={cn(
              "rounded-lg p-2 transition-all",
              isSelected ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground"
            )}
            title={`${tool.label} (${tool.key})`}
          >
            <Icon className="w-4 h-4" strokeWidth={1.7} />
          </button>
        );
      })}

      <div className="h-6 w-px bg-border mx-1" />

      {/* Color picker - using same palette as nodes */}
      <div className="relative">
        <button
          onClick={() => { setShowColorPicker(!showColorPicker); setShowSizePicker(false); }}
          className="w-7 h-7 rounded-lg border-2 border-border transition-all hover:scale-105"
          style={{ backgroundColor: currentTool.color }}
          title="Color"
        />
        <AnimatePresence>
          {showColorPicker && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              className="glass-panel-solid absolute bottom-full right-0 z-[60] mb-2 w-[272px] max-w-[calc(100vw-2rem)] p-3 shadow-2xl"
            >
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-foreground/80">Ink colour</span>
                <span className="text-[9.5px] text-muted-foreground/70">{currentTool.color}</span>
              </div>
              <div className="grid grid-cols-6 gap-2">
                {[
                  { hex: "#000000", label: "Black" },
                  { hex: "#FFFFFF", label: "White" },
                  ...PALETTE_COLORS.map(c => ({ hex: c.css, label: c.label })),
                ].map((c) => (
                  <button
                    key={c.hex}
                    onClick={() => {
                      onToolChange({ ...currentTool, color: c.hex });
                      setShowColorPicker(false);
                    }}
                    className={cn(
                      "h-7 w-7 rounded-full border border-border/50 shadow-sm transition-transform hover:scale-110",
                      currentTool.color === c.hex && "ring-2 ring-foreground/45 ring-offset-2 ring-offset-background"
                    )}
                    style={{ backgroundColor: c.hex }}
                    title={c.label}
                    aria-label={c.label}
                  />
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Size picker */}
      <div className="relative">
        <button
          onClick={() => { setShowSizePicker(!showSizePicker); setShowColorPicker(false); }}
          className="p-2 rounded-lg hover:bg-muted/60 transition-colors flex items-center justify-center"
          title="Size"
        >
          <div
            className="rounded-full bg-foreground"
            style={{
              width: Math.min(currentTool.size + 4, 16),
              height: Math.min(currentTool.size + 4, 16),
            }}
          />
        </button>
        <AnimatePresence>
          {showSizePicker && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.98 }}
              className="glass-panel-solid absolute bottom-full right-0 z-[60] mb-2 w-[248px] max-w-[calc(100vw-2rem)] p-3 shadow-2xl"
            >
              <div className="mb-2 flex items-baseline justify-between">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-foreground/80">Brush size</span>
                <span className="text-[9.5px] text-muted-foreground/70">{currentTool.size}px</span>
              </div>
              <div className="flex items-center justify-between gap-1">
                {sizes.map((size) => (
                  <button
                    key={size}
                    onClick={() => {
                      onToolChange({ ...currentTool, size });
                      setShowSizePicker(false);
                    }}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-foreground/[0.05]",
                      currentTool.size === size && "bg-foreground/[0.07] ring-1 ring-foreground/10"
                    )}
                    title={`${size}px`}
                    aria-label={`${size}px brush`}
                  >
                    <div
                      className="rounded-full bg-foreground"
                      style={{
                        width: Math.min(size + 4, 18),
                        height: Math.min(size + 4, 18),
                      }}
                    />
                  </button>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="h-6 w-px bg-border mx-1" />

      {/* Shape style: translucent fill and dashed strokes. */}
      <button
        onClick={() => onToolChange({ ...currentTool, fill: !currentTool.fill })}
        aria-pressed={!!currentTool.fill}
        className={cn(
          "rounded-lg p-2 transition-all",
          currentTool.fill ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground",
        )}
        title={currentTool.fill ? "Filled shapes (on)" : "Filled shapes"}
      >
        <PaintBucket className="w-4 h-4" strokeWidth={1.7} />
      </button>
      <button
        onClick={() => onToolChange({ ...currentTool, dashed: !currentTool.dashed })}
        aria-pressed={!!currentTool.dashed}
        className={cn(
          "rounded-lg p-2 transition-all",
          currentTool.dashed ? "bg-foreground/[0.07] text-foreground" : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground",
        )}
        title={currentTool.dashed ? "Dashed lines (on)" : "Dashed lines"}
      >
        <CircleDashed className="w-4 h-4" strokeWidth={1.7} />
      </button>

      <div className="h-6 w-px bg-border mx-1" />

      {/* Clear drawings */}
      <button
        onClick={onClearDrawings}
        className="p-2 rounded-lg hover:bg-destructive/10 hover:text-destructive transition-colors text-muted-foreground"
        title="Clear All Drawings"
      >
        <Trash2 className="w-4 h-4" />
      </button>

      {/* Close */}
      <button
        onClick={onClose}
        className="p-2 rounded-lg hover:bg-muted/60 transition-colors text-muted-foreground"
        title="Exit Drawing Mode"
      >
        <X className="w-4 h-4" />
      </button>
    </motion.div>
  );
}
