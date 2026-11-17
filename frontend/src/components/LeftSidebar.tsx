import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Plus, Settings, Command, Star, X, PanelLeft, Pencil, Check, Search, MessageSquare, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { storageKey } from "@/lib/storage";
import { ChatSession } from "@/hooks/useChatHistory";
import { useIsMobile } from "@/hooks/use-mobile";
import { iconForTitle, resolveCardIcon } from "@/lib/cardIcons";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface LeftSidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  sessions: ChatSession[];
  activeSessionId: string | null;
  onNewCanvas: () => void;
  onSelectSession: (id: string) => void;
  onDeleteSession?: (id: string) => void;
  onRenameSession?: (id: string, name: string) => void;
  onOpenSettings: () => void;
  onOpenRatings: () => void;
  onOpenCommandPalette: () => void;
  /** Canvases with a generation still running in the background. */
  generatingCanvasIds?: string[];
}

/** Searchable text for one canvas: its name plus the titles and labels stored
 *  in the local copy. Reading from localStorage keeps search instant and works
 *  before the remote board list has answered. */
function canvasSearchText(session: ChatSession): string {
  const parts = [session.name, session.icon];
  const canvasId = session.canvas_id || session.id;
  for (const kind of ["canvas-nodes", "canvas-edges"]) {
    try {
      const raw = localStorage.getItem(storageKey(`${kind}-${canvasId}`));
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      for (const entry of parsed.slice(0, 60)) {
        const data = entry?.data ?? entry;
        if (typeof data?.title === "string") parts.push(data.title);
        if (typeof data?.label === "string") parts.push(data.label);
        if (typeof data?.content === "string") parts.push(data.content.slice(0, 400));
      }
    } catch {
      // A malformed local copy should not break the sidebar.
    }
  }
  return parts.join(" ").toLowerCase();
}

export function LeftSidebar({
  isOpen,
  onToggle,
  sessions,
  activeSessionId,
  onNewCanvas,
  onSelectSession,
  onDeleteSession,
  onRenameSession,
  onOpenSettings,
  onOpenRatings,
  onOpenCommandPalette,
  generatingCanvasIds = [],
}: LeftSidebarProps) {
  const isMobile = useIsMobile();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Built once per session list so typing filters instantly instead of
  // re-reading every board for every keystroke.
  const searchIndex = useMemo(() => {
    const index = new Map<string, string>();
    for (const session of sessions) index.set(session.id, canvasSearchText(session));
    return index;
  }, [sessions]);

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString();
  };

  const startRename = (session: ChatSession) => {
    setRenamingId(session.id);
    setRenameValue(session.name);
  };

  const commitRename = () => {
    if (renamingId && renameValue.trim()) {
      onRenameSession?.(renamingId, renameValue.trim());
    }
    setRenamingId(null);
    setRenameValue("");
  };

  const filteredSessions = useMemo(() => {
    const terms = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return sessions;
    return sessions.filter((session) => {
      const haystack = searchIndex.get(session.id) ?? session.name.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [sessions, searchQuery, searchIndex]);

  const deleteSessionName = deleteConfirmId
    ? sessions.find((s) => s.id === deleteConfirmId)?.name || "this canvas"
    : "";

  const handleSelectAndClose = (id: string) => {
    onSelectSession(id);
    if (isMobile) onToggle();
  };

  const downloadSession = (session: ChatSession) => {
    if (session.id !== activeSessionId) onSelectSession(session.id);
    // Name the board whose PNG we want. The canvas queues the export and runs
    // it once that board has actually finished loading, so the picture is never
    // of the previous board.
    window.dispatchEvent(
      new CustomEvent("nautilus:export-png", { detail: { canvasId: session.canvas_id } }),
    );
  };

  const sidebarContent = (
    <>
      {/* Header */}
      <div className="px-3 pb-2 pt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="brand-nautilus leading-none">Nautilus</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={onNewCanvas}
              className="w-7 h-7 flex items-center justify-center rounded-lg bg-foreground text-background hover:bg-foreground/80 transition-colors"
              title="New Canvas"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            {isMobile && (
              <button
                onClick={onToggle}
                className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-muted/60 transition-colors"
              >
                <X className="w-4 h-4 text-muted-foreground" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="px-3 py-2">
        <div className="flex items-center gap-2 px-2.5 py-2 md:py-1.5 rounded-lg bg-muted/40 border border-border/30 focus-within:border-foreground/20">
          <Search className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") setSearchQuery(""); }}
            placeholder="Search canvases…"
            aria-label="Search canvases"
            enterKeyHint="search"
            className="flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground/60 [&::-webkit-search-cancel-button]:hidden"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              aria-label="Clear canvas search"
              className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-colors hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Session History. The list scrolls but never draws a scrollbar: a
          visible track here showed up in every screenshot of the board. */}
      <div className="no-scrollbar flex-1 overflow-y-auto px-2 py-1">
        <div className="space-y-0.5">
          {filteredSessions.length === 0 ? (
            <p className="text-center text-muted-foreground text-xs py-6">
              {searchQuery.trim() ? `No canvases match "${searchQuery.trim()}"` : "No canvases yet"}
            </p>
          ) : (
            filteredSessions.map((session) => {
              const SessionIcon =
                resolveCardIcon(session.icon) ??
                resolveCardIcon(iconForTitle(session.name) ?? undefined) ??
                MessageSquare;
              const isGeneratingHere = !!session.canvas_id && generatingCanvasIds.includes(session.canvas_id);
              return (
                <div key={session.id} className="relative group">
                  {renamingId === session.id ? (
                  <div className="flex items-center gap-1 p-1.5">
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename();
                        if (e.key === "Escape") { setRenamingId(null); setRenameValue(""); }
                      }}
                      onBlur={commitRename}
                      placeholder="Edit canvas name…"
                      aria-label="Edit canvas name"
                      className="min-w-0 flex-1 rounded-[9px] border border-border/60 bg-background/80 px-2.5 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-foreground/25"
                    />
                    <button onClick={commitRename} className="p-1 rounded hover:bg-muted">
                      <Check className="w-3 h-3 text-foreground" />
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => handleSelectAndClose(session.id)}
                    className="w-full flex items-center gap-2 p-2.5 md:p-2 rounded-lg text-left transition-colors pr-[78px] hover:bg-muted/30"
                  >
                    <SessionIcon
                      className={cn(
                        "h-[18px] w-[18px] flex-shrink-0 self-center",
                        isGeneratingHere
                          ? "animate-pulse text-topic-green"
                          : activeSessionId === session.id ? "text-foreground" : "text-muted-foreground/55",
                      )}
                      strokeWidth={1.9}
                    />
                    <div className="flex-1 min-w-0">
                      <p className={cn(
                        "text-xs truncate transition-colors",
                        activeSessionId === session.id ? "font-semibold text-foreground" : "font-normal text-muted-foreground/60"
                      )}>{session.name}</p>
                      <p className={cn(
                        "text-[10px] truncate",
                        activeSessionId === session.id ? "text-muted-foreground" : "text-muted-foreground/40"
                      )}>
                        {isGeneratingHere ? "Generating…" : formatDate(session.updated_at)}
                      </p>
                    </div>
                  </button>
                )}

                {renamingId !== session.id && (
                  <div className={cn(
                    "absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded-[9px] border border-border/40 bg-background/95 p-0.5 shadow-sm backdrop-blur transition-opacity",
                    isMobile ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  )}>
                    <button
                      onClick={(e) => { e.stopPropagation(); downloadSession(session); }}
                      className="rounded-[7px] p-1.5 transition-colors hover:bg-muted md:p-1"
                      title="Download board"
                      aria-label="Download board"
                    >
                      <Download className="h-3 w-3 text-muted-foreground" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); startRename(session); }}
                      className="rounded-[7px] p-1.5 transition-colors hover:bg-muted md:p-1"
                      title="Edit name"
                      aria-label="Edit name"
                    >
                      <Pencil className="h-3 w-3 text-muted-foreground" />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); setDeleteConfirmId(session.id); }}
                      className="rounded-[7px] p-1.5 transition-colors hover:bg-destructive/20 md:p-1"
                      title="Delete"
                      aria-label="Delete canvas"
                    >
                      <X className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                    </button>
                  </div>
                )}
              </div>
              );
            })
          )}
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-border/30 px-3 py-2 flex items-center gap-1">
        <button
          onClick={() => { onOpenSettings(); if (isMobile) onToggle(); }}
          className="flex items-center gap-1.5 px-2.5 h-9 md:h-8 rounded-lg hover:bg-muted/60 transition-colors flex-1"
          title="Settings"
        >
          <Settings className="w-4 h-4 text-muted-foreground flex-shrink-0" />
          <span className="text-xs text-muted-foreground font-medium">Settings</span>
        </button>
        <button
          onClick={() => { onOpenRatings(); if (isMobile) onToggle(); }}
          className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-muted/60 transition-colors flex-shrink-0"
          title="Rate links"
          aria-label="Rate links"
        >
          <Star className="w-4 h-4 text-muted-foreground" strokeWidth={1.75} />
        </button>
        {!isMobile && (
          <button
            onClick={onOpenCommandPalette}
            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-muted/60 transition-colors flex-shrink-0"
            title="Command (Ctrl+K)"
          >
            <Command className="w-4 h-4 text-muted-foreground" />
          </button>
        )}
        {!isMobile && (
          <button
            onClick={onToggle}
            className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-muted/60 transition-colors flex-shrink-0"
            title="Collapse Sidebar"
          >
            <PanelLeft className="w-4 h-4 text-muted-foreground" />
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      <AnimatePresence mode="wait">
        {isOpen && (
          isMobile ? (
            <>
              {/* Full-screen backdrop */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                onClick={onToggle}
                className="absolute inset-0 z-40 bg-black/40"
              />
              {/* Full-width sidebar */}
              <motion.div
                initial={{ x: "-100%" }}
                animate={{ x: 0 }}
                exit={{ x: "-100%" }}
                transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
                className="absolute left-0 top-0 bottom-0 z-50 w-[85%] max-w-[320px] flex flex-col bg-background border-r border-border/30 overflow-hidden"
              >
                {sidebarContent}
              </motion.div>
            </>
          ) : (
            <motion.div
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: 260, opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
              className="absolute left-3 top-3 bottom-3 z-50 flex flex-col glass-panel-solid overflow-hidden px-[2px] py-[2px]"
              style={{ borderRadius: 16 }}
            >
              {sidebarContent}
            </motion.div>
          )
        )}
      </AnimatePresence>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={!!deleteConfirmId} onOpenChange={(open) => { if (!open) setDeleteConfirmId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete canvas?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "<span className="font-medium">{deleteSessionName}</span>"? This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (deleteConfirmId) onDeleteSession?.(deleteConfirmId);
                setDeleteConfirmId(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
