import { useState, useEffect, useRef } from "react";
import {
  Search,
  Plus,
  StickyNote,
  Type,
  FilePlus2,
  Download,
  Camera,
  Undo2,
  Redo2,
  Maximize2,
  PanelLeft,
  SunMoon,
  Settings,
  Sparkles,
  Trash2,
  Command,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";

export type PaletteAction =
  | "new-card"
  | "new-sticky"
  | "new-text"
  | "new-canvas"
  | "export-png"
  | "screenshot"
  | "undo"
  | "redo"
  | "fit-view"
  | "toggle-sidebar"
  | "toggle-theme"
  | "toggle-thinking"
  | "settings"
  | "clear";

interface CommandItem {
  id: PaletteAction;
  label: string;
  icon: LucideIcon;
  category: "Create" | "Board" | "View" | "Generate" | "Danger";
  shortcut?: string;
  /** Extra words that should match, so "print screen" finds Screenshot. */
  keywords?: string;
}

// The palette is the single index of what the app can do. Actions that belong
// to the canvas are relayed through `nautilus:canvas-command`.
const commands: CommandItem[] = [
  { id: "new-card", label: "New card", icon: Plus, category: "Create", keywords: "concept add idea" },
  { id: "new-sticky", label: "New sticky note", icon: StickyNote, category: "Create", keywords: "post-it note paper" },
  { id: "new-text", label: "New text heading", icon: Type, category: "Create", keywords: "title type" },
  { id: "new-canvas", label: "New canvas", icon: FilePlus2, category: "Create", keywords: "board create" },
  { id: "export-png", label: "Export board as PNG", icon: Download, category: "Board", keywords: "image download save picture" },
  { id: "screenshot", label: "Screenshot (high resolution)", icon: Camera, category: "Board", shortcut: "Ctrl+Shift+L", keywords: "capture print screen prtscr whole app" },
  { id: "undo", label: "Undo", icon: Undo2, category: "Board", shortcut: "Ctrl+Z" },
  { id: "redo", label: "Redo", icon: Redo2, category: "Board", shortcut: "Ctrl+Shift+Z" },
  { id: "fit-view", label: "Fit board to view", icon: Maximize2, category: "View", keywords: "zoom centre center" },
  { id: "toggle-sidebar", label: "Toggle sidebar", icon: PanelLeft, category: "View", shortcut: "Ctrl+B", keywords: "hide show panel" },
  { id: "toggle-theme", label: "Toggle light / dark theme", icon: SunMoon, category: "View", keywords: "appearance colour color night" },
  { id: "settings", label: "Open settings", icon: Settings, category: "View", keywords: "preferences fonts size" },
  { id: "toggle-thinking", label: "Toggle thinking mode", icon: Sparkles, category: "Generate", shortcut: "Ctrl+Shift+M", keywords: "deep reasoning model" },
  { id: "clear", label: "Clear canvas", icon: Trash2, category: "Danger", keywords: "delete remove all reset" },
];

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onAction: (action: PaletteAction) => void;
}

export function CommandPalette({ isOpen, onClose, onAction }: CommandPaletteProps) {
  const [search, setSearch] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const query = search.trim().toLowerCase();
  const filteredCommands = commands.filter((cmd) =>
    !query ||
    `${cmd.label} ${cmd.category} ${cmd.keywords ?? ""}`.toLowerCase().includes(query),
  );
  const selectedCommand = filteredCommands[selectedIndex];

  useEffect(() => {
    if (isOpen) {
      setSearch("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Keyboard navigation should never leave the highlighted row off-screen.
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-command-index="${selectedIndex}"]`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, isOpen]);

  const executeCommand = (commandId: PaletteAction) => {
    onAction(commandId);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filteredCommands.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filteredCommands.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex(
        (prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length,
      );
    } else if (e.key === "Enter" && selectedCommand) {
      e.preventDefault();
      executeCommand(selectedCommand.id);
    }
  };

  if (!isOpen) return null;

  let lastCategory = "";

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] bg-black/40 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: -20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: -20 }}
          transition={{ duration: 0.15 }}
          className="w-[560px] max-w-[calc(100vw-1rem)] glass-panel-solid overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Search input */}
          <div className="flex items-center gap-3 border-b border-border/50 px-4 py-3">
            <Search className="h-5 w-5 text-muted-foreground" />
            <input
              ref={inputRef}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSelectedIndex(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder="Search actions…"
              className="flex-1 border-none bg-transparent text-sm outline-none"
            />
            <kbd className="rounded bg-muted px-2 py-1 text-[10px] text-muted-foreground">
              ESC
            </kbd>
          </div>

          {/* Commands */}
          <div ref={listRef} className="max-h-[360px] overflow-y-auto p-2">
            {filteredCommands.length === 0 ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                No matching actions
              </div>
            ) : (
              filteredCommands.map((cmd, index) => {
                const Icon = cmd.icon;
                const showCategory = cmd.category !== lastCategory;
                lastCategory = cmd.category;
                return (
                  <div key={cmd.id}>
                    {showCategory && (
                      <p className="px-3 pb-1 pt-2.5 text-[9px] font-semibold uppercase tracking-[0.16em] text-muted-foreground/70">
                        {cmd.category}
                      </p>
                    )}
                    <button
                      type="button"
                      data-command-index={index}
                      onClick={() => executeCommand(cmd.id)}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                        index === selectedIndex
                          ? "bg-muted text-foreground"
                          : "hover:bg-muted/50",
                      )}
                    >
                      <Icon className="h-4 w-4 text-muted-foreground" />
                      <span className="flex-1 text-sm">{cmd.label}</span>
                      {cmd.shortcut && (
                        <kbd className="rounded bg-muted-foreground/10 px-2 py-0.5 text-[10px] text-muted-foreground">
                          {cmd.shortcut}
                        </kbd>
                      )}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-border/50 bg-muted/20 px-4 py-2.5">
            <div className="flex items-center gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1">
                <kbd className="rounded bg-muted px-1.5 py-0.5">↑↓</kbd> Navigate
              </span>
              <span className="flex items-center gap-1">
                <kbd className="rounded bg-muted px-1.5 py-0.5">↵</kbd> Select
              </span>
            </div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <Command className="h-3 w-3" />
              <span>+ K to open</span>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
