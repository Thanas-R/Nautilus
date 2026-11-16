import { useState, useCallback, useEffect, useRef, createContext, useContext, type ReactNode, createElement } from "react";
import { 
  Node, 
  Edge, 
  addEdge, 
  applyNodeChanges, 
  applyEdgeChanges, 
  Connection, 
  MarkerType, 
  type NodeChange, 
  type EdgeChange 
} from "@xyflow/react";
import { toast } from "sonner";
import { autoLayoutNodes, AutoLayoutDirection } from "@/lib/autoLayout";
import { layoutTree, nodeSize } from "@/lib/treeLayout";
import {
  generateCard,
  generateFlowchart,
  deleteCard,
  clearCanvasData,
  inferLink,
  getBoard,
  saveBoard,
  submitRating,
  type Card,
  type RatingResponse,
} from "@/lib/api";
import { BoundaryRatingToast } from "@/components/canvas/BoundaryRatingToast";
import { createId } from "@/lib/utils";
import { storageKey } from "@/lib/storage";
import { iconForTitle } from "@/lib/cardIcons";
import { firstTopicColor, topicColorFor } from "@/lib/topicColors";
import { DEFAULT_STICKY_TEXT_SCALE } from "@/lib/cardTextScale";
import { LONG_CARD_CHARS } from "@/lib/cardText";
import type { CardSpacing } from "@/components/SettingsPanel";

export type GenerationMode = "flowchart" | "knowledge";
export type FlowchartDirectionSetting = "TB" | "LR";

const nodeColors = ["red", "orange", "yellow", "green", "mint", "blue", "purple", "pink", "coral"] as const;

/**
 * Multiplier applied to every generated layout gap. Far and Ultra are wide on
 * purpose: a board of long cards is read at a glance, so the space between
 * branches matters more than packing density.
 */
const SPACING_SPREAD: Record<CardSpacing, number> = {
  close: 1,
  default: 1.35,
  far: 1.9,
  ultra: 2.6,
};

/** Card payload stored on a React Flow node. */
type NodeData = Record<string, unknown>;

function nodeDataOf(node: Node | undefined): NodeData {
  return (node?.data ?? {}) as NodeData;
}

function nodeTitleOf(node: Node | undefined): string {
  const data = nodeDataOf(node);
  const value = data.title ?? data.label;
  return typeof value === "string" ? value : "Untitled";
}

/** Node data key that records which generation mode produced a card. */
const CANVAS_MODE_KEY = "canvasMode";
/** Above this much markdown, a Converge card reads better as a document. */
const DOCUMENT_CARD_THRESHOLD = 620;

/** The mode a board is locked to, or null while it is still empty. */
export function getCanvasMode(nodes: Node[]): GenerationMode | null {
  for (const node of nodes) {
    const mode = (node.data as Record<string, unknown> | undefined)?.[CANVAS_MODE_KEY];
    if (mode === "flowchart" || mode === "knowledge") return mode;
  }
  return null;
}

/** Edge colour: dark ink on paper, soft silver on the dark theme. */
function edgeColor(opacity = 0.9): string {
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return dark ? `hsl(220 8% 66% / ${opacity})` : `hsl(220 10% 18% / ${opacity})`;
}

function branchColor(index: number): string {
  // Generated boards lean on the lighter, friendlier half of the palette.
  // Blue and green lead because they read as calm and academic rather than
  // decorative; the remaining hues keep sibling branches meaningfully distinct.
  const palette = ["blue", "green", "mint", "purple", "pink", "orange", "yellow", "coral", "red"];
  return palette[index % palette.length];
}

/**
 * Surfaces are no longer selectable: every card uses the glass skin, and only
 * sticky notes keep their paper treatment.
 */
const DEFAULT_CARD_SURFACE = "glass";

/** Groups open green, then rotate through the topic palette. */
const GROUP_COLORS = ["green", "blue", "purple", "orange", "pink", "mint", "coral", "yellow"] as const;

/** Flattens a generated card into the markdown a card shows when expanded. */
function composeCardMarkdown(card: Card): string {
  const sections: string[] = [];
  if (card.details) sections.push(card.details);
  if (card.mechanism?.length) sections.push(`### How it works\n${card.mechanism.map((step) => `- ${step}`).join("\n")}`);
  if (card.analogy) sections.push(`> **In plain terms** - ${card.analogy}`);
  if (card.corePrinciples?.length) sections.push(`### Core principles\n${card.corePrinciples.map((principle) => `- ${principle}`).join("\n")}`);
  if (card.formalStructure?.length) sections.push(`### Formal shape\n${card.formalStructure.map((item) => `- ${item}`).join("\n")}`);
  if (card.applications?.length) sections.push(`### Where it shows up\n${card.applications.map((application) => `- ${application}`).join("\n")}`);
  if (card.examples?.length) sections.push(`### Examples\n${card.examples.map((example) => `- ${example}`).join("\n")}`);
  if (card.constraints?.length) sections.push(`### Limits\n${card.constraints.map((item) => `- ${item}`).join("\n")}`);
  if (card.misconceptions?.length) sections.push(`### Common mix-ups\n${card.misconceptions.map((item) => `- ${item}`).join("\n")}`);
  return sections.join("\n\n").trim();
}

/** The short markdown shown before a card is expanded. */
function composeCardSummary(card: Card): string {
  const sections: string[] = [];
  if (card.previewSummary) sections.push(card.previewSummary);
  if (card.previewBullets?.length) sections.push(card.previewBullets.map((point) => `- ${point}`).join("\n"));
  return sections.join("\n\n").trim();
}

/** Converge used to draw a dedicated "building" card; those boards are moved
    onto the normal glass concept card instead of losing their content. */
function migrateLegacyNodes(nodes: Node[]): Node[] {
  return nodes.map((node) => {
    // Sticky notes used to inherit the XL card default (1.3), which overflows a
    // small note. Move only that exact automatic value down to M; a size the
    // reader chose on purpose (S, L, 2XL…) is left alone.
    if (node.type === "concept") {
      const conceptData = (node.data ?? {}) as Record<string, unknown>;
      if (conceptData.cardStyle === "sticky" && conceptData.textScale === 1.3) {
        return { ...node, data: { ...conceptData, textScale: 1 } };
      }
      return node;
    }
    if (node.type !== "building") return node;
    const data = (node.data ?? {}) as Record<string, unknown>;
    const bullets: string[] = Array.isArray(data.summary) ? data.summary : [];
    const content = [data.detailed, bullets.length ? bullets.map((bullet) => `- ${bullet}`).join("\n") : ""]
      .filter(Boolean)
      .join("\n\n");
    return {
      ...node,
      type: "concept",
      data: { ...data, content, summary: bullets.join(" · "), [CANVAS_MODE_KEY]: "knowledge" },
    };
  });
}


/** Only direct http(s) links are ever rendered as an image. */
export function sanitizeImageUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = value.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) return undefined;
  return url.length > 2048 ? undefined : url;
}

function loadCanvasNodesFromStorage(canvasId: string): Node[] {
  try {
    const raw = localStorage.getItem(storageKey(`canvas-nodes-${canvasId}`));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? migrateLegacyNodes(parsed) : [];
  } catch { return []; }
}

function loadCanvasEdgesFromStorage(canvasId: string): Edge[] {
  try {
    const raw = localStorage.getItem(storageKey(`canvas-edges-${canvasId}`));
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function canvasStampKey(canvasId: string): string {
  return storageKey(`canvas-saved-${canvasId}`);
}

/** Write the local copy. ``stamp`` lets a remote board copy its own timestamp
 *  down, so the next load doesn't think the browser is newer. */
function writeCanvasLocal(canvasId: string, nodes: Node[], edges: Edge[], stamp = new Date().toISOString()) {
  try {
    localStorage.setItem(storageKey(`canvas-nodes-${canvasId}`), JSON.stringify(nodes));
    localStorage.setItem(storageKey(`canvas-edges-${canvasId}`), JSON.stringify(edges));
    localStorage.setItem(canvasStampKey(canvasId), stamp);
  } catch {
    // Quota or private mode: the backend still has the durable copy.
  }
}

/** Mirror a canvas into the database. Best-effort: localStorage still renders. */
function pushBoard(canvasId: string, nodes: Node[], edges: Edge[]) {
  saveBoard(canvasId, { data: { nodes, edges } }).catch((error) => {
    console.warn("Board sync failed (local copy kept):", error);
  });
}

function localStamp(canvasId: string): number {
  try {
    const raw = localStorage.getItem(canvasStampKey(canvasId));
    return raw ? Date.parse(raw) || 0 : 0;
  } catch {
    return 0;
  }
}

function useCanvasStoreInternal() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  // Generation is tracked per canvas so starting a prompt on one board and
  // switching to another keeps the first request running in the background.
  const [generatingCanvasIds, setGeneratingCanvasIds] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [canvasId, setCanvasId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const saveStatusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInitialLoadRef = useRef(false);
  // Keep refs for immediate save access
  const nodesRef = useRef<Node[]>(nodes);
  const edgesRef = useRef<Edge[]>(edges);
  const canvasIdRef = useRef<string | null>(canvasId);

  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);
  useEffect(() => { canvasIdRef.current = canvasId; }, [canvasId]);

  /* Remote mirrors are coalesced: a drag produces many local saves but one PUT
     a moment after the user stops, which keeps the free hosting tier calm. */
  const pendingBoardRef = useRef<Map<string, { nodes: Node[]; edges: Edge[] }>>(new Map());
  const boardTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const scheduleBoardSync = useCallback((targetCanvasId: string, nextNodes: Node[], nextEdges: Edge[]) => {
    pendingBoardRef.current.set(targetCanvasId, { nodes: nextNodes, edges: nextEdges });
    if (boardTimersRef.current.has(targetCanvasId)) return;
    boardTimersRef.current.set(
      targetCanvasId,
      setTimeout(() => {
        boardTimersRef.current.delete(targetCanvasId);
        const pending = pendingBoardRef.current.get(targetCanvasId);
        pendingBoardRef.current.delete(targetCanvasId);
        if (pending) pushBoard(targetCanvasId, pending.nodes, pending.edges);
      }, 1500),
    );
  }, []);

  /** Send a board now, cancelling any queued copy of the same board. */
  const flushBoardSync = useCallback((targetCanvasId: string, nextNodes: Node[], nextEdges: Edge[]) => {
    const timer = boardTimersRef.current.get(targetCanvasId);
    if (timer) {
      clearTimeout(timer);
      boardTimersRef.current.delete(targetCanvasId);
    }
    pendingBoardRef.current.delete(targetCanvasId);
    pushBoard(targetCanvasId, nextNodes, nextEdges);
  }, []);

  useEffect(() => () => {
    for (const timer of boardTimersRef.current.values()) clearTimeout(timer);
    boardTimersRef.current.clear();
  }, []);

  const generationKey = canvasId ?? "scratch";
  const isGenerating = generatingCanvasIds.includes(generationKey);

  const markGenerating = useCallback((key: string, active: boolean) => {
    setGeneratingCanvasIds((current) => {
      if (active) return current.includes(key) ? current : [...current, key];
      return current.filter((id) => id !== key);
    });
  }, []);

  /** One path for every rating, so the refit feedback is the same whether the
   *  rating came from the panel, the boundary toast, or an edge control. */
  const rateLink = useCallback(async (lid: string, rating: number): Promise<RatingResponse | null> => {
    try {
      const res = await submitRating(lid, rating);
      if (res.refit_triggered) {
        toast.success("Your weights just updated from your ratings", {
          description: "New links on this board now use the personalized similarity.",
        });
      }
      return res;
    } catch (error) {
      console.error("Failed to submit rating:", error);
      toast.error(
        error instanceof Error ? error.message : "Could not save that rating. Is the backend running?",
      );
      return null;
    }
  }, []);

  /**
   * Writes a finished generation back to the canvas it was started from. If the
   * user has moved to another board in the meantime the result is persisted to
   * that board's storage instead of being dropped into the wrong canvas.
   */
  const commitGenerated = useCallback((targetCanvasId: string | null, nextNodes: Node[], nextEdges: Edge[]) => {
    if (canvasIdRef.current === targetCanvasId) {
      setNodes(nextNodes);
      setEdges(nextEdges);
      return true;
    }
    if (targetCanvasId) {
      writeCanvasLocal(targetCanvasId, nextNodes, nextEdges);
      scheduleBoardSync(targetCanvasId, nextNodes, nextEdges);
      // The board may be re-opened without a reload; make sure its cached
      // nodes are not overwritten by the debounced save of the active board.
      return false;
    }
    return false;
  }, [scheduleBoardSync]);

  // Flush save immediately (used before switching canvases)
  const flushSave = useCallback(() => {
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    const cid = canvasIdRef.current;
    if (cid) {
      writeCanvasLocal(cid, nodesRef.current, edgesRef.current);
      flushBoardSync(cid, nodesRef.current, edgesRef.current);
    }
  }, [flushBoardSync]);

  // Auto-save to localStorage when nodes or edges change (debounced)
  useEffect(() => {
    if (isInitialLoadRef.current || !canvasId) return;

    setSaveStatus("saving");
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

    saveTimeoutRef.current = setTimeout(() => {
      // One read-modify-write for the whole board instead of two helpers that
      // each re-read the other half from localStorage.
      writeCanvasLocal(canvasId, nodes, edges);
      scheduleBoardSync(canvasId, nodes, edges);
      setSaveStatus("saved");
      if (saveStatusTimeoutRef.current) clearTimeout(saveStatusTimeoutRef.current);
      saveStatusTimeoutRef.current = setTimeout(() => setSaveStatus("idle"), 2000);
    }, 800);

    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
  }, [nodes, edges, canvasId, scheduleBoardSync]);

  // Save on page unload
  useEffect(() => {
    const handleBeforeUnload = () => {
      const cid = canvasIdRef.current;
      if (cid) {
        writeCanvasLocal(cid, nodesRef.current, edgesRef.current);
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Load a canvas: paint the local copy instantly, then reconcile with the
  // durable database copy without ever blocking the first render.
  const loadCanvasById = useCallback(async (targetCanvasId: string) => {
    // Flush current canvas data before switching
    flushSave();

    isInitialLoadRef.current = true;
    setIsLoading(true);
    setCanvasId(targetCanvasId);

    const loadedNodes = loadCanvasNodesFromStorage(targetCanvasId);
    const loadedEdges = loadCanvasEdgesFromStorage(targetCanvasId);

    setNodes(loadedNodes);
    setEdges(loadedEdges);

    setIsLoading(false);
    setTimeout(() => { isInitialLoadRef.current = false; }, 300);

    try {
      const board = await getBoard(targetCanvasId);
      if (canvasIdRef.current !== targetCanvasId) return;
      // The user edited while the request was in flight: never clobber it.
      if (nodesRef.current !== loadedNodes) return;

      const remoteNodes = migrateLegacyNodes(
        Array.isArray(board.data?.nodes) ? (board.data.nodes as Node[]) : [],
      );
      const remoteEdges = Array.isArray(board.data?.edges) ? (board.data.edges as Edge[]) : [];
      const remoteAt = Date.parse(board.updated_at) || 0;

      if (remoteNodes.length === 0) {
        // First run after upgrading: upload the browser's board once.
        if (loadedNodes.length > 0) scheduleBoardSync(targetCanvasId, loadedNodes, loadedEdges);
        return;
      }
      if (loadedNodes.length > 0 && localStamp(targetCanvasId) > remoteAt + 1000) {
        // Newer local work (for example generated while offline): push it up.
        scheduleBoardSync(targetCanvasId, loadedNodes, loadedEdges);
        return;
      }

      isInitialLoadRef.current = true;
      setNodes(remoteNodes);
      setEdges(remoteEdges);
      writeCanvasLocal(targetCanvasId, remoteNodes, remoteEdges, board.updated_at);
      setTimeout(() => { isInitialLoadRef.current = false; }, 300);
    } catch {
      // 404 or offline: keep the local board; the next save creates it.
      if (loadedNodes.length > 0) scheduleBoardSync(targetCanvasId, loadedNodes, loadedEdges);
    }
  }, [flushSave, scheduleBoardSync]);

  // Must go through applyNodeChanges/applyEdgeChanges so React Flow v12
  // calculates node bounds and handle anchor positions.
  const onNodesChange = useCallback((changes: NodeChange[]) => {
    setNodes((nds) => {
      const next = applyNodeChanges(changes, nds);
      // A manual resize is the reader saying "I want this frame exactly like
      // this", so the generated frame stops refitting itself.
      const resized = new Set(
        changes
          .map((change) => (change.type === "dimensions" && change.resizing ? change.id : null))
          .filter((id): id is string => id !== null),
      );
      if (resized.size === 0) return next;
      return next.map((node) => {
        if (node.type !== "area" || !resized.has(node.id)) return node;
        const data = node.data as Record<string, unknown>;
        if (!data?.autoFit) return node;
        return { ...node, data: { ...data, autoFit: false } };
      });
    });
  }, []);

const onEdgesChange = useCallback((changes: EdgeChange[]) => {
  setEdges((eds) => applyEdgeChanges(changes, eds));
}, []);


  const onConnect = useCallback((connection: Connection) => {
    // A card can never link to itself: the loop is meaningless and renders as a
    // degenerate arc on top of the card.
    if (!connection.source || !connection.target) return;
    if (connection.source === connection.target) return;
    const edge: Edge = {
      id: createId(`e-${connection.source}-${connection.target}`),
      source: connection.source || "",
      target: connection.target || "",
      sourceHandle: connection.sourceHandle || undefined,
      targetHandle: connection.targetHandle || undefined,
      type: "bezierLabeled",
      animated: false,
      markerEnd: { 
        type: MarkerType.ArrowClosed, 
        width: 14, 
        height: 14, 
        color: edgeColor(0.9),
      },
      style: { 
        stroke: edgeColor(0.9), 
        strokeWidth: 1.75,
      },
      data: {},
    };
    setEdges((eds) => addEdge(edge, eds));
  }, []);

  const addNode = useCallback((type: "content" | "documentCard" | "text" | "concept", position?: { x: number; y: number }) => {
    const id = createId(type);
    const existingNodeCount = nodes.length;
    const pos = position || { x: 150 + (existingNodeCount % 3) * 420, y: 100 + Math.floor(existingNodeCount / 3) * 330 };
    const color = nodeColors[Math.abs(id.split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % nodeColors.length];

    const nodeData: Record<typeof type, NodeData> = {
      content: {
        title: "New Card",
        content: "Double-click to edit",
        highlights: [],
        color,
        width: 340,
        cardStyle: DEFAULT_CARD_SURFACE,
      },
      documentCard: {
        title: "New document",
        subtitle: "",
        content: "Write here… supports **Markdown**, tables and math.",
        bulletPoints: [],
        color: "green",
        width: 460,
        cardStyle: DEFAULT_CARD_SURFACE,
      },
      text: {
        text: "Heading",
        level: "h1",
        align: "left",
        variant: "plain",
        autoEdit: true,
      },
      concept: {
        title: "New card",
        content: "Double-click to edit this card",
        color,
        width: 370,
        summary: "",
        cardStyle: DEFAULT_CARD_SURFACE,
      },
    };

    const newNode: Node = {
      id,
      type,
      position: pos,
      data: nodeData[type],
      dragHandle: type === "text" ? undefined : ".drag-handle",
    };
    setNodes((nds) => [...nds, newNode]);
    return id;
  }, [nodes.length]);

  /** Sticky notes are the one designed card: a colour, no symbol, no chrome. */
  const addSticky = useCallback((color = "yellow", position?: { x: number; y: number }) => {
    const id = createId("sticky");
    const count = nodes.length;
    const pos = position || { x: 170 + (count % 4) * 240, y: 120 + Math.floor(count / 4) * 220 };
    setNodes((nds) => [...nds, {
      id,
      type: "concept",
      position: pos,
      dragHandle: ".drag-handle",
      data: {
        title: "",
        content: "",
        summary: "",
        color,
        cardStyle: "sticky",
        width: 250,
        bodyFont: "mono",
        // The new note opens in its editor, so a click on the Sticky tool is
        // immediately followed by typing instead of a second gesture.
        autoEdit: true,
        // Sticky notes are read from a distance; they open large but can be
        // resized per note from the right-click menu.
        textScale: DEFAULT_STICKY_TEXT_SCALE,
      },
    }]);
    return id;
  }, [nodes.length]);

  const addTitleCard = useCallback((position?: { x: number; y: number }) => {
    const id = createId("title");
    const pos = position || { x: 140 + (nodes.length % 3) * 100, y: 80 + (nodes.length % 4) * 60 };
    setNodes((nds) => [...nds, {
      id,
      type: "title",
      position: pos,
      data: { title: "Untitled board", subtitle: "", align: "left" },
    }]);
    return id;
  }, [nodes.length]);

  /**
   * A dashed, tinted frame around the current selection, an explicit drag
   * rectangle, or a default box. The title lives inside the frame and is
   * opened for editing as soon as the group appears.
   */
  const addAreaFrame = useCallback((selectedIds: string[] = [], bounds?: { x: number; y: number; width: number; height: number }) => {
    const chosen = nodes.filter((n) => selectedIds.includes(n.id));
    const id = createId("area");
    // Groups are named in creation order: Group 1, Group 2, …
    const nextGroupNumber = nodes.filter((node) => node.type === "area").length + 1;
    const groupLabel = `Group ${nextGroupNumber}`;
    // Group 1 is green, then the palette rotates so neighbouring groups differ.
    const groupColor = GROUP_COLORS[(nextGroupNumber - 1) % GROUP_COLORS.length];
    let x = 160;
    let y = 160;
    let width = 560;
    let height = 380;
    if (bounds) {
      x = bounds.x;
      y = bounds.y;
      width = Math.max(220, bounds.width);
      height = Math.max(140, bounds.height);
    } else if (chosen.length > 0) {
      const boxes = chosen.map((node) => {
        return {
          x: node.position.x,
          y: node.position.y,
          w: Number(node.measured?.width ?? node.width ?? node.style?.width ?? 340),
          h: Number(node.measured?.height ?? node.height ?? node.style?.height ?? 230),
        };
      });
      const minX = Math.min(...boxes.map((b) => b.x));
      const minY = Math.min(...boxes.map((b) => b.y));
      const maxX = Math.max(...boxes.map((b) => b.x + b.w));
      const maxY = Math.max(...boxes.map((b) => b.y + b.h));
      // The title sits inside the top edge, so only a small inset is needed.
      x = minX - 36;
      y = minY - 42;
      width = maxX - minX + 72;
      height = maxY - minY + 78;
    }
    setNodes((nds) => [...nds, {
      id,
      type: "area",
      position: { x, y },
      // React Flow measures nodes from width/height (or measured), not from
      // style alone. Without these an area frame starts with visibility:hidden
      // and its ResizeObserver never gets the chance to reveal it.
      width,
      height,
      style: { width, height },
      zIndex: -1,
      data: { label: groupLabel, color: groupColor, autoEditLabel: true },
    }]);
    return id;
  }, [nodes]);

  const duplicateNode = useCallback((nodeId: string) => {
    const source = nodesRef.current.find((node) => node.id === nodeId);
    if (!source) return null;
    const id = createId(source.type || "node");
    setNodes((nds) => [...nds, {
      ...source,
      id,
      selected: false,
      position: { x: source.position.x + 48, y: source.position.y + 48 },
      data: { ...(source.data as Record<string, unknown>) },
    }]);
    return id;
  }, []);

  const bringToFront = useCallback((nodeId: string) => {
    setNodes((nds) => {
      const highest = nds.reduce((max, node) => Math.max(max, node.zIndex ?? 0), 0);
      return nds.map((node) => (node.id === nodeId ? { ...node, zIndex: highest + 1 } : node));
    });
  }, []);

  const addImageNode = useCallback((src: string, naturalWidth: number, naturalHeight: number, position?: { x: number; y: number }) => {
    const id = createId("image");
    const pos = position || { x: 150 + (nodes.length % 3) * 300, y: 100 + Math.floor(nodes.length / 3) * 250 };
    const newNode: Node = {
      id,
      type: "image",
      position: pos,
      data: { src, alt: "Pasted image", naturalWidth, naturalHeight },
    };
    setNodes((nds) => [...nds, newNode]);
    return id;
  }, [nodes.length]);

  const addDocumentFromText = useCallback((fileName: string, text: string, position?: { x: number; y: number }) => {
    const id = createId("documentCard");
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const isProse = ["txt", "md", "markdown", "log"].includes(ext);
    const body = text.length > 20000 ? `${text.slice(0, 20000)}\n\n…(truncated)` : text;
    const content = isProse ? body : "```" + ext + "\n" + body + "\n```";
    const headings = isProse ? (text.match(/^#{1,3}\s+(.+)$/gm) || []).slice(0, 5).map((h) => h.replace(/^#+\s+/, "")) : [];
    const pos = position || { x: 150 + (nodes.length % 3) * 300, y: 100 + Math.floor(nodes.length / 3) * 250 };
    setNodes((nds) => [...nds, {
      id, type: "documentCard", position: pos,
      data: {
        title: fileName.replace(/\.[^.]+$/, ""),
        subtitle: fileName,
        content,
        bulletPoints: headings,
        color: "green",
        cardStyle: DEFAULT_CARD_SURFACE,
        expanded: true,
        width: 520,
      },
    }]);
    return id;
  }, [nodes.length]);

  const getEffectiveLayoutDirection = useCallback((setting?: FlowchartDirectionSetting | null): AutoLayoutDirection => {
    if (setting === "TB" || setting === "LR") return setting;
    if (typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches) return "TB";
    return "LR";
  }, []);

  // Link editing is centralised here so the same handlers work for generated,
  // manually drawn and reloaded edges alike.
  const updateEdgeLabel = useCallback((edgeId: string, label: string, explanation: string) => {
    setEdges((eds) => eds.map((edge) => (
      edge.id === edgeId
        ? { ...edge, data: { ...edge.data, label: label.trim(), explanation: explanation.trim() } }
        : edge
    )));
  }, []);

  const deleteEdge = useCallback((edgeId: string) => {
    setEdges((eds) => eds.filter((edge) => edge.id !== edgeId));
  }, []);

  /** Asks the backend for a better label for an existing link. */
  const recomputeEdgeLink = useCallback(async (sourceId: string, targetId: string) => {
    const source = nodesRef.current.find((n) => n.id === sourceId);
    const target = nodesRef.current.find((n) => n.id === targetId);
    if (!source || !target) return;

    try {
      const { suggestions } = await inferLink(nodeTitleOf(source), nodeTitleOf(target));
      const best = [...(suggestions ?? [])].sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0];
      if (!best) {
        toast.error("The backend found no relationship between these cards");
        return;
      }
      setEdges((eds) => eds.map((edge) => (
        edge.source === sourceId && edge.target === targetId
          ? { ...edge, data: { ...edge.data, label: best.label, explanation: best.explanation, confidence: best.confidence } }
          : edge
      )));
      toast.success(`Link labelled "${best.label}"`);
    } catch (error) {
      console.warn("Failed to recompute link:", error);
      toast.error("Could not reach the backend to re-label this link");
    }
  }, []);

  const generateWithMode = useCallback(async (prompt: string, mode: GenerationMode, directionSetting?: FlowchartDirectionSetting, spacing: CardSpacing = "default", thinking = false) => {
    const layoutDirection = getEffectiveLayoutDirection(directionSetting);
    // Capture the board this prompt belongs to. The request may finish after the
    // reader has switched chats; the result must still land on the right board.
    const startCanvasId = canvasIdRef.current;
    const generationBoardKey = startCanvasId ?? "scratch";
    // Generated trees need room to breathe; every preset is deliberately
    // airier than a dense graph so expanding a card never collides with a
    // sibling.
    const spread = SPACING_SPREAD[spacing];
    // A board keeps the mode it was started in: flowcharts stack freely, but a
    // Converge board is a tree of cards and never grows a flowchart (and vice
    // versa), so the two layouts never fight over the same space.
    const existingMode = getCanvasMode(nodes);
    if (existingMode && existingMode !== mode) {
      toast.error(
        existingMode === "knowledge"
          ? "This is a Converge board. Open a new board to draw flowcharts."
          : "This is a Flowchart board. Open a new board to converge cards.",
      );
      return null;
    }

    markGenerating(generationBoardKey, true);
    try {
      if (mode === "knowledge") {
        // Converge mode: the backend generates a card, embeds its linking
        // fields and scores it against every card it has seen before.
        const { card, links } = await generateCard(prompt, thinking);
        const cardData = card.data;
        const body = composeCardMarkdown(cardData);
        const summary = composeCardSummary(cardData);
        const imageUrl = sanitizeImageUrl(cardData.imageUrl);

        const seed = prompt.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
        // Colour carries meaning before decoration: Mars is red, Jupiter is
        // yellow, Earth is blue/green, an IC engine is warm yellow. Only when
        // the subject is unrecognised do the model's accent and the palette
        // decide.
        const semantic = firstTopicColor(cardData.title, cardData.previewSummary, prompt);
        const modelAccent = (nodeColors as readonly string[]).includes(cardData.accent ?? "")
          ? (cardData.accent as typeof nodeColors[number])
          : null;
        // A symbol is optional: use the model's choice, else a topical guess.
        const icon = (cardData.icon && cardData.icon.trim()) || iconForTitle(cardData.title) || undefined;

        const isFirstConvergeCard = !nodes.some((n) => nodeDataOf(n)[CANVAS_MODE_KEY] === "knowledge");
        // The first card is the board's "document": it names the idea. Later,
        // very long image-free cards also read better as documents.
        const asDocument = isFirstConvergeCard || (!imageUrl && body.length > DOCUMENT_CARD_THRESHOLD);
        // A document's ink defaults to the topic green; a concept card falls
        // back to the branch palette after its semantic colour.
        const accent = semantic ?? (asDocument ? "green" : modelAccent ?? branchColor(Math.abs(seed) % 5));
        const nodeType = asDocument ? "documentCard" : "concept";
        // Converge is a click-to-expand board: the summary and its points stay
        // visible until the reader explicitly opens the full card.
        const cardWidth = asDocument ? (body.length > DOCUMENT_CARD_THRESHOLD ? 560 : 500) : 400;

        const newNode: Node = {
          id: createId(nodeType),
          type: nodeType,
          dragHandle: ".drag-handle",
          // The tree layout below decides the real position.
          position: { x: 0, y: 0 },
          data: asDocument
            ? {
              title: cardData.title,
              content: body,
              summary,
              bulletPoints: cardData.previewBullets ?? [],
              color: accent,
              icon,
              cardStyle: DEFAULT_CARD_SURFACE,
              imageUrl,
              imageOnlyExpanded: false,
              expanded: false,
              alwaysExpanded: false,
              width: cardWidth,
              backendId: card.id,
              [CANVAS_MODE_KEY]: mode,
            }
            : {
              title: cardData.title,
              content: body,
              summary,
              color: accent,
              icon,
              cardStyle: DEFAULT_CARD_SURFACE,
              imageUrl,
              imageOnlyExpanded: false,
              expanded: false,
              alwaysExpanded: false,
              width: cardWidth,
              backendId: card.id,
              [CANVAS_MODE_KEY]: mode,
            },
        };

        // The backend keeps one graph, so a link is only drawn when the card on
        // the other side is rendered on this board.
        const nodeIdByBackendId = new Map<number, string>();
        nodes.forEach((n) => {
          const backendId = nodeDataOf(n).backendId;
          if (typeof backendId === "number") nodeIdByBackendId.set(backendId, n.id);
        });

        const newEdges: Edge[] = [];
        links.forEach((link, index) => {
          const otherCardId = link.card_a_id === card.id ? link.card_b_id : link.card_a_id;
          const otherNodeId = nodeIdByBackendId.get(otherCardId);
          if (!otherNodeId) return;
          newEdges.push({
            id: createId(`e-converge-${index}`),
            source: newNode.id,
            target: otherNodeId,
            type: "bezierLabeled",
            animated: false,
            data: {
              label: link.short_label,
              explanation: link.reason,
              confidence: link.similarity,
              lid: link.lid,
              isBoundary: link.is_boundary,
            },
            markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: edgeColor(0.9) },
            style: { stroke: edgeColor(0.9), strokeWidth: 1.75 },
          });
        });

        // Lay the tree the new card grew into out as a tree: seed on top,
        // children spread underneath. Unrelated trees keep their positions.
        const withNewNode = [...nodes, newNode];
        const convergeNodes = withNewNode.filter((n) => nodeDataOf(n)[CANVAS_MODE_KEY] === "knowledge");
        const convergeIds = new Set(convergeNodes.map((n) => n.id));
        const convergeEdges = [...edges, ...newEdges].filter((e) => convergeIds.has(e.source) && convergeIds.has(e.target));

        const component = new Set<string>([newNode.id]);
        const queue = [newNode.id];
        while (queue.length > 0) {
          const current = queue.pop() as string;
          convergeEdges.forEach((edge) => {
            const other = edge.source === current ? edge.target : edge.target === current ? edge.source : null;
            if (other && !component.has(other)) {
              component.add(other);
              queue.push(other);
            }
          });
        }

        const componentEdges = convergeEdges.filter((e) => component.has(e.source) && component.has(e.target));
        // Converge cards are wide, so the tree gets generous gutters: this is
        // the one mode where overlapping cards are most obvious.
        const laid = layoutTree(convergeNodes.filter((n) => component.has(n.id)), componentEdges, {
          horizontalGap: 190 * spread,
          verticalGap: 220 * spread,
          componentGap: 300 * spread,
          originX: 160,
          originY: 140,
        });

        // Place the laid tree just below the cards it does not touch.
        const others = convergeNodes.filter((n) => !component.has(n.id));
        let shiftX = 0;
        let shiftY = 0;
        if (others.length > 0) {
          const bounds = (list: Node[]) => list.reduce((box, node) => {
            const { width, height } = nodeSize(node);
            return {
              minX: Math.min(box.minX, node.position.x),
              minY: Math.min(box.minY, node.position.y),
              maxX: Math.max(box.maxX, node.position.x + width),
              maxY: Math.max(box.maxY, node.position.y + height),
            };
          }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
          const tree = bounds(laid);
          const rest = bounds(others);
          const overlaps = tree.minX < rest.maxX && rest.minX < tree.maxX && tree.minY < rest.maxY && rest.minY < tree.maxY;
          if (overlaps) {
            shiftX = rest.minX - tree.minX;
            shiftY = rest.maxY + 220 - tree.minY;
          }
        }

        const laidById = new Map(laid.map((n) => [n.id, { x: n.position.x + shiftX, y: n.position.y + shiftY }]));
        const placedNodes = withNewNode.map((n) => {
          const position = laidById.get(n.id);
          return position ? { ...n, position } : n;
        });
        const isBackground = !commitGenerated(startCanvasId, placedNodes, [...edges, ...newEdges]);
        if (isBackground) {
          toast.success(`"${cardData.title}" is ready in its board`);
        } else {
          toast.success(
            newEdges.length > 0
              ? `Converged "${cardData.title}" with ${newEdges.length} link${newEdges.length > 1 ? "s" : ""}`
              : `Converged "${cardData.title}"`,
          );
        }

        // Boundary links are the pairs the default weights were least sure
        // about, so they are the most useful ones to rate right away.
        const boundaryLinks = links.filter((link) => link.is_boundary);
        if (boundaryLinks.length > 0) {
          toast.custom(
            (toastId) =>
              createElement(BoundaryRatingToast, {
                links: boundaryLinks,
                onRate: rateLink,
                onDismiss: () => toast.dismiss(toastId),
              }),
            { duration: 20000 },
          );
        }

        return { card, links, nodeIds: [newNode.id] };
      }

      // Flowchart mode: the backend plans a multi-node graph, optionally
      // connecting it back to nodes already on the canvas.
      const data = await generateFlowchart(
        prompt,
        layoutDirection,
        nodes.map((n) => {
          const nodeData = nodeDataOf(n);
          const rawImage = sanitizeImageUrl(nodeData.imageUrl);
          const title = nodeData.title;
          const label = nodeData.label;
          return {
            id: n.id,
            type: n.type,
            data: {
              title: typeof title === "string" ? title : undefined,
              label: typeof label === "string" ? label : undefined,
              // Only remote images travel to the model. A pasted data: URL can
              // be megabytes and would bloat the request for no benefit.
              imageUrl: rawImage && !rawImage.startsWith("data:") ? rawImage : undefined,
            },
            position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
            width: Math.round(n.measured?.width ?? n.width ?? 340),
            height: Math.round(n.measured?.height ?? n.height ?? 220),
          };
        }),
        thinking,
      );
      if (data.error) { toast.error(data.error); return null; }
      if (!data.nodes || data.nodes.length === 0) {
        throw new Error("The model returned no flowchart nodes. Please try again.");
      }

      const timestamp = Date.now();
      const idMap: Record<string, string> = {};
      // Branch colours are decided once from the root's children and inherited
      // by the whole branch, so a tree reads as colour families instead of a
      // random rainbow.
      const childrenOf = new Map<string, string[]>();
      const hasParent = new Set<string>();
      (data.edges || []).forEach((edge) => {
        const kids = childrenOf.get(edge.source) ?? [];
        kids.push(edge.target);
        childrenOf.set(edge.source, kids);
        hasParent.add(edge.target);
      });
      const colorById = new Map<string, string>();
      const depthById = new Map<string, number>();
      const branchTitleById = new Map<string, string>();
      const titleById = new Map<string, string>(
        (data.nodes || []).map((node) => [node.id, node.data?.title || node.data?.label || ""]),
      );
      const roots = (data.nodes || []).filter((node) => !hasParent.has(node.id));
      roots.forEach((root, rootIndex: number) => {
        // The root gets its own colour; each top-level branch starts a
        // different colour family and every descendant inherits it. Treating
        // the whole tree as one branch made every card the same colour.
        const rootColor = branchColor(rootIndex);
        colorById.set(root.id, rootColor);
        (childrenOf.get(root.id) ?? []).forEach((childId, branchIndex) => {
          const childColor = branchColor(rootIndex * 3 + branchIndex + 1);
          const stack = [childId];
          while (stack.length > 0) {
            const current = stack.pop() as string;
            if (colorById.has(current)) continue;
            colorById.set(current, childColor);
            (childrenOf.get(current) ?? []).forEach((child) => stack.push(child));
          }
        });

        // Cards deeper than the first branch get a tiny branch label. It makes
        // the hierarchy readable at a glance without repeating the root title
        // on every direct child.
        const queue: Array<{ id: string; depth: number; branch: string }> = [];
        (childrenOf.get(root.id) ?? []).forEach((childId) => {
          queue.push({ id: childId, depth: 1, branch: titleById.get(childId) || "" });
        });
        while (queue.length > 0) {
          const current = queue.shift() as { id: string; depth: number; branch: string };
          if (depthById.has(current.id)) continue;
          depthById.set(current.id, current.depth);
          if (current.branch) branchTitleById.set(current.id, current.branch);
          (childrenOf.get(current.id) ?? []).forEach((childId) => {
            queue.push({ id: childId, depth: current.depth + 1, branch: current.branch });
          });
        }
      });

      (data.nodes || []).forEach((node) => {
        idMap[node.id] = `${node.id}-${timestamp}`;
      });

      const rootModelId = roots[0]?.id ?? data.nodes[0]?.id;
      const layoutKind = data.layout ?? "tree";

      const newNodes = (data.nodes || []).map((node, index: number) => {
        const newId = idMap[node.id];
        const incomingImage = sanitizeImageUrl(node.data?.imageUrl) ?? sanitizeImageUrl(node.imageUrl);
        const imageUrl = incomingImage && !incomingImage.startsWith("data:") ? incomingImage : undefined;
        const isRoot = node.id === rootModelId;
        // Roots and long-form nodes read as documents; short branch ideas stay
        // as compact cards. Flowcharts therefore mix both card kinds naturally.
        const isLongForm = (node.data?.content?.length ?? 0) > 420;
        const type = (isRoot && layoutKind !== "linear") || node.type === "documentCard" || isLongForm
          ? "documentCard"
          : "concept";
        // Semantic colour wins over the LLM's suggestion: a document about Mars
        // must not arrive blue. Documents without a recognised subject keep the
        // green ink default; concept cards fall back to their branch colour.
        const semanticColor = firstTopicColor(
          node.data?.title,
          node.data?.label,
          node.data?.imageQuery,
          node.data?.content,
        );
        const color = semanticColor ?? (type === "documentCard" ? "green" : colorById.get(node.id) || branchColor(0));
        const icon = node.data?.icon || iconForTitle(node.data?.title) || undefined;
        // Larger overview cards and smaller branch cards keep the flow from
        // reading as one uniform column.
        const width = type === "documentCard"
          ? (isRoot ? 520 : 440)
          : (index % 3 === 1 ? 370 : 320);

        const bodyText = typeof node.data?.content === "string" ? node.data.content : "";
        // A normal flowchart shows the whole thought at once. Thinking mode
        // writes reference-length cards, so long ones arrive collapsed with a
        // "Show more" control while short leaves show their text immediately.
        const shortBody = bodyText.length <= LONG_CARD_CHARS;
        const dataOut: Record<string, unknown> = {
          ...(node.data ?? {}),
          color,
          ...(icon ? { icon } : {}),
          ...(depthById.get(node.id) && depthById.get(node.id)! >= 2 && branchTitleById.get(node.id)
            ? { eyebrow: branchTitleById.get(node.id) }
            : {}),
          cardStyle: DEFAULT_CARD_SURFACE,
          ...(imageUrl ? { imageUrl, imageOnlyExpanded: false } : {}),
          expanded: thinking ? shortBody : true,
          alwaysExpanded: !thinking,
          width,
          [CANVAS_MODE_KEY]: "flowchart",
        };
        delete dataOut.imageQuery;

        return {
          ...node,
          id: newId,
          type,
          position: node.position ?? { x: 0, y: 0 },
          dragHandle: ".drag-handle",
          data: dataOut,
        };
      });

      const newEdges = (data.edges || []).map((edge, idx: number) => {
        const sourceHandle = edge.sourceHandle ? (edge.sourceHandle.endsWith('-source') ? edge.sourceHandle : `${edge.sourceHandle}-source`) : undefined;
        const targetHandle = edge.targetHandle ? (edge.targetHandle.endsWith('-target') ? edge.targetHandle : `${edge.targetHandle}-target`) : undefined;
        return {
          id: `e-${timestamp}-${idx}`,
          source: idMap[edge.source] || edge.source,
          target: idMap[edge.target] || edge.target,
          sourceHandle, targetHandle,
          type: "bezierLabeled",
          animated: false,
          data: { label: edge.label || "relates to", explanation: edge.explanation || undefined, confidence: edge.confidence || 0.8 },
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: edgeColor(0.9) },
          style: { stroke: edgeColor(0.9), strokeWidth: 1.75 },
        };
      });

      // If the planner forgot to put a shape around its nodes, still make the
      // generated graph readable. Build a small branching fallback instead of a
      // star: a root, two or three branch heads, then leaves under those heads.
      if (newEdges.length === 0 && (data.nodes || []).length > 1) {
        const rootModel = rootModelId || data.nodes[0]?.id;
        const rootId = rootModel ? idMap[rootModel] : undefined;
        if (rootId) {
          const candidates = (data.nodes || []).filter(
            (node) => node?.id && node.id !== rootModel && idMap[node.id],
          );
          const branchCount = Math.min(3, Math.max(2, Math.ceil(candidates.length / 3)));
          const heads = candidates.slice(0, branchCount);
          const leaves = candidates.slice(branchCount);
          const pushFallback = (sourceId: string, targetId: string, idx: number) => {
            newEdges.push({
              id: `e-fallback-${timestamp}-${idx}`,
              source: sourceId,
              target: targetId,
              sourceHandle: undefined,
              targetHandle: undefined,
              type: "bezierLabeled",
              animated: false,
              data: { label: "relates to", explanation: undefined, confidence: 0.6 },
              markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: edgeColor(0.9) },
              style: { stroke: edgeColor(0.9), strokeWidth: 1.75 },
            });
          };
          heads.forEach((node, idx: number) => pushFallback(rootId, idMap[node.id], idx));
          leaves.forEach((node, idx: number) => {
            const head = heads[idx % Math.max(1, heads.length)];
            pushFallback(idMap[head.id], idMap[node.id], heads.length + idx);
          });
        }
      }

      if (data.connections && Array.isArray(data.connections)) {
        data.connections.forEach((conn) => {
          const sourceId = idMap[conn.newNodeId] || conn.newNodeId;
          const targetId = conn.existingNodeId;
          if (nodes.some(n => n.id === targetId)) {
            newEdges.push({
              id: `e-conn-${timestamp}-${newEdges.length}`,
              source: sourceId, target: targetId,
              sourceHandle: undefined, targetHandle: undefined,
              type: "bezierLabeled", animated: false,
              data: { label: conn.reason || "relates to", explanation: conn.explanation || undefined, confidence: conn.confidence || 0.7 },
              markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: edgeColor(0.9) },
              style: { stroke: edgeColor(0.9), strokeWidth: 1.75 },
            });
          }
        });
      }

      const allNewNodes = newNodes;
      const allNewEdges = newEdges;
      const nextEdges = [...edges, ...allNewEdges];
      // The Settings choice is authoritative for every new graph. The backend
      // echoes it back, but older saved payloads may carry a stale direction.
      const effectiveDirection = layoutDirection as AutoLayoutDirection;
      // Lay out only the new graph (sized like real cards), then place it in
      // clear space next to whatever is already on the canvas so nothing overlaps.
      const newIds = new Set(allNewNodes.map((n: Node) => n.id));
      const internalEdges = allNewEdges.filter((e: Edge) => newIds.has(e.source) && newIds.has(e.target));
      const laidNew = autoLayoutNodes(allNewNodes, internalEdges, {
        direction: effectiveDirection,
        nodeSep: (layoutKind === "mindmap" ? 230 : 200) * spread,
        rankSep: (layoutKind === "mindmap" ? 340 : 285) * spread,
        edgeSep: 105,
        marginX: 0,
        marginY: 0,
        defaultNodeSize: { width: 320, height: 240 },
      });
      let offset = { x: 0, y: 0 };
      if (nodes.length > 0) {
        const boxes = nodes.map((n) => {
          return {
            x: n.position.x, y: n.position.y,
            w: Number(n.measured?.width ?? n.width ?? n.style?.width ?? 340),
            h: Number(n.measured?.height ?? n.height ?? n.style?.height ?? 230),
          };
        });
        const maxX = Math.max(...boxes.map((b) => b.x + b.w));
        const minY = Math.min(...boxes.map((b) => b.y));
        const minX = Math.min(...boxes.map((b) => b.x));
        const maxY = Math.max(...boxes.map((b) => b.y + b.h));
        offset = effectiveDirection === "LR" ? { x: minX, y: maxY + 280 * spread } : { x: maxX + 320 * spread, y: minY };
      }
      const placedNew = laidNew.map((n) => ({ ...n, position: { x: n.position.x + offset.x, y: n.position.y + offset.y } }));

      // The planner may name clusters that belong together ("Planets", "Moons",
      // "Celestial bodies"). Wrap each of those in a real group frame so the
      // board arrives organised instead of asking the reader to box it by hand.
      // Frames are only built from cards placed in this generation, and only
      // when at least two of them exist.
      const placedById = new Map(placedNew.map((n) => [n.id, n]));
      const groupFrames: Node[] = [];
      (data.groups || []).forEach((group, groupIndex) => {
        const members = (group.nodeIds || [])
          .map((modelId) => placedById.get(idMap[modelId]))
          .filter((n): n is Node => !!n);
        if (members.length < 2) return;
        const boxes = members.map((node) => {
          const size = nodeSize(node);
          return { x: node.position.x, y: node.position.y, w: size.width, h: size.height };
        });
        const minX = Math.min(...boxes.map((b) => b.x));
        const minY = Math.min(...boxes.map((b) => b.y));
        const maxX = Math.max(...boxes.map((b) => b.x + b.w));
        const maxY = Math.max(...boxes.map((b) => b.y + b.h));
        // A little room for the group title above the first card.
        const padding = 38;
        const x = minX - padding - 8;
        const y = minY - padding - 18;
        const width = maxX - minX + (padding + 8) * 2;
        const height = maxY - minY + padding * 2;
        groupFrames.push({
          id: createId(`area-group-${groupIndex}`),
          type: "area",
          position: { x, y },
          width,
          height,
          style: { width, height },
          zIndex: -1,
          // Generated frames are already named: never open a text cursor.
          data: {
            label: group.label,
            color: GROUP_COLORS[groupIndex % GROUP_COLORS.length],
            autoEditLabel: false,
            generatedGroup: true,
            // The frame is refitted once React Flow has measured these cards,
            // because their real height depends on rendered content.
            autoFit: true,
            memberIds: members.map((n) => n.id),
          },
        });
      });

      const nextNodes = [...groupFrames, ...nodes, ...placedNew];
      // A generated flowchart stands on its own unless the model reported a
      // real relationship back to an existing card. Do not invent an anchor
      // edge just to keep the board in one piece: a forced "relates to" line
      // claims a connection that does not exist.

      const isBackground = !commitGenerated(startCanvasId, nextNodes, nextEdges);

      const modeLabels: Record<GenerationMode, string> = { flowchart: "flowchart", knowledge: "knowledge card" };
      const connectionCount = nextEdges.length - edges.length;
      if (isBackground) {
        toast.success(`A ${modeLabels[mode]} is ready in its board`);
      } else {
        const msg = connectionCount > 0
          ? `Created ${modeLabels[mode]} with ${allNewNodes.length} nodes and ${connectionCount} connections`
          : `Created ${modeLabels[mode]} with ${allNewNodes.length} nodes`;
        toast.success(msg);
      }
      return { ...data, nodeIds: allNewNodes.map((node) => node.id) };
    } catch (err) {
      console.error("Generate content error:", err);
      const message = err instanceof Error ? err.message : "Failed to generate content";
      toast.error(message);
      return null;
    } finally {
      markGenerating(generationBoardKey, false);
    }
  }, [nodes, edges, getEffectiveLayoutDirection, markGenerating, commitGenerated, rateLink]);

  const updateNodeData = useCallback((nodeId: string, newData: NodeData) => {
    const expanding = newData.expanded === true;
    setNodes((nds) => nds.map((node) => {
      if (node.id === nodeId) return { ...node, data: { ...node.data, ...newData } };
      // One open card at a time: expanding a card closes the previous one, so
      // the board never turns into a wall of expanded cards. Cards pinned open
      // by their layout are exempt.
      if (!expanding) return node;
      if (node.type !== "concept" && node.type !== "documentCard" && node.type !== "content") return node;
      const data = node.data as Record<string, unknown>;
      if (!data?.expanded || data.alwaysExpanded || data.keepExpanded) return node;
      return { ...node, data: { ...data, expanded: false } };
    }));
  }, []);

  const deleteNode = useCallback((nodeId: string) => {
    setNodes((nds) => {
      const target = nds.find((n) => n.id === nodeId);
      const backendId = nodeDataOf(target).backendId;
      if (typeof backendId === "number") {
        // Best-effort: don't block the UI on this, and don't surface a toast
        // if it fails - the node is gone from the canvas either way.
        deleteCard(backendId).catch((err) => console.warn("Failed to delete card on backend:", err));
      }
      return nds.filter((n) => n.id !== nodeId);
    });
    setEdges((eds) => eds.filter((e) => e.source !== nodeId && e.target !== nodeId));
  }, []);

  const clearCanvas = useCallback(() => {
    setNodes([]);
    setEdges([]);
    if (canvasId) {
      writeCanvasLocal(canvasId, [], []);
      flushBoardSync(canvasId, [], []);
    }
    // Best-effort: also wipe converge cards server-side. Flowchart nodes only
    // live in localStorage, so a backend failure doesn't affect them.
    clearCanvasData().catch((err) => console.warn("Failed to clear canvas on backend:", err));
    toast.success("Canvas cleared");
  }, [canvasId, flushBoardSync]);

  // Generated group frames are sized before the browser has laid the cards out,
  // so an estimate based on card width alone can sit inside the real card. Once
  // React Flow measures every member (and whenever a card grows, collapses or
  // moves), the frame expands to clear the cards inside it.
  useEffect(() => {
    setNodes((nds) => {
      const byId = new Map(nds.map((node) => [node.id, node]));
      let changed = false;
      const next = nds.map((node) => {
        if (node.type !== "area") return node;
        const data = node.data as Record<string, unknown>;
        if (!data?.autoFit) return node;
        const ids = Array.isArray(data.memberIds) ? data.memberIds as string[] : [];
        if (ids.length < 2) return node;
        const members = ids
          .map((id) => byId.get(id))
          .filter((member): member is Node => !!member);
        if (members.length < 2) return node;
        // Wait until every member has a real rendered size; fitting a subset
        // would shrink the frame while the rest of the board is still painting.
        if (members.some((member) => !member.measured?.width || !member.measured?.height)) return node;

        const left = Math.min(...members.map((member) => member.position.x));
        const top = Math.min(...members.map((member) => member.position.y));
        const right = Math.max(...members.map((member) => member.position.x + (member.measured?.width ?? 0)));
        const bottom = Math.max(...members.map((member) => member.position.y + (member.measured?.height ?? 0)));
        // Room on every side plus extra space on top for the group title.
        const x = left - 52;
        const y = top - 66;
        const width = right - left + 104;
        const height = bottom - top + 130;

        if (
          Math.abs(node.position.x - x) < 0.5
          && Math.abs(node.position.y - y) < 0.5
          && Math.abs((node.width ?? 0) - width) < 0.5
          && Math.abs((node.height ?? 0) - height) < 0.5
        ) {
          return node;
        }
        changed = true;
        return {
          ...node,
          position: { x, y },
          width,
          height,
          style: { ...node.style, width, height },
        };
      });
      return changed ? next : nds;
    });
  }, [nodes, setNodes]);

  return {
    nodes, edges, setNodes, setEdges,
    onNodesChange, onEdgesChange, onConnect,
    addNode, addSticky, addImageNode, addDocumentFromText, updateNodeData, deleteNode,
    addTitleCard, addAreaFrame, duplicateNode, bringToFront,
    updateEdgeLabel, deleteEdge, recomputeEdgeLink,
    generateWithMode,
    rateLink,
    canvasMode: getCanvasMode(nodes),
    isGenerating, generatingCanvasIds, isLoading, clearCanvas, saveStatus,
    loadCanvasById, canvasId, flushSave,
  };
}

type CanvasStoreReturn = ReturnType<typeof useCanvasStoreInternal>;

const CanvasStoreContext = createContext<CanvasStoreReturn | null>(null);

export function CanvasStoreProvider({ children }: { children: ReactNode }) {
  const store = useCanvasStoreInternal();
  return createElement(CanvasStoreContext.Provider, { value: store }, children);
}

export function useCanvasStore(): CanvasStoreReturn {
  const ctx = useContext(CanvasStoreContext);
  if (!ctx) throw new Error("useCanvasStore must be used within CanvasStoreProvider");
  return ctx;
}
