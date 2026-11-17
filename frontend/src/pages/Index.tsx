import { useState, useCallback, useEffect, useRef, lazy, Suspense } from "react";
import { toast } from "sonner";
import { RatingPanel } from "@/components/canvas/RatingPanel";
import { LeftSidebar } from "@/components/LeftSidebar";
import { SettingsPanel, type CanvasSettings, type CardSpacing } from "@/components/SettingsPanel";
import { CommandPalette, type PaletteAction } from "@/components/CommandPalette";
import { useCanvasStore, CanvasStoreProvider } from "@/hooks/useCanvasStore";
import { useChatHistory } from "@/hooks/useChatHistory";
import { cardFontFamily, normaliseCardFont } from "@/lib/cardFonts";
import { DEFAULT_CARD_TEXT_SCALE, normaliseCardTextScale } from "@/lib/cardTextScale";
import { captureScreen } from "@/lib/exportBoard";
import { runCanvasCommand } from "@/lib/canvasCommands";
import backgroundImg from "@/assets/background-scenery.webp";

const SETTINGS_KEY = "nautilus-settings";

// The canvas and everything it drags in (React Flow, the card renderer,
// drawing tools) is split into its own chunk. The shell paints first and the
// board arrives a moment later instead of blocking the first frame.
const KnowledgeCanvas = lazy(() =>
  import("@/components/canvas/KnowledgeCanvas").then((module) => ({
    default: module.KnowledgeCanvas,
  })),
);

function CanvasFallback() {
  return (
    <div className="flex h-full w-full items-center justify-center">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
        Preparing the canvas
      </div>
    </div>
  );
}

function defaultFlowchartDirection(): "TB" | "LR" {
  // Vertical reads best on a canvas at any width; a saved Horizontal choice
  // is still respected by loadSettings().
  return "TB";
}

/**
 * Far was the old default, so v8 turns an untouched Far into the new Default
 * once. Explicit Close and Ultra choices survive the migration.
 */
function normaliseCardSpacing(value: unknown, version: number): CardSpacing {
  if (version < 8 && (value === "close" || value === "ultra")) return value;
  if (version < 8) return "default";
  return value === "close" || value === "default" || value === "far" || value === "ultra"
    ? value
    : "default";
}

function loadSettings(): CanvasSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const version = typeof parsed.settingsVersion === "number" ? parsed.settingsVersion : 1;
      const storedScale =
        typeof parsed.cardTextScale === "number" && parsed.cardTextScale > 0.5 && parsed.cardTextScale < 2
          ? parsed.cardTextScale
          : null;
      return {
        ...parsed,
        theme: parsed.theme === "dark" ? "dark" : "light",
        flowchartDirection:
          parsed.flowchartDirection === "TB" || parsed.flowchartDirection === "LR"
            ? parsed.flowchartDirection
            : defaultFlowchartDirection(),
        headingFont: parsed.headingFont ?? "display",
        // Older boards defaulted body copy to the display serif. Migrate that
        // one generation only; a deliberate Display choice made after v2 stays.
        bodyFont:
          version < 2 && parsed.bodyFont === "display"
            ? "sans"
            : parsed.bodyFont ?? "sans",
        // v7 resets default to XL (1.3). Force-migrate anyone who had the
        // old 3XL (1.7) default; a deliberate 3XL choice made in v7+ stays.
        cardTextScale:
          storedScale == null
            ? DEFAULT_CARD_TEXT_SCALE
            : version < 7 && storedScale === 1.7
              ? DEFAULT_CARD_TEXT_SCALE
              : version < 4 && (storedScale === 1 || storedScale === 1.15)
                ? DEFAULT_CARD_TEXT_SCALE
                : normaliseCardTextScale(storedScale),
        cardSpacing: normaliseCardSpacing(parsed.cardSpacing, version),
        settingsVersion: 8,
      };
    }
  } catch {
    // A malformed or missing settings entry falls back to the defaults below.
  }
  return {
    theme: "light",
    canvasBackground: "none",
    flowchartDirection: defaultFlowchartDirection(),
    smartHandles: true,
    headingFont: "display",
    bodyFont: "sans",
    cardTextScale: DEFAULT_CARD_TEXT_SCALE,
    // Default keeps a generated tree readable without pushing branches to the
    // far edges of the canvas.
    cardSpacing: "default",
    showImages: true,
    snapToGrid: false,
    settingsVersion: 8,
  };
}

function saveSettings(s: CanvasSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...s, settingsVersion: 8 }));
  } catch {
    // Private mode or quota: settings last for this session only.
  }
}

const IndexContent = () => {
  // The sidebar always starts open; the key it used to read was never written.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ratingsOpen, setRatingsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const [settings, setSettings] = useState<CanvasSettings>(loadSettings);
  const shellRef = useRef<HTMLDivElement | null>(null);

  const takeScreenshot = useCallback(async () => {
    const target = shellRef.current;
    if (!target) return;
    try {
      toast.loading("Capturing the screen…", { id: "capture-screen" });
      await captureScreen(target);
      toast.success("Screenshot saved as a PNG", { id: "capture-screen" });
    } catch (error) {
      console.warn("Screen capture failed:", error);
      toast.error(
        error instanceof Error ? error.message : "Could not capture the screen",
        { id: "capture-screen" },
      );
    }
  }, []);

  const handleSettingsChange = useCallback((newSettings: CanvasSettings) => {
    setSettings(newSettings);
    saveSettings(newSettings);
  }, []);

  const {
    nodes,
    loadCanvasById,
    canvasId,
    flushSave,
    saveStatus,
    generatingCanvasIds,
  } = useCanvasStore();

  const {
    sessions,
    activeSession,
    activeSessionId,
    createSession,
    selectSession,
    updateSessionName,
    updateSessionIcon,
    deleteSession,
  } = useChatHistory();

  // Load canvas when active session changes
  useEffect(() => {
    if (activeSession?.canvas_id && activeSession.canvas_id !== canvasId) {
      loadCanvasById(activeSession.canvas_id);
    }
  }, [activeSession?.canvas_id, canvasId, loadCanvasById]);

  // Apply theme from settings
  useEffect(() => {
    document.documentElement.classList.toggle("dark", settings.theme === "dark");
  }, [settings.theme]);

  // Card typography and picture visibility are global canvas preferences.
  // Per-card font choices set the same variables on the card itself.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(
      "--card-heading-font",
      cardFontFamily(settings.headingFont ?? settings.cardFont ?? "display"),
    );
    root.style.setProperty(
      "--card-body-font",
      cardFontFamily(settings.bodyFont ?? "sans"),
    );
    // Script faces need a little more size to read like the other families.
    root.style.setProperty(
      "--card-heading-boost",
      normaliseCardFont(settings.headingFont ?? settings.cardFont ?? "display") === "script" ? "1.2" : "1",
    );
    root.style.setProperty(
      "--card-body-boost",
      normaliseCardFont(settings.bodyFont ?? "sans") === "script" ? "1.2" : "1",
    );
    root.style.setProperty("--card-text-scale", String(settings.cardTextScale ?? DEFAULT_CARD_TEXT_SCALE));
    root.classList.toggle("hide-card-images", settings.showImages === false);
  }, [settings.headingFont, settings.bodyFont, settings.cardFont, settings.showImages, settings.cardTextScale]);


  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "b") {
        e.preventDefault();
        setSidebarOpen(prev => !prev);
      }
      // Capture the whole app at 2× from anywhere. Print Screen stays bound too,
      // but many keyboards (and laptop Fn rows) never deliver that key.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        void takeScreenshot();
        return;
      }
      if (e.key === "Escape") {
        setCommandPaletteOpen(false);
        setSettingsOpen(false);
        setRatingsOpen(false);
      }
      // PrtScr captures the whole app (background, sidebar, toolbars and cards)
      // instead of leaving the browser's own clipboard screenshot behind.
      if (e.key === "PrintScreen") {
        e.preventDefault();
        void takeScreenshot();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [takeScreenshot]);

  const handleNewCanvas = useCallback(async () => {
    // Block creating a new canvas if current one is empty
    if (nodes.length === 0) {
      toast.info("Add some content to the current canvas first");
      return;
    }
    flushSave();
    const session = await createSession();
    if (session) {
      // loadCanvasById will load the new empty canvas
    }
  }, [createSession, flushSave, nodes.length]);

  const handleSelectSession = useCallback((id: string) => {
    flushSave();
    selectSession(id);
  }, [selectSession, flushSave]);

  const handleDeleteSession = useCallback(async (id: string) => {
    await deleteSession(id);
  }, [deleteSession]);

  const handleClearCanvas = useCallback(() => {
    // The canvas also owns the drawing layer, so let it clear both.
    runCanvasCommand("clear");
    setCommandPaletteOpen(false);
  }, []);

  const handlePaletteAction = useCallback((action: PaletteAction) => {
    switch (action) {
      case "new-card":
        runCanvasCommand("add-card");
        break;
      case "new-sticky":
        runCanvasCommand("add-sticky");
        break;
      case "new-text":
        runCanvasCommand("add-text");
        break;
      case "new-canvas":
        void handleNewCanvas();
        break;
      case "export-png":
        window.dispatchEvent(new CustomEvent("nautilus:export-png"));
        break;
      case "screenshot":
        void takeScreenshot();
        break;
      case "undo":
        runCanvasCommand("undo");
        break;
      case "redo":
        runCanvasCommand("redo");
        break;
      case "fit-view":
        runCanvasCommand("fit-view");
        break;
      case "toggle-sidebar":
        setSidebarOpen((open) => !open);
        break;
      case "toggle-theme":
        handleSettingsChange({
          ...settings,
          theme: settings.theme === "dark" ? "light" : "dark",
        });
        break;
      case "toggle-thinking":
        runCanvasCommand("toggle-thinking");
        break;
      case "settings":
        setSettingsOpen(true);
        break;
      case "clear":
        handleClearCanvas();
        break;
    }
  }, [handleNewCanvas, takeScreenshot, handleSettingsChange, settings, handleClearCanvas]);

  return (
    <div
      ref={shellRef}
      data-app-shell
      className="fixed inset-0 overflow-hidden"
      style={{
        backgroundImage: `url(${backgroundImg})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
      }}
    >
      {/* Full-screen canvas */}
      <main className="w-full h-full p-1 md:p-3 overflow-hidden">
        <div className="w-full h-full glass-container overflow-hidden py-[2px] px-[2px] relative rounded-lg md:rounded-xl">
          {/* No save indicator - auto-save runs silently */}
          <Suspense fallback={<CanvasFallback />}>
            <KnowledgeCanvas
              settings={settings}
              onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
              sidebarOpen={sidebarOpen}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenCommandPalette={() => setCommandPaletteOpen(true)}
              activeSessionId={activeSessionId}
              onUpdateSessionName={updateSessionName}
              onUpdateSessionIcon={updateSessionIcon}
            />
          </Suspense>

          {/* Sidebar overlaid inside the canvas area */}
          <LeftSidebar
            isOpen={sidebarOpen}
            onToggle={() => setSidebarOpen(!sidebarOpen)}
            sessions={sessions}
            activeSessionId={activeSessionId}
            onNewCanvas={handleNewCanvas}
            onSelectSession={handleSelectSession}
            onDeleteSession={handleDeleteSession}
            onRenameSession={(id, name) => updateSessionName(id, name)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenRatings={() => setRatingsOpen(true)}
            onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            generatingCanvasIds={generatingCanvasIds}
          />
        </div>
      </main>

      <SettingsPanel
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onSettingsChange={handleSettingsChange}
        onClearCanvas={handleClearCanvas}
        onScreenshot={takeScreenshot}
      />
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onAction={handlePaletteAction}
      />
      <RatingPanel isOpen={ratingsOpen} onClose={() => setRatingsOpen(false)} />
    </div>
  );
};

const Index = () => (
  <CanvasStoreProvider>
    <IndexContent />
  </CanvasStoreProvider>
);

export default Index;
