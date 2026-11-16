import { useCallback, useState, useMemo, useEffect, useRef } from "react";
import { ReactFlow, ReactFlowProvider, useReactFlow, Background, BackgroundVariant, Node, Edge, Connection, SelectionMode, type NodeChange } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ContentCard } from "./nodes/ContentCard";
import { DocumentCard } from "./nodes/DocumentCard";
import { TextNode } from "./nodes/TextNode";
import { ConceptBlock } from "./nodes/ConceptBlock";
import { ImageNode } from "./nodes/ImageNode";
import { TitleCard } from "./nodes/TitleCard";
import { AreaFrame } from "./nodes/AreaFrame";
import { NodeContextMenu } from "./NodeContextMenu";
import { BezierLabeledEdge } from "./edges/BezierLabeledEdge";
import { Toolbar } from "./Toolbar";
import { FloatingChatInput } from "./FloatingChatInput";
import { GenerationModeToggle } from "./GenerationModeToggle";
import { DrawingToolbar, DrawingTool } from "./DrawingToolbar";
import { applySmartHandles } from "@/lib/smartHandles";
import { createId } from "@/lib/utils";
import { classifyPrompt } from "@/lib/promptActions";
import { exportBoard, downloadFileName } from "@/lib/exportBoard";
import { CANVAS_COMMAND_EVENT, type CanvasCommand } from "@/lib/canvasCommands";

/** Selection is UI state, not document state: it must not create undo steps. */
function snapshotOf(nodes: Node[], edges: Edge[]) {
  return JSON.stringify({
    nodes: nodes.map((node) => {
      const copy = { ...node } as Record<string, unknown>;
      delete copy.selected;
      return copy;
    }),
    edges: edges.map((edge) => {
      const copy = { ...edge } as Record<string, unknown>;
      delete copy.selected;
      return copy;
    }),
  });
}

const TEXT_DOC_EXT = /\.(txt|md|markdown|csv|json|log|ya?ml|html?|xml|py|ts|tsx|js|jsx|css|sql)$/i;
function isTextDocument(file: File) {
  return file.type.startsWith("text/") || file.type === "application/json" || TEXT_DOC_EXT.test(file.name);
}

/** Measured size of a card, used for marquee and group bounds. */
function nodeRect(node: Node) {
  const width = Number(node.measured?.width ?? node.width ?? node.style?.width ?? 340);
  const height = Number(node.measured?.height ?? node.height ?? node.style?.height ?? 230);
  return { x: node.position.x, y: node.position.y, width, height };
}
import { DrawingCanvas, DrawingCanvasHandle } from "./DrawingCanvas";
import { PathExplainPanel } from "./PathExplainPanel";
import { CanvasControls } from "./CanvasControls";
import { useCanvasStore, GenerationMode } from "@/hooks/useCanvasStore";
import { useEdgeParallelism } from "@/hooks/useEdgeParallelism";
import { CanvasSettings } from "@/components/SettingsPanel";
import { toast } from "sonner";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";

const nodeTypes = {
  content: ContentCard,
  documentCard: DocumentCard,
  text: TextNode,
  concept: ConceptBlock,
  image: ImageNode,
  title: TitleCard,
  area: AreaFrame,
};

const edgeTypes = {
  bezierLabeled: BezierLabeledEdge
};

interface KnowledgeCanvasProps {
  settings: CanvasSettings;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
  onOpenSettings: () => void;
  onOpenCommandPalette: () => void;
  activeSessionId?: string | null;
  onUpdateSessionName?: (sessionId: string, name: string, icon?: string) => Promise<void>;
  onUpdateSessionIcon?: (sessionId: string, icon: string) => Promise<void>;
}

/** The elapsed counter tells a reader that a slow request is still alive. */
function GeneratingLoader() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
      <div className="flex space-x-2">
        <motion.div
          className="h-3 w-3 rounded-full bg-foreground/60"
          animate={{ scale: [1, 1.5, 1], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 1, ease: "easeInOut", repeat: Infinity }}
        />
        <motion.div
          className="h-3 w-3 rounded-full bg-foreground/60"
          animate={{ scale: [1, 1.5, 1], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 1, ease: "easeInOut", repeat: Infinity, delay: 0.3 }}
        />
        <motion.div
          className="h-3 w-3 rounded-full bg-foreground/60"
          animate={{ scale: [1, 1.5, 1], opacity: [0.4, 1, 0.4] }}
          transition={{ duration: 1, ease: "easeInOut", repeat: Infinity, delay: 0.6 }}
        />
      </div>
      <span className="text-sm font-medium tracking-wide text-foreground/40">
        Generating{seconds >= 8 ? ` · ${seconds}s` : ""}
      </span>
      {seconds >= 25 && (
        <span className="max-w-[18rem] text-center text-[11px] leading-snug text-muted-foreground/60">
          Detailed boards take a little longer. You can keep working while this finishes.
        </span>
      )}
    </div>
  );
}

function KnowledgeCanvasContent({
  settings,
  onToggleSidebar,
  sidebarOpen,
  onOpenSettings,
  onOpenCommandPalette,
  activeSessionId,
  onUpdateSessionName,
  onUpdateSessionIcon,
}: KnowledgeCanvasProps) {
  const isMobile = useIsMobile();
  const {
    nodes, edges, setNodes, setEdges,
    onNodesChange, onEdgesChange, onConnect,
    addNode, addSticky, updateNodeData, deleteNode,
    addAreaFrame, duplicateNode,
    updateEdgeLabel, deleteEdge, recomputeEdgeLink,
    generateWithMode, isGenerating, isLoading, clearCanvas,
    flushSave, addImageNode, addDocumentFromText, canvasMode, canvasId,
  } = useCanvasStore();

  // Undo/redo history. Selection flags are ignored when deciding whether an
  // edit is worth recording, and rapid changes (a drag) are coalesced, so one
  // click on Undo reverses one user action instead of a selection or a frame.
  const historyRef = useRef<{ nodes: Node[]; edges: Edge[] }[]>([{ nodes: [], edges: [] }]);
  const historyIndexRef = useRef(0);
  const [, setHistoryVersion] = useState(0);
  const isUndoingRef = useRef(false);
  const lastSnapshotRef = useRef<string>(snapshotOf([], []));
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canUndo = historyIndexRef.current > 0;
  const canRedo = historyIndexRef.current < historyRef.current.length - 1;

  const commitHistory = useCallback((nextNodes: Node[], nextEdges: Edge[]) => {
    const entries = historyRef.current.slice(0, historyIndexRef.current + 1);
    entries.push({
      nodes: JSON.parse(JSON.stringify(nextNodes)),
      edges: JSON.parse(JSON.stringify(nextEdges)),
    });
    while (entries.length > 50) entries.shift();
    historyRef.current = entries;
    historyIndexRef.current = entries.length - 1;
    setHistoryVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    if (isLoading) return;
    // Snapshotting the whole graph is expensive, so it only runs after the
    // board has been quiet for a moment. A drag therefore costs one snapshot,
    // not one per frame.
    if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
    historyTimerRef.current = setTimeout(() => {
      if (isUndoingRef.current) return;
      const snapshot = snapshotOf(nodes, edges);
      if (snapshot === lastSnapshotRef.current) return;
      lastSnapshotRef.current = snapshot;
      commitHistory(nodes, edges);
    }, 280);
    return () => {
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
    };
  }, [nodes, edges, isLoading, commitHistory]);

  const restoreHistory = useCallback((index: number) => {
    const entry = historyRef.current[index];
    if (!entry) return;
    if (historyTimerRef.current) clearTimeout(historyTimerRef.current);
    isUndoingRef.current = true;
    setNodes(JSON.parse(JSON.stringify(entry.nodes)));
    setEdges(JSON.parse(JSON.stringify(entry.edges)));
    lastSnapshotRef.current = snapshotOf(entry.nodes, entry.edges);
    historyIndexRef.current = index;
    setHistoryVersion((version) => version + 1);
    setTimeout(() => { isUndoingRef.current = false; }, 60);
  }, [setNodes, setEdges]);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current > 0) restoreHistory(historyIndexRef.current - 1);
  }, [restoreHistory]);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current < historyRef.current.length - 1) restoreHistory(historyIndexRef.current + 1);
  }, [restoreHistory]);

  /**
   * Delete immediately and record both sides of the change. The debounced
   * history effect would otherwise wait 280ms, so a quick Ctrl+Z after Delete
   * could skip past the state the user actually wants back.
   */
  const deleteSelection = useCallback((nodeIds: string[], edgeIds: string[]) => {
    if (nodeIds.length === 0 && edgeIds.length === 0) return;
    const removedNodes = new Set(nodeIds);
    const removedEdges = new Set(edgeIds);
    const nextNodes = nodes.filter((node) => !removedNodes.has(node.id));
    const nextEdges = edges.filter((edge) =>
      !removedEdges.has(edge.id) && !removedNodes.has(edge.source) && !removedNodes.has(edge.target),
    );

    const currentSnapshot = snapshotOf(nodes, edges);
    const lastEntry = historyRef.current[historyIndexRef.current];
    if (!lastEntry || snapshotOf(lastEntry.nodes, lastEntry.edges) !== currentSnapshot) {
      commitHistory(nodes, edges);
    }

    nodeIds.forEach((id) => deleteNode(id));
    if (edgeIds.length > 0) setEdges((current) => current.filter((edge) => !removedEdges.has(edge.id)));
    setSelectedNodeIds((current) => current.filter((id) => !removedNodes.has(id)));

    lastSnapshotRef.current = snapshotOf(nextNodes, nextEdges);
    commitHistory(nextNodes, nextEdges);
  }, [nodes, edges, commitHistory, deleteNode, setEdges]);

  const [activeTool, setActiveTool] = useState("select");
  const [drawingTool, setDrawingTool] = useState<DrawingTool>({ type: "pen", color: "#1a1a1a", size: 4 });
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // A "Download board" click from the sidebar may name a different board than
  // the one on screen. The id waits here until that canvas finishes loading.
  const pendingExportRef = useRef<string | null>(null);
  const drawingCanvasRef = useRef<DrawingCanvasHandle>(null);
  const [drawingCanUndo, setDrawingCanUndo] = useState(false);
  const [drawingCanRedo, setDrawingCanRedo] = useState(false);

  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [showPathExplain, setShowPathExplain] = useState(false);
  const [generationMode, setGenerationMode] = useState<GenerationMode>("flowchart");
  // Thinking mode: Nemotron Super VL instead of the fast model, so cards and
  // answers are reference-deep. Converge is the deep-reading mode, so it turns
  // Thinking on by default; the chip can still switch it off.
  const [thinking, setThinking] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ nodeId: string; x: number; y: number; areaLabel?: boolean } | null>(null);

  // Converge is the deep-reading mode, so it switches Thinking on by default.
  // It stays switchable: turning it off here is not undone until the reader
  // leaves Converge and comes back.
  const activeGenerationMode = canvasMode ?? generationMode;
  useEffect(() => {
    if (activeGenerationMode === "knowledge") setThinking(true);
  }, [activeGenerationMode]);

  // Card clipboard. The browser clipboard is left alone; copying a card keeps
  // its data and any links between the copied cards, and pasting drops a fresh
  // copy next to the original instead of overwriting it.
  const cardClipboardRef = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null);
  const clipboardPasteCountRef = useRef(0);
  const suppressClipboardPasteUntilRef = useRef(0);
  // Latest chat id, so a generation that finishes after the reader switches
  // chats can tell whether its board is still the visible one.
  const activeSessionRef = useRef<string | null | undefined>(activeSessionId);
  useEffect(() => { activeSessionRef.current = activeSessionId; }, [activeSessionId]);

  const isDrawing = activeTool === "draw";
  // The region tool only selects; the group tool uses the same marquee and
  // turns the finished region into a named frame, so clicking the tool never
  // drops an empty group on the board.
  const isRegionSelect = activeTool === "region" || activeTool === "group-region";

  const reactFlowInstance = useReactFlow();
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });

  const handleMove = useCallback(() => {
    // The viewport is only consumed by the drawing overlay. Updating React
    // state on every pan frame re-rendered the whole canvas, which made
    // scrolling feel heavy; outside drawing mode the overlay is hidden, so
    // there is nothing to update.
    if (!isDrawing) return;
    setViewport(reactFlowInstance.getViewport());
  }, [reactFlowInstance, isDrawing]);

  // Entering drawing mode needs the current viewport at once, since onMove
  // stops feeding updates while the board is being panned normally.
  useEffect(() => {
    if (isDrawing) setViewport(reactFlowInstance.getViewport());
  }, [isDrawing, reactFlowInstance]);

  /**
   * Glide the viewport to freshly added or generated cards. A short delay lets
   * React Flow measure the new nodes, then fitView animates instead of the card
   * simply appearing off-screen.
   */
  const focusNodes = useCallback((ids: string[], delay = 160) => {
    const nodeIds = ids.filter(Boolean);
    if (nodeIds.length === 0) return;
    window.setTimeout(() => {
      // The sidebar floats above the canvas, so a symmetric fitView can park
      // the root card underneath it. Bias the fit to the visible whiteboard.
      const padding = sidebarOpen
        ? ({ top: "14%", right: "10%", bottom: "20%", left: "37%" } as const)
        : ({ top: "14%", right: "10%", bottom: "20%", left: "10%" } as const);
      void reactFlowInstance.fitView({
        nodes: nodeIds.map((id) => ({ id })),
        padding: nodeIds.length > 1 ? padding : 0.4,
        duration: 700,
        maxZoom: nodeIds.length > 1 ? 0.95 : 1.1,
      });
    }, delay);
  }, [reactFlowInstance, sidebarOpen]);

  /** Pan a card fully into view after it grows, clearing the toolbars. */
  const revealNode = useCallback((nodeId: string) => {
    window.setTimeout(() => {
      const element = document.querySelector(`.react-flow__node[data-id="${nodeId}"]`) as HTMLElement | null;
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const margin = 24;
      const topInset = isMobile ? 76 : 64;
      const bottomInset = isMobile ? 210 : 150;
      const visible =
        bounds.left > margin &&
        bounds.right < window.innerWidth - margin &&
        bounds.top > topInset &&
        bounds.bottom < window.innerHeight - bottomInset;
      if (visible) return;
      const zoom = reactFlowInstance.getViewport().zoom;
      const center = reactFlowInstance.screenToFlowPosition({
        x: (bounds.left + bounds.right) / 2,
        y: Math.max(topInset + 40, Math.min(bounds.top + 120, window.innerHeight - bottomInset)),
      });
      void reactFlowInstance.setCenter(center.x, center.y, { zoom, duration: 450 });
    }, 90);
  }, [reactFlowInstance, isMobile]);

  /**
   * Converge reading behaviour: a card opens on click and closes the previous
   * one, so the board never becomes a wall of expanded cards. Cards marked
   * "Keep open" are left alone, and the same flag decides whether a click on
   * empty canvas collapses them.
   */
  const handleCardClick = useCallback((event: React.MouseEvent, node: Node) => {
    setContextMenu(null);
    if (canvasMode !== "knowledge") return;
    // The second click of a double-click belongs to the text editor.
    if (event.detail > 1) return;
    if (node.type !== "concept" && node.type !== "documentCard" && node.type !== "content") return;
    const data = node.data as Record<string, unknown>;
    if (data.alwaysExpanded) return;

    if (data.expanded) {
      updateNodeData(node.id, { expanded: false });
      return;
    }

    setNodes((current) => current.map((entry) => {
      const entryData = entry.data as Record<string, unknown>;
      if (entry.id === node.id) return { ...entry, data: { ...entry.data, expanded: true } };
      if (
        entryData?.canvasMode === "knowledge" &&
        entryData.expanded &&
        !entryData.keepExpanded &&
        !entryData.alwaysExpanded
      ) {
        return { ...entry, data: { ...entry.data, expanded: false } };
      }
      return entry;
    }));
    revealNode(node.id);
  }, [canvasMode, setNodes, updateNodeData, revealNode]);

  const handlePaneClick = useCallback(() => {
    setContextMenu(null);
    if (canvasMode !== "knowledge") return;
    setNodes((current) => {
      let changed = false;
      const next = current.map((entry) => {
        const data = entry.data as Record<string, unknown>;
        if (data?.canvasMode === "knowledge" && data.expanded && !data.keepExpanded && !data.alwaysExpanded) {
          changed = true;
          return { ...entry, data: { ...entry.data, expanded: false } };
        }
        return entry;
      });
      return changed ? next : current;
    });
  }, [canvasMode, setNodes]);

  // Region selection: React Flow handles the actual selection, while this
  // overlay draws the marquee and is clamped to the visible whiteboard. The
  // handler runs in the capture phase so a drag that starts on top of a card
  // still draws a region instead of grabbing the card.
  const [regionRect, setRegionRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const handleRegionPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (!isRegionSelect || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable=true], [data-region-ignore], .react-flow__panel, .react-flow__controls, .react-flow__minimap, .glass-toolbar")) {
      return;
    }
    const container = containerRef.current;
    const bounds = container?.getBoundingClientRect();
    if (!container || !bounds) return;

    // Cards are not draggable in either region mode; this keeps React Flow
    // from starting a node drag behind the marquee.
    event.preventDefault();
    event.stopPropagation();
    // Keep touch moves flowing to this handler on tablets instead of letting
    // the browser turn the gesture into a scroll and cancel the selection.
    try { container.setPointerCapture(event.pointerId); } catch { /* not captured */ }

    const startX = Math.min(Math.max(event.clientX - bounds.left, 0), bounds.width);
    const startY = Math.min(Math.max(event.clientY - bounds.top, 0), bounds.height);
    const grouping = activeTool === "group-region";
    let latest = { x: startX, y: startY, w: 0, h: 0 };
    setRegionRect(latest);

    const move = (next: PointerEvent) => {
      const x = Math.min(Math.max(next.clientX - bounds.left, 0), bounds.width);
      const y = Math.min(Math.max(next.clientY - bounds.top, 0), bounds.height);
      latest = {
        x: Math.min(startX, x),
        y: Math.min(startY, y),
        w: Math.abs(x - startX),
        h: Math.abs(y - startY),
      };
      setRegionRect(latest);
    };
    const detach = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      try { container.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    };
    const cancel = () => {
      detach();
      setRegionRect(null);
    };
    const finish = () => {
      detach();
      if (latest.w > 24 && latest.h > 24) {
        const topLeft = reactFlowInstance.screenToFlowPosition({
          x: bounds.left + latest.x,
          y: bounds.top + latest.y,
        });
        const bottomRight = reactFlowInstance.screenToFlowPosition({
          x: bounds.left + latest.x + latest.w,
          y: bounds.top + latest.y + latest.h,
        });
        const x = Math.min(topLeft.x, bottomRight.x);
        const y = Math.min(topLeft.y, bottomRight.y);
        const width = Math.abs(bottomRight.x - topLeft.x);
        const height = Math.abs(bottomRight.y - topLeft.y);
        const rect = (node: Node) => {
          const w = Number(node.measured?.width ?? node.width ?? node.style?.width ?? 340);
          const h = Number(node.measured?.height ?? node.height ?? node.style?.height ?? 230);
          return { x: node.position.x, y: node.position.y, w, h };
        };
        const overlaps = (r: { x: number; y: number; w: number; h: number }) =>
          r.x < x + width && r.x + r.w > x && r.y < y + height && r.y + r.h > y;
        const fullyInside = (r: { x: number; y: number; w: number; h: number }) =>
          r.x >= x && r.y >= y && r.x + r.w <= x + width && r.y + r.h <= y + height;

        // Any card that overlaps the marquee is part of the region, not just
        // cards whose centre happens to fall inside it. Group frames join only
        // when the whole frame is inside, so drawing inside a group does not
        // grab the group itself.
        const inside = nodes.filter((node) => {
          const r = rect(node);
          return node.type === "area" ? fullyInside(r) : overlaps(r);
        }).map((node) => node.id);
        const selected = new Set(inside);

        // Links follow their cards, and a link that crosses the marquee is
        // selected too so the whole block reads as one selection.
        const nodeById = new Map(nodes.map((node) => [node.id, node]));
        const selectedEdgeIds = edges.filter((edge) => {
          if (selected.has(edge.source) && selected.has(edge.target)) return true;
          const source = nodeById.get(edge.source);
          const target = nodeById.get(edge.target);
          if (!source || !target) return false;
          const a = rect(source);
          const b = rect(target);
          const edgeRect = {
            x: Math.min(a.x, b.x),
            y: Math.min(a.y, b.y),
            w: Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)),
            h: Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)),
          };
          return overlaps(edgeRect);
        }).map((edge) => edge.id);
        const selectedEdges = new Set(selectedEdgeIds);

        if (inside.length === 0) {
          toast.info(grouping ? "Drag around at least one card to make a group" : "No cards in that region");
          // Keep the region tool active so the user can immediately try again.
          setRegionRect(null);
          return;
        }
        if (grouping) {
          // The drag is the group: wrap exactly the cards it touched, with a
          // small inset for the title, and open the title for typing.
          const frameId = addAreaFrame(inside, {
            x: x - 34,
            y: y - 42,
            width: width + 68,
            height: height + 80,
          });
          setNodes((current) => current.map((node) => ({ ...node, selected: false })));
          setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
          setSelectedNodeIds([]);
          focusNodes([frameId], 150);
          toast.success(`Grouped ${inside.length} card${inside.length === 1 ? "" : "s"}`);
        } else {
          // Select the cards *and* the links that live inside the region, so
          // the selection behaves like one movable block. React Flow then
          // drags all selected cards together on the next gesture.
          setNodes((current) => current.map((node) => ({ ...node, selected: selected.has(node.id) })));
          setEdges((current) => current.map((edge) => ({ ...edge, selected: selectedEdges.has(edge.id) })));
          setSelectedNodeIds(inside);
          if (inside.length > 1) {
            toast.success(`Selected ${inside.length} cards - drag any of them to move together`);
          }
        }
        setActiveTool("select");
        window.setTimeout(() => setRegionRect(null), 80);
      } else {
        // A click or a tiny drag is not a region; leave the tool armed.
        setRegionRect(null);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  }, [activeTool, isRegionSelect, reactFlowInstance, nodes, edges, setNodes, setEdges, addAreaFrame, focusNodes]);

  const exportPng = useCallback(async (targetCanvasId?: string) => {
    // "Download board" from the sidebar names the board it wants. Switching
    // boards takes a moment, so wait for that canvas instead of capturing
    // whichever one happens to be on screen.
    if (targetCanvasId && canvasId && targetCanvasId !== canvasId) {
      pendingExportRef.current = targetCanvasId;
      return;
    }
    if (nodes.length === 0) {
      toast.error("Add something to the board before exporting", { id: "export-board" });
      return;
    }
    if (!containerRef.current?.querySelector(".react-flow__viewport")) {
      toast.error("The board is not ready to export yet", { id: "export-board" });
      return;
    }
    try {
      toast.loading("Rendering board…", { id: "export-board" });
      await exportBoard({
        nodes,
        flowRoot: containerRef.current,
        fileName: downloadFileName("nautilus-board"),
      });
      toast.success("Board exported as a PNG", { id: "export-board" });
    } catch (error) {
      console.warn("PNG export failed:", error);
      toast.error(
        error instanceof Error ? error.message : "Could not export the board as PNG",
        { id: "export-board" },
      );
    }
  }, [nodes, canvasId]);

  // A queued export from the sidebar runs as soon as its board is loaded.
  useEffect(() => {
    const target = pendingExportRef.current;
    if (!target || isLoading) return;
    if (target !== canvasId) return;
    pendingExportRef.current = null;
    void exportPng();
  }, [canvasId, isLoading, nodes, exportPng]);

  useEffect(() => {
    const handleExport = (event: Event) => {
      const detail = (event as CustomEvent<{ canvasId?: string }>).detail;
      void exportPng(detail?.canvasId);
    };
    window.addEventListener("nautilus:export-png", handleExport);
    return () => window.removeEventListener("nautilus:export-png", handleExport);
  }, [exportPng]);

  const handleNodesChange = useCallback((changes: NodeChange[]) => {
    onNodesChange(changes);
    changes.forEach((change) => {
      if (change.type === "select") {
        setSelectedNodeIds((prev) => {
          if (change.selected) return prev.includes(change.id) ? prev : [...prev, change.id];
          return prev.filter((id) => id !== change.id);
        });
      }
      if (change.type === "remove") {
        setSelectedNodeIds((prev) => prev.filter((id) => id !== change.id));
      }
    });
  }, [onNodesChange]);

  const copySelection = useCallback(() => {
    const selected = nodes.filter((node) => node.selected && node.type !== "area");
    if (selected.length === 0) return false;
    const ids = new Set(selected.map((node) => node.id));
    cardClipboardRef.current = {
      nodes: JSON.parse(JSON.stringify(selected)) as Node[],
      edges: JSON.parse(JSON.stringify(edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)))) as Edge[],
    };
    clipboardPasteCountRef.current = 0;
    toast.success(`Copied ${selected.length} card${selected.length === 1 ? "" : "s"}`);
    return true;
  }, [nodes, edges]);

  const pasteSelection = useCallback(() => {
    const clipboard = cardClipboardRef.current;
    if (!clipboard || clipboard.nodes.length === 0) return false;
    clipboardPasteCountRef.current += 1;
    const offset = 40 * clipboardPasteCountRef.current;
    const idMap = new Map<string, string>();
    const newNodes = clipboard.nodes.map((node) => {
      const id = createId(node.type || "node");
      idMap.set(node.id, id);
      const data = { ...(node.data as Record<string, unknown>) };
      // A copy is a new local card, not another handle on the backend card.
      delete data.backendId;
      delete data.autoEditLabel;
      return {
        ...node,
        id,
        selected: true,
        position: { x: node.position.x + offset, y: node.position.y + offset },
        data,
      };
    });
    const newEdges = clipboard.edges.map((edge) => ({
      ...edge,
      id: createId("edge"),
      source: idMap.get(edge.source) || edge.source,
      target: idMap.get(edge.target) || edge.target,
      selected: false,
    }));
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), ...newNodes]);
    setEdges((current) => [...current, ...newEdges]);
    toast.success(`Pasted ${newNodes.length} card${newNodes.length === 1 ? "" : "s"}`);
    return true;
  }, [setNodes, setEdges]);

  const selectedNodesWithTitles = useMemo(() => {
    return selectedNodeIds.
    map((id) => {
      const node = nodes.find((n) => n.id === id);
      if (!node) return null;
      const data = node.data as Record<string, unknown>;
      const title = data.title || data.label;
      return { id, title: typeof title === "string" ? title : "Untitled" };
    }).
    filter(Boolean) as {id: string;title: string;}[];
  }, [selectedNodeIds, nodes]);

  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      setCanvasSize({ width: rect.width, height: rect.height });
    };
    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(node);
    return () => resizeObserver.disconnect();
  }, []);

  useEffect(() => {
    if (isDrawing && drawingCanvasRef.current) {
      const interval = setInterval(() => {
        if (drawingCanvasRef.current) {
          setDrawingCanUndo(drawingCanvasRef.current.canUndo);
          setDrawingCanRedo(drawingCanvasRef.current.canRedo);
        }
      }, 100);
      return () => clearInterval(interval);
    }
  }, [isDrawing]);

  // Paste handler for images
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      if (Date.now() < suppressClipboardPasteUntilRef.current) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const items = e.clipboardData?.items;
      if (!items) return;

      // Check for plain text paste (outside input/textarea)
      let hasImage = false;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) { hasImage = true; break; }
      }

      if (!hasImage) {
        const text = e.clipboardData?.getData("text/plain");
        // A bare URL is handled by the image-URL paste effect below, not as text.
        if (text && text.trim() && !/^https?:\/\/\S+$/i.test(text.trim())) {
          e.preventDefault();
          const canvasCenter = reactFlowInstance.screenToFlowPosition({
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          });
          const id = createId("text");
          const newNode: Node = {
            id,
            type: "text",
            position: canvasCenter,
            data: { text: text.trim(), fontSize: 16 },
          };
          setNodes((nds) => [...nds, newNode]);
          return;
        }
      }

      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          e.preventDefault();
          const file = item.getAsFile();
          if (!file) continue;

          const reader = new FileReader();
          reader.onload = (ev) => {
            const dataUrl = ev.target?.result as string;
            if (!dataUrl) return;

            // Get image natural dimensions
            const img = new Image();
            img.onload = () => {
              const vp = reactFlowInstance.getViewport();
              const canvasCenter = reactFlowInstance.screenToFlowPosition({
                x: window.innerWidth / 2,
                y: window.innerHeight / 2,
              });
              const nodeId = addImageNode(dataUrl, img.naturalWidth, img.naturalHeight, canvasCenter);
              // Auto-pan to the new image
              setTimeout(() => {
                reactFlowInstance.setCenter(canvasCenter.x, canvasCenter.y, { zoom: vp.zoom, duration: 400 });
              }, 50);
            };
            img.src = dataUrl;
          };
          reader.readAsDataURL(file);
          break; // Only handle first image
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [reactFlowInstance, addImageNode, setNodes]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        if (isDrawing) drawingCanvasRef.current?.undo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "y" || e.key === "z" && e.shiftKey)) {
        e.preventDefault();
        if (isDrawing) drawingCanvasRef.current?.redo();
        else handleRedo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "c") {
        if (copySelection()) { e.preventDefault(); return; }
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "v") {
        if (pasteSelection()) {
          // The card paste wins over the plain-text/image paste listeners.
          suppressClipboardPasteUntilRef.current = Date.now() + 250;
          e.preventDefault();
          return;
        }
      }
      if (e.key === "Escape") {
        // Escape leaves any tool, including drawing, and returns to Select.
        if (isDrawing || (activeTool && activeTool !== "select")) {
          setActiveTool("select");
          setRegionRect(null);
          setSelectedNodeIds([]);
          setShowPathExplain(false);
          setContextMenu(null);
          e.preventDefault();
          return;
        }
        setSelectedNodeIds([]);
        setShowPathExplain(false);
        setContextMenu(null);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const shortcut = e.key.toLowerCase();
        const toolForShortcut: Record<string, string> = {
          v: "select",
          r: "region",
          g: "group-region",
          s: "sticky",
          c: "card",
          d: "draw",
        };
        const nextTool = toolForShortcut[shortcut];
        if (nextTool) {
          e.preventDefault();
          setActiveTool(nextTool);
          if (nextTool === "group-region") {
            toast.info("Drag a region around the cards you want to group");
          }
          return;
        }
      }
      // Delete/Backspace: delete selected nodes and edges
      if (e.key === "Delete" || e.key === "Backspace") {
        const selectedNodes = nodes.filter((n) => n.selected);
        const selectedEdges = edges.filter((ed) => ed.selected);
        if (selectedNodes.length > 0 || selectedEdges.length > 0) {
          e.preventDefault();
          deleteSelection(
            selectedNodes.map((node) => node.id),
            selectedEdges.map((edge) => edge.id),
          );
        }
      }
      // Ctrl+S: manual save
      if ((e.metaKey || e.ctrlKey) && e.key === "s") {
        e.preventDefault();
        flushSave();
        toast.success("Canvas saved");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDrawing, activeTool, handleUndo, handleRedo, flushSave, nodes, edges, deleteSelection, copySelection, pasteSelection]);

  const handleToolChange = useCallback((toolId: string) => {
    // The Text tool is the heading card: it opens its own editor as soon as it
    // appears, so the next keystroke types the title/body.
    if (toolId === "text") {
      const id = addNode("text");
      focusNodes([id], 120);
      setActiveTool("select");
    } else if (toolId === "area") {
      // Do not create a group just because cards happen to be selected. The
      // tool arms a marquee; the group appears only after that region is
      // dragged around the cards the user wants to wrap.
      setActiveTool("group-region");
      toast.info("Drag a region around the cards you want to group");
    } else {
      setActiveTool(toolId);
    }
  }, [addNode, focusNodes]);

  /** The first custom card gives a blank board its own symbol. */
  const markCustomStart = useCallback((icon: string) => {
    if (nodes.length === 0 && activeSessionId && onUpdateSessionIcon) {
      void onUpdateSessionIcon(activeSessionId, icon);
    }
  }, [nodes.length, activeSessionId, onUpdateSessionIcon]);

  const addCustomCard = useCallback((kind: "sticky" | "card" | "document" | "text", color?: string) => {
    markCustomStart(
      kind === "sticky" ? "sticky-note"
        : kind === "document" ? "file-text"
        : kind === "text" ? "type"
        : "layers",
    );
    let id: string;
    if (kind === "sticky") id = addSticky(color);
    else if (kind === "document") id = addNode("documentCard");
    else if (kind === "text") id = addNode("text");
    else id = addNode("concept");
    focusNodes([id], 120);
    return id;
  }, [addNode, addSticky, markCustomStart, focusNodes]);

  const handleClearDrawings = useCallback(() => {
    drawingCanvasRef.current?.clearAll();
    toast.success("Drawings cleared");
  }, []);

  const handleClearAll = useCallback(() => {
    clearCanvas();
    drawingCanvasRef.current?.clearAll();
    setSelectedNodeIds([]);
    setShowPathExplain(false);
  }, [clearCanvas]);

  // The command palette lives in the page shell, outside this tree. It relays
  // canvas-owned actions here so every command runs against the live board.
  useEffect(() => {
    const handleCommand = (event: Event) => {
      const command = (event as CustomEvent<{ command?: CanvasCommand }>).detail?.command;
      if (!command) return;
      switch (command) {
        case "add-card":
          addCustomCard("card");
          break;
        case "add-sticky":
          addCustomCard("sticky", "yellow");
          break;
        case "add-text":
          addCustomCard("text");
          break;
        case "undo":
          if (isDrawing) drawingCanvasRef.current?.undo();
          else handleUndo();
          break;
        case "redo":
          if (isDrawing) drawingCanvasRef.current?.redo();
          else handleRedo();
          break;
        case "fit-view": {
          // Bias the fit away from the floating sidebar so no card lands under it.
          const padding = sidebarOpen
            ? ({ top: "10%", right: "8%", bottom: "16%", left: "32%" } as const)
            : 0.15;
          void reactFlowInstance.fitView({ padding, duration: 500, maxZoom: 1.1 });
          break;
        }
        case "toggle-thinking": {
          const next = !thinking;
          setThinking(next);
          toast.success(next ? "Thinking mode on" : "Thinking mode off");
          break;
        }
        case "clear":
          handleClearAll();
          break;
      }
    };
    window.addEventListener(CANVAS_COMMAND_EVENT, handleCommand);
    return () => window.removeEventListener(CANVAS_COMMAND_EVENT, handleCommand);
  }, [
    addCustomCard,
    handleUndo,
    handleRedo,
    handleClearAll,
    isDrawing,
    reactFlowInstance,
    sidebarOpen,
    thinking,
  ]);

  const handlePromptSubmit = useCallback(async (prompt: string, mode: GenerationMode) => {
    // Prompts like "group these", "select all" or "add a sticky note about X"
    // are editing commands. Generating a knowledge card for them leaves the
    // board in a state the user never asked for, so recognise them first.
    const intent = classifyPrompt(prompt);
    const boardCards = nodes.filter((node) => node.type !== "area");

    if (intent.kind === "select-all") {
      if (boardCards.length === 0) {
        toast.error("There are no cards to select yet");
        return;
      }
      const ids = new Set(boardCards.map((node) => node.id));
      setNodes((current) => current.map((node) => ({ ...node, selected: ids.has(node.id) })));
      setEdges((current) => current.map((edge) => ({
        ...edge,
        selected: ids.has(edge.source) && ids.has(edge.target),
      })));
      setSelectedNodeIds(boardCards.map((node) => node.id));
      toast.success(`Selected ${boardCards.length} card${boardCards.length === 1 ? "" : "s"}`);
      return;
    }

    if (intent.kind === "group") {
      // Grouping acts on the current selection when there is one; otherwise it
      // wraps every card on the board, which is what "group the cards" means.
      const selected = boardCards.filter((node) => node.selected);
      const targets = selected.length > 0 ? selected : boardCards;
      if (targets.length === 0) {
        toast.error("There are no cards to group yet");
        return;
      }
      const rects = targets.map(nodeRect);
      const minX = Math.min(...rects.map((rect) => rect.x));
      const minY = Math.min(...rects.map((rect) => rect.y));
      const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
      const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
      const frameId = addAreaFrame(targets.map((node) => node.id), {
        x: minX - 34,
        y: minY - 42,
        width: maxX - minX + 68,
        height: maxY - minY + 80,
      });
      setNodes((current) => current.map((node) => ({ ...node, selected: false })));
      setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
      setSelectedNodeIds([]);
      focusNodes([frameId], 150);
      toast.success(`Grouped ${targets.length} card${targets.length === 1 ? "" : "s"}`);
      return;
    }

    if (intent.kind === "sticky") {
      const center = reactFlowInstance.screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      });
      const palette = ["yellow", "mint", "blue", "pink"];
      const ids = intent.notes.map((note, index) => {
        const id = addSticky(palette[index % palette.length], {
          x: center.x - 120 + (index % 2) * 265,
          y: center.y - 120 + Math.floor(index / 2) * 265,
        });
        if (note) updateNodeData(id, { content: note, title: "" });
        return id;
      });
      focusNodes(ids, 160);
      toast.success(`Added ${ids.length} sticky note${ids.length === 1 ? "" : "s"}`);
      return;
    }

    setGenerationMode(mode);
    // Capture the board this prompt belongs to. Naming and viewport motion must
    // target that board even if the request outlives the chat switch.
    const sessionAtStart = activeSessionId;
    const result = await generateWithMode(
      prompt,
      mode,
      settings.flowchartDirection,
      settings.cardSpacing ?? "default",
      thinking,
    );
    if (result && sessionAtStart && onUpdateSessionName) {
      // Name the board after its first idea and give it the same symbol as that
      // card: a Converge board takes the generated card, a flowchart its root.
      let name = prompt.length > 34 ? `${prompt.slice(0, 34)}…` : prompt;
      let icon = mode === "flowchart" ? "git-branch" : "lightbulb";
      if ("card" in result) {
        name = result.card.data.title || name;
        icon = result.card.data.icon || icon;
      } else {
        const root = result.nodes?.[0];
        name = root?.data?.title || name;
        icon = root?.data?.icon || icon;
      }
      void onUpdateSessionName(sessionAtStart, name, icon);
    }
    // Only move the viewport when the originating board is still on screen.
    if (activeSessionRef.current !== sessionAtStart) return;
    // Animate the viewport to the cards that were just created rather than
    // letting them appear outside the current view.
    const newIds = result?.nodeIds;
    if (newIds?.length) {
      focusNodes(newIds, 240);
    } else if (result) {
      setTimeout(() => {
        reactFlowInstance.fitView({
          padding: sidebarOpen
            ? { top: "14%", right: "10%", bottom: "20%", left: "37%" }
            : 0.15,
          duration: 700,
        });
      }, 160);
    }
  }, [nodes, generateWithMode, settings.flowchartDirection, settings.cardSpacing, thinking, activeSessionId, onUpdateSessionName, reactFlowInstance, focusNodes, sidebarOpen, setNodes, setEdges, addAreaFrame, addSticky, updateNodeData]);

  // Node callbacks are cached per card. A drag changes only a node's position,
  // so reusing its data object keeps the memoized card from re-rendering on
  // every frame of the gesture.
  const nodeCallbacksRef = useRef(new Map<string, {
    onUpdate: (patch: Record<string, unknown>) => void;
    onDelete: () => void;
    onLabelContextMenu?: (x: number, y: number) => void;
  }>());
  const nodeDataCacheRef = useRef(new Map<string, { source: unknown; data: Record<string, unknown> }>());
  const latestActionsRef = useRef({ updateNodeData, deleteSelection });
  useEffect(() => {
    latestActionsRef.current = { updateNodeData, deleteSelection };
  }, [updateNodeData, deleteSelection]);

  const nodeCallbacksFor = useCallback((nodeId: string, isArea: boolean) => {
    const cache = nodeCallbacksRef.current;
    let callbacks = cache.get(nodeId);
    if (!callbacks) {
      callbacks = {
        onUpdate: (patch) => latestActionsRef.current.updateNodeData(nodeId, patch),
        onDelete: () => latestActionsRef.current.deleteSelection([nodeId], []),
      };
      cache.set(nodeId, callbacks);
    }
    if (isArea && !callbacks.onLabelContextMenu) {
      callbacks.onLabelContextMenu = (x, y) => setContextMenu({ nodeId, x, y, areaLabel: true });
    }
    return callbacks;
  }, [setContextMenu]);

  const nodesWithCallbacks = useMemo(() => {
    const dataCache = nodeDataCacheRef.current;
    const nextCache = new Map<string, { source: unknown; data: Record<string, unknown> }>();
    const rendered = nodes.map((node) => {
      const cardLike = node.type === "concept" || node.type === "documentCard" || node.type === "content";
      const callbacks = nodeCallbacksFor(node.id, node.type === "area");
      let entry = dataCache.get(node.id);
      if (!entry || entry.source !== node.data) {
        entry = { source: node.data, data: { ...node.data, ...callbacks } };
      }
      nextCache.set(node.id, entry);
      return {
        ...node,
        dragHandle: node.dragHandle ?? (cardLike ? ".drag-handle" : undefined),
        data: entry.data,
      };
    });
    nodeDataCacheRef.current = nextCache;
    // Drop cached callbacks for cards that have left the board.
    for (const id of nodeCallbacksRef.current.keys()) {
      if (!nextCache.has(id)) nodeCallbacksRef.current.delete(id);
    }
    return rendered;
  }, [nodes, nodeCallbacksFor]);

  const edgesWithParallelism = useEdgeParallelism(edges);
  const edgeRenderCacheRef = useRef(new Map<string, { source: Edge; rendered: Edge }>());

  const edgesWithCallbacks = useMemo(() => {
    const routed = settings.smartHandles === false ? edgesWithParallelism : applySmartHandles(edgesWithParallelism, nodes);
    const cache = edgeRenderCacheRef.current;
    const nextCache = new Map<string, { source: Edge; rendered: Edge }>();
    const rendered = routed.map((edge) => {
      // applySmartHandles reuses the edge object when its handles did not move,
      // so the cached wrapper (and its data object) can be reused as well.
      const cached = cache.get(edge.id);
      if (cached && cached.source === edge) {
        nextCache.set(edge.id, cached);
        return cached.rendered;
      }
      const next = {
        ...edge,
        data: {
          ...edge.data,
          onDelete: deleteEdge,
          onEdit: updateEdgeLabel,
          onRecompute: recomputeEdgeLink,
        },
      };
      nextCache.set(edge.id, { source: edge, rendered: next });
      return next;
    });
    edgeRenderCacheRef.current = nextCache;
    return rendered;
  }, [edgesWithParallelism, deleteEdge, updateEdgeLabel, recomputeEdgeLink, nodes, settings.smartHandles]);

  const getBackgroundVariant = (): BackgroundVariant | undefined => {
    switch (settings.canvasBackground) {
      case "dots":return BackgroundVariant.Dots;
      case "grid":return BackgroundVariant.Lines;
      default:return undefined;
    }
  };

  const backgroundVariant = getBackgroundVariant();

  // Refuse self-links while a connection is being dragged, so dropping a line
  // back onto the same card does nothing.
  const isValidConnection = useCallback((connection: Connection | Edge) => {
    if (!connection.source || !connection.target) return false;
    return connection.source !== connection.target;
  }, []);

  // Determine panOnDrag based on active tool
  // Drawing mode: no pan (drawing canvas handles it)
  // Region select: no pan (ReactFlow selection handles it)
  // Select mode: pan normally
  const panOnDrag = activeTool === "select";

  // Drag-and-drop image handler
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  const addImageFromSrc = useCallback((src: string, pos?: { x: number; y: number }) => {
    const img = new Image();
    img.onload = () => addImageNode(src, img.naturalWidth, img.naturalHeight, pos);
    img.onerror = () => toast.error("That link doesn't point to a viewable image");
    img.src = src;
  }, [addImageNode]);

  const addFilesAt = useCallback((files: File[], dropPos: { x: number; y: number }) => {
    files.forEach((file, i) => {
      const pos = { x: dropPos.x + i * 40, y: dropPos.y + i * 40 };
      if (file.type.startsWith("image/")) {
        const reader = new FileReader();
        reader.onload = (ev) => { const d = ev.target?.result as string; if (d) addImageFromSrc(d, pos); };
        reader.readAsDataURL(file);
      } else if (isTextDocument(file)) {
        if (file.size > 500_000) { toast.error(`${file.name} is too large (max 500 KB)`); return; }
        file.text().then((text) => {
          addDocumentFromText(file.name, text, pos);
          toast.success(`Added ${file.name}`);
        });
      } else {
        toast.error(`${file.name}: only images and text documents (.txt, .md, .csv, .json) are supported`);
      }
    });
  }, [addImageFromSrc, addDocumentFromText]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const dropPos = reactFlowInstance.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const files = Array.from(e.dataTransfer.files);
    if (!files.length) {
      const url = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
      if (url && /^https?:\/\//i.test(url.trim())) addImageFromSrc(url.trim(), dropPos);
      return;
    }
    addFilesAt(files, dropPos);
  }, [reactFlowInstance, addImageFromSrc, addFilesAt]);

  // The + menu drops uploads and pasted image links in the middle of the
  // visible board, which is where the reader is looking.
  const boardCenter = useCallback(() => reactFlowInstance.screenToFlowPosition({
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
  }), [reactFlowInstance]);

  const handlePromptUpload = useCallback((files: File[]) => {
    addFilesAt(files, boardCenter());
  }, [addFilesAt, boardCenter]);

  const handleAddImageLink = useCallback((url: string) => {
    addImageFromSrc(url, boardCenter());
  }, [addImageFromSrc, boardCenter]);


  // Paste an image URL anywhere on the canvas to preview it as an image node
  useEffect(() => {
    const handleUrlPaste = (e: ClipboardEvent) => {
      if (Date.now() < suppressClipboardPasteUntilRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest("input, textarea, [contenteditable=true]")) return;
      if (Array.from(e.clipboardData?.files || []).some((f) => f.type.startsWith("image/"))) return;
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (!text || !/^https?:\/\/\S+$/i.test(text)) return;
      e.preventDefault();
      const center = reactFlowInstance.screenToFlowPosition({
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      });
      addImageFromSrc(text, center);
    };
    window.addEventListener("paste", handleUrlPaste);
    return () => window.removeEventListener("paste", handleUrlPaste);
  }, [reactFlowInstance, addImageFromSrc]);

  if (isLoading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-6">
          <div className="relative w-20 h-20 flex items-center justify-center">
            <div className="absolute inset-0 loader-ring" />
            <div className="absolute inset-2 loader-ring-reverse" />
            <div className="w-2 h-2 rounded-full bg-foreground/30 loader-dot" />
          </div>
          <span className="text-sm text-foreground/40 font-medium tracking-wide">Loading canvas</span>
        </div>
      </div>);
  }

  return (
    <div ref={canvasRef} className="w-full h-full flex relative overflow-hidden" onDragOver={handleDragOver} onDrop={handleDrop}>
      <div
        ref={containerRef}
        className="flex-1 h-full relative"
        style={isRegionSelect ? { touchAction: "none" } : undefined}
        onPointerDownCapture={handleRegionPointerDown}
      >
        <ReactFlow
          nodes={nodesWithCallbacks}
          edges={edgesWithCallbacks}
          onNodesChange={handleNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          isValidConnection={isValidConnection}
          onMove={handleMove}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          minZoom={0.1}
          maxZoom={2}
          defaultViewport={{ x: 0, y: 0, zoom: 0.8 }}
          proOptions={{ hideAttribution: true }}
          className="bg-transparent"
          panOnDrag={panOnDrag}
          snapToGrid={!!settings.snapToGrid}
          snapGrid={[24, 24]}
          selectionOnDrag={false}
          selectionMode={SelectionMode.Partial}
          onNodeContextMenu={(event, node) => {
            event.preventDefault();
            setContextMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
          }}
          onNodeClick={handleCardClick}
          onPaneClick={handlePaneClick}
          panOnScroll={false}
          zoomOnScroll={!isDrawing}
          zoomOnPinch={!isDrawing}
          zoomOnDoubleClick={!isDrawing}
          nodesDraggable={!isDrawing && !isRegionSelect}
          nodesConnectable={!isDrawing && !isRegionSelect}
          connectionRadius={78}
          elementsSelectable={!isDrawing}
          selectNodesOnDrag
          elevateNodesOnSelect
          multiSelectionKeyCode="Shift"
          selectionKeyCode="Shift"
          defaultEdgeOptions={{
            type: "bezierLabeled",
            style: { stroke: "hsl(var(--edge) / 0.9)", strokeWidth: 1.75 },
            animated: false
          }}
          connectionLineStyle={{ stroke: "hsl(var(--foreground) / 0.5)", strokeWidth: 2 }}
        >

          {backgroundVariant && (
            <Background
              variant={backgroundVariant}
              gap={backgroundVariant === BackgroundVariant.Dots ? 24 : 36}
              size={backgroundVariant === BackgroundVariant.Dots ? 2 : 1}
              color={
                backgroundVariant === BackgroundVariant.Dots
                  ? "hsl(var(--foreground) / 0.22)"
                  : "hsl(var(--foreground) / 0.08)"
              }
              className="pointer-events-none"
            />
          )}
        </ReactFlow>

        {regionRect && (
          <div
            aria-hidden
            className="pointer-events-none absolute z-20 rounded-[15px] border border-dashed border-foreground/30 bg-accent/[0.06]"
            style={{
              left: regionRect.x,
              top: regionRect.y,
              width: regionRect.w,
              height: regionRect.h,
            }}
          />
        )}

        {/* Generating overlay */}
        <AnimatePresence>
          {isGenerating && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 z-40 flex items-center justify-center bg-background/50 backdrop-blur-sm pointer-events-none"
            >
              <GeneratingLoader />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Drawing Canvas Overlay */}
        <DrawingCanvas
          key={activeSessionId || "scratch"}
          ref={drawingCanvasRef}
          isActive={isDrawing}
          tool={drawingTool}
          width={canvasSize.width}
          height={canvasSize.height}
          viewport={viewport}
          storageId={activeSessionId || "scratch"} />
        

        {/* On desktop the vertical icon rail follows the sidebar; on mobile the
            inline tool row is injected into the top bar via CanvasControls. */}
        {!isMobile && (
          <div
            className="absolute top-1/2 z-30 -translate-y-1/2"
            style={{
              left: sidebarOpen ? 276 : 16,
              transition: "left 250ms cubic-bezier(0.4, 0, 0.2, 1)",
            }}
          >
            <Toolbar
              activeTool={activeTool}
              onToolChange={handleToolChange}
              onAddContent={() => addCustomCard("card")}
              onAddDocument={() => addCustomCard("document")}
              onAddSticky={(color) => addCustomCard("sticky", color)}
              onAddArea={() => handleToolChange("area")}
              onClear={handleClearAll} />
          </div>
        )}

        {/* Undo/redo stays separate from the tools, like the reference layout.
            In drawing mode it operates on the drawing history instead. */}
        <CanvasControls
          canUndo={isDrawing ? drawingCanUndo : canUndo}
          canRedo={isDrawing ? drawingCanRedo : canRedo}
          onUndo={() => { if (isDrawing) drawingCanvasRef.current?.undo(); else handleUndo(); }}
          onRedo={() => { if (isDrawing) drawingCanvasRef.current?.redo(); else handleRedo(); }}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={onToggleSidebar}>
          {isMobile && (
            <Toolbar
              inline
              activeTool={activeTool}
              onToolChange={handleToolChange}
              onAddContent={() => addCustomCard("card")}
              onAddDocument={() => addCustomCard("document")}
              onAddSticky={(color) => addCustomCard("sticky", color)}
              onAddArea={() => handleToolChange("area")}
              onClear={handleClearAll} />
          )}
        </CanvasControls>
        

        {/* Explain Path Button */}
        <AnimatePresence>
          {selectedNodesWithTitles.length >= 2 && !showPathExplain &&
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            className="absolute top-14 md:top-4 left-1/2 -translate-x-1/2 z-50">
            
              

            
            </motion.div>
          }
        </AnimatePresence>

        {/* Path Explain Panel */}
        <PathExplainPanel
          isOpen={showPathExplain}
          onClose={() => setShowPathExplain(false)}
          selectedNodes={selectedNodesWithTitles} />
        

        {/* Bottom center toolbars. On desktop the whole prompt shifts into the
            space beside the sidebar so it never sits under the vertical tool rail. */}
        <motion.div
          initial={{ left: "50%" }}
          animate={{ left: isMobile ? "50%" : sidebarOpen ? "calc(50% + 130px)" : "50%" }}
          transition={{ duration: 0.25, ease: [0.4, 0, 0.2, 1] }}
          data-region-ignore
          className={cn(
            "absolute -translate-x-1/2 z-[60]",
            isMobile ? "bottom-3 w-[calc(100%-1rem)] px-1" : "bottom-6"
          )}
        >
          <AnimatePresence mode="wait">
            {isDrawing ?
            <motion.div
              key="drawing-toolbar"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="">
              
                <DrawingToolbar
                isActive={isDrawing}
                currentTool={drawingTool}
                onToolChange={setDrawingTool}
                onClose={() => setActiveTool("select")}
                onClearDrawings={handleClearDrawings}
                onUndo={() => drawingCanvasRef.current?.undo()}
                onRedo={() => drawingCanvasRef.current?.redo()}
                canUndo={drawingCanUndo}
                canRedo={drawingCanRedo} />
              
              </motion.div> :

            <motion.div
              key="chat-input"
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className={isMobile ? "" : "flex items-end justify-center gap-3"}
            >
              {/* Icon-only mode control. It sits left of the prompt on wide
                  screens and moves above the input when space gets tight. */}
              {!isMobile && (
                <div className="hidden min-[1280px]:flex">
                  <GenerationModeToggle
                    compact
                    mode={canvasMode ?? generationMode}
                    onModeChange={setGenerationMode}
                    lockedMode={canvasMode}
                  />
                </div>
              )}
              <div className={isMobile ? "w-full" : "w-[480px] max-w-[calc(100vw-2rem)]"}>
                <div className={cn("mb-2 flex justify-center", isMobile ? "" : "min-[1280px]:hidden")}>
                  <GenerationModeToggle
                    size="sm"
                    compact
                    mode={canvasMode ?? generationMode}
                    onModeChange={setGenerationMode}
                    lockedMode={canvasMode}
                  />
                </div>
                <FloatingChatInput
                  placeholder={isMobile ? "Ask anything..." : "Ask anything to create concepts..."}
                  onSubmit={handlePromptSubmit}
                  mode={generationMode}
                  lockedMode={canvasMode}
                  thinking={thinking}
                  onThinkingChange={setThinking}
                  onUploadFiles={handlePromptUpload}
                  onAddImageLink={handleAddImageLink}
                  isLoading={isGenerating} />
              </div>
            </motion.div>
            }
          </AnimatePresence>
        </motion.div>
      </div>

      {/* Right-click card menu */}
      {contextMenu && (() => {
        const node = nodes.find((n) => n.id === contextMenu.nodeId);
        if (!node) return null;
        return (
          <NodeContextMenu
            node={node}
            x={contextMenu.x}
            y={contextMenu.y}
            onClose={() => setContextMenu(null)}
            areaLabel={contextMenu.areaLabel}
            defaultTextScale={settings.cardTextScale}
            onUpdate={(patch) => updateNodeData(node.id, patch)}
            onDelete={() => deleteSelection([node.id], [])}
            onDuplicate={() => duplicateNode(node.id)}
          />
        );
      })()}

    </div>
  );
}

/** The provider lives with the canvas so the app shell never imports React Flow. */
export function KnowledgeCanvas(props: KnowledgeCanvasProps) {
  return (
    <ReactFlowProvider>
      <KnowledgeCanvasContent {...props} />
    </ReactFlowProvider>
  );
}
