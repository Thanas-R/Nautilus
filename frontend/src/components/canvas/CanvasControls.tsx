import { Undo2, Redo2, ChevronRight, Menu } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { useIsMobile } from "@/hooks/use-mobile";

interface CanvasControlsProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  children?: React.ReactNode;
}

const SIDEBAR_WIDTH = 260 + 16;

export function CanvasControls({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  sidebarOpen,
  onToggleSidebar,
  children,
}: CanvasControlsProps) {
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <div className="absolute left-2 right-2 top-2 z-30 flex items-center gap-1.5">
        <button
          onClick={onToggleSidebar}
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-all",
            "bg-background/80 backdrop-blur-sm border border-border/50 shadow-sm",
            "hover:bg-muted/60 text-foreground",
          )}
          title="Menu"
        >
          <Menu className="w-4 h-4" strokeWidth={1.75} />
        </button>

        {/* One top row: tools on the left, undo/redo pinned right. Extra tools
            fold into the toolbar's own 3-dot menu as the viewport narrows. */}
        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-border/50 bg-background/80 p-1 shadow-sm backdrop-blur">
          <div className="flex min-w-0 flex-1 items-center gap-0.5">{children}</div>
          <div className="flex shrink-0 items-center gap-0.5 border-l border-border/50 pl-1">
            <button
              onClick={onUndo}
              disabled={!canUndo}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-md transition-all",
                canUndo ? "hover:bg-muted/60 text-foreground" : "text-muted-foreground/40 cursor-not-allowed",
              )}
              aria-label="Undo"
            >
              <Undo2 className="w-4 h-4" strokeWidth={1.75} />
            </button>
            <button
              onClick={onRedo}
              disabled={!canRedo}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-md transition-all",
                canRedo ? "hover:bg-muted/60 text-foreground" : "text-muted-foreground/40 cursor-not-allowed",
              )}
              aria-label="Redo"
            >
              <Redo2 className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Undo/Redo - Top Left, shifts with sidebar */}
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0, left: sidebarOpen ? SIDEBAR_WIDTH : 12 }}
        transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
        className="absolute top-3 z-30 flex max-w-[calc(100vw-24px)] items-center gap-1 overflow-x-auto bg-background/80 backdrop-blur-sm border border-border/50 rounded-lg p-1 shadow-sm"
      >
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className={cn(
            "w-8 h-8 shrink-0 flex items-center justify-center rounded-md transition-all duration-150",
            canUndo ? "hover:bg-muted/60 text-foreground" : "text-muted-foreground/40 cursor-not-allowed"
          )}
          title="Undo"
        >
          <Undo2 className="w-4 h-4" strokeWidth={1.75} />
        </button>
        <div className="w-px h-5 shrink-0 bg-border/50" />
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className={cn(
            "w-8 h-8 shrink-0 flex items-center justify-center rounded-md transition-all duration-150",
            canRedo ? "hover:bg-muted/60 text-foreground" : "text-muted-foreground/40 cursor-not-allowed"
          )}
          title="Redo"
        >
          <Redo2 className="w-4 h-4" strokeWidth={1.75} />
        </button>
        {children && (
          <>
            <div className="w-px h-5 shrink-0 bg-border/50" />
            <div className="flex shrink-0 items-center gap-0.5">{children}</div>
          </>
        )}
      </motion.div>

      {/* Expand sidebar button - desktop only */}
      {!sidebarOpen && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0, left: 12 }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          className="absolute bottom-3 z-30"
        >
          <button
            onClick={onToggleSidebar}
            className={cn(
              "w-9 h-9 flex items-center justify-center rounded-lg transition-all duration-150",
              "bg-background/80 backdrop-blur-sm border border-border/50 shadow-sm",
              "hover:bg-muted/60 text-foreground"
            )}
            title="Expand Sidebar"
          >
            <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </motion.div>
      )}
    </>
  );
}
