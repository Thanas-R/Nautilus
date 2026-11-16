import { memo, useCallback, useState, useMemo, useEffect, useRef } from "react";
import { EdgeProps, EdgeLabelRenderer } from "@xyflow/react";
import { cn } from "@/lib/utils";
import { RefreshCw, Edit2, Trash2, Tag } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type EdgeSide = "left" | "right" | "top" | "bottom";

/**
 * Cubic bezier with control points pushed straight out of the handles.
 *
 * getBezierPath() only curves in one direction, so reciprocal A→B and B→A
 * edges were drawn on top of each other and read as one line with two
 * arrowheads. Offsetting both control points perpendicularly keeps the
 * endpoints (and the arrow tips) anchored while separating the two routes.
 */
function getOffsetBezierPath({
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  curvatureOffset = 0,
  reverse = false,
}: {
  sourceX: number;
  sourceY: number;
  sourcePosition: EdgeSide;
  targetX: number;
  targetY: number;
  targetPosition: EdgeSide;
  curvatureOffset?: number;
  reverse?: boolean;
}): [string, number, number] {
  const dx = targetX - sourceX;
  const dy = targetY - sourceY;
  const length = Math.hypot(dx, dy) || 1;
  const distance = Math.min(220, Math.max(40, length * 0.25));

  const control = (side: EdgeSide, x: number, y: number) => {
    switch (side) {
      case "left":
        return { x: x - distance, y };
      case "right":
        return { x: x + distance, y };
      case "top":
        return { x, y: y - distance };
      case "bottom":
        return { x, y: y + distance };
      default:
        return { x, y };
    }
  };

  const c1 = control(sourcePosition, sourceX, sourceY);
  const c2 = control(targetPosition, targetX, targetY);

  // The group key is direction-independent; flipping the sign on the reverse
  // edge makes both routes bow to opposite sides of the same pair of cards.
  const offset = curvatureOffset * (reverse ? -1 : 1);
  if (offset !== 0) {
    const perpX = -dy / length;
    const perpY = dx / length;
    c1.x += perpX * offset;
    c1.y += perpY * offset;
    c2.x += perpX * offset;
    c2.y += perpY * offset;
  }

  const labelX = (sourceX + 3 * c1.x + 3 * c2.x + targetX) / 8;
  const labelY = (sourceY + 3 * c1.y + 3 * c2.y + targetY) / 8;
  const path = `M ${sourceX},${sourceY} C ${c1.x},${c1.y} ${c2.x},${c2.y} ${targetX},${targetY}`;

  return [path, labelX, labelY];
}

interface BezierLabeledEdgeData {
  label?: string;
  explanation?: string;
  confidence?: number;
  parallelIndex?: number;
  parallelCount?: number;
  onRecompute?: (sourceId: string, targetId: string) => void;
  onEdit?: (edgeId: string, label: string, explanation: string) => void;
  onDelete?: (edgeId: string) => void;
}

/** Shared floating card used by every popup on an edge, so the link UI reads
    exactly like the rest of the canvas (glass panel, same radius, same type). */
const POPUP = "nodrag nopan glass-panel-solid overflow-hidden";

function BezierLabeledEdgeComponent({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps) {
  const edgeData = useMemo(() => (data || {}) as BezierLabeledEdgeData, [data]);
  const markerBaseId = `edge-arrow-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const parallelIndex = edgeData.parallelIndex ?? 0;
  const parallelCount = edgeData.parallelCount ?? 1;

  // React Flow can hand us non-finite coordinates for a frame while handles are
  // being re-measured. Keep the hook order stable by computing from safe values
  // and bailing out of the render below, never between hooks.
  const geometryValid =
    sourceX != null && sourceY != null && targetX != null && targetY != null &&
    Number.isFinite(sourceX) && Number.isFinite(sourceY) &&
    Number.isFinite(targetX) && Number.isFinite(targetY);
  const geometryKey = `${sourceX},${sourceY},${targetX},${targetY}`;

  const [showPanel, setShowPanel] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editLabel, setEditLabel] = useState(edgeData.label || "");
  const [editExplanation, setEditExplanation] = useState(edgeData.explanation || "");
  const [showEdgeMenu, setShowEdgeMenu] = useState(false);
  const hasLabel = !!edgeData.label;
  // Edge popovers live inside the transformed viewport, so a link near the
  // screen edge used to open its panel outside the window. Measure the opened
  // panel and nudge it back inside.
  const panelRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const labelWrapRef = useRef<HTMLDivElement>(null);
  const [panelOffset, setPanelOffset] = useState({ x: 0, y: 0 });
  const [menuOffset, setMenuOffset] = useState({ x: 0, y: 0 });

  const keepInsideViewport = (element: HTMLElement, margin = 12) => {
    const rect = element.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (rect.right > window.innerWidth - margin) dx = window.innerWidth - margin - rect.right;
    if (rect.left + dx < margin) dx = margin - rect.left;
    if (rect.bottom > window.innerHeight - margin) dy = window.innerHeight - margin - rect.bottom;
    if (rect.top + dy < margin) dy = margin - rect.top;
    return { x: Math.round(dx), y: Math.round(dy) };
  };

  useEffect(() => {
    if (!((showPanel || selected) && !isEditing)) return;
    const frame = requestAnimationFrame(() => {
      if (panelRef.current) setPanelOffset(keepInsideViewport(panelRef.current));
    });
    return () => cancelAnimationFrame(frame);
  }, [showPanel, selected, isEditing, geometryKey]);

  useEffect(() => {
    if (hasLabel || !(showEdgeMenu || selected)) return;
    const frame = requestAnimationFrame(() => {
      if (menuRef.current) setMenuOffset(keepInsideViewport(menuRef.current));
    });
    return () => cancelAnimationFrame(frame);
  }, [showEdgeMenu, selected, hasLabel, geometryKey]);

  // Keep the editor in sync when a link is re-labelled by the backend.
  useEffect(() => {
    setEditLabel(edgeData.label || "");
    setEditExplanation(edgeData.explanation || "");
  }, [edgeData.label, edgeData.explanation]);

  // Link popups close on an outside click or Escape, like every other panel on
  // the board. Clicking this link's own hit area is left to its toggle.
  useEffect(() => {
    if (!showPanel && !showEdgeMenu && !isEditing) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      if (labelWrapRef.current?.contains(target)) return;
      if (target.closest?.(".glass-panel-solid")) return;
      const edgeGroup = target.closest?.(".react-flow__edge");
      if (edgeGroup?.getAttribute("data-id") === id) return;
      setShowPanel(false);
      setShowEdgeMenu(false);
      setIsEditing(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setShowPanel(false);
      setShowEdgeMenu(false);
      setIsEditing(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [showPanel, showEdgeMenu, isEditing, id]);

  // Parallel edge offset
  const curvatureOffset = useMemo(() => {
    if (parallelCount <= 1) return 0;
    const gap = 30;
    return (parallelIndex - (parallelCount - 1) / 2) * gap;
  }, [parallelIndex, parallelCount]);

  // Bezier path with perpendicular offsets for reciprocal/parallel links.
  const [edgePath, labelX, labelY] = getOffsetBezierPath({
    sourceX: geometryValid ? sourceX : 0,
    sourceY: geometryValid ? sourceY : 0,
    sourcePosition: (sourcePosition as EdgeSide) || "left",
    targetX: geometryValid ? targetX : 0,
    targetY: geometryValid ? targetY : 0,
    targetPosition: (targetPosition as EdgeSide) || "right",
    curvatureOffset,
    reverse: source > target,
  });

  const handleRecompute = useCallback(() => {
    edgeData.onRecompute?.(source, target);
    setShowPanel(false);
  }, [edgeData, source, target]);

  const handleSaveEdit = useCallback(() => {
    edgeData.onEdit?.(id, editLabel, editExplanation);
    setIsEditing(false);
    setShowEdgeMenu(false);
  }, [edgeData, id, editLabel, editExplanation]);

  const handleDelete = useCallback(() => {
    edgeData.onDelete?.(id);
    setShowEdgeMenu(false);
  }, [edgeData, id]);

  const handleEdgeClick = useCallback((e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (edgeData.label) {
      setShowPanel((prev) => !prev);
    } else {
      setShowEdgeMenu((prev) => !prev);
    }
  }, [edgeData.label]);

  /* The editable fields, shared by both edit layouts (labelled edge and the
     quick "add label" popup on an unlabelled one). */
  const editFields = (
    <div className="space-y-2">
      <div>
        <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          Label
        </span>
        <Input
          value={editLabel}
          onChange={(e) => setEditLabel(e.target.value)}
          className="h-8 rounded-[7px] border-border/70 text-sm focus-visible:border-foreground/30 focus-visible:ring-0 focus-visible:ring-offset-0"
          placeholder="Short relationship name"
          autoFocus
        />
      </div>
      <div>
        <span className="mb-1 block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          Explanation
        </span>
        <Textarea
          value={editExplanation}
          onChange={(e) => setEditExplanation(e.target.value)}
          rows={3}
          className="min-h-[64px] rounded-[7px] border-border/70 text-xs focus-visible:border-foreground/30 focus-visible:ring-0 focus-visible:ring-offset-0"
          placeholder="Why these two ideas are connected"
        />
      </div>
    </div>
  );

  // Nothing to draw until React Flow has real coordinates for both handles.
  if (!geometryValid) return null;

  return (
    <>
      <defs>
        <marker
          id={markerBaseId}
          markerWidth="12"
          markerHeight="12"
          refX="10"
          refY="5"
          viewBox="0 0 10 10"
          orient="auto"
          markerUnits="userSpaceOnUse"
        >
          <path d="M0,0 L10,5 L0,10 Z" fill="hsl(var(--edge))" stroke="hsl(var(--edge))" strokeWidth="0.6" />
        </marker>
      </defs>

      {/* Main edge */}
      <path
        id={id}
        className="react-flow__edge-path"
        d={edgePath}
        strokeWidth={selected ? 3.25 : 2.5}
        stroke={selected ? "hsl(var(--accent))" : "hsl(var(--edge))"}
        strokeOpacity={1}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        markerEnd={`url(#${markerBaseId})`}
      />

      {/* Interaction path - clickable */}
      <path
        d={edgePath}
        strokeWidth={20}
        stroke="transparent"
        fill="none"
        className="cursor-pointer"
        onClick={handleEdgeClick}
      />

      {/* Edge menu (no label) - shows at midpoint */}
      {!hasLabel && (
        <EdgeLabelRenderer>
          <AnimatePresence>
            {(showEdgeMenu || selected) && (
              <motion.div
                ref={menuRef}
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className={POPUP}
                style={{
                  position: "absolute",
                  left: `${labelX}px`,
                  top: `${labelY}px`,
                  transform: `translate(calc(-50% + ${menuOffset.x}px), calc(-50% + ${menuOffset.y}px))`,
                  pointerEvents: "all",
                  zIndex: 9999,
                  borderRadius: "var(--radius-inner)",
                }}
              >
                <div className="flex items-center gap-0.5 p-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { setIsEditing(true); setShowEdgeMenu(false); }}
                    className="h-7 gap-1.5 rounded-[7px] px-2.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    title="Add label"
                  >
                    <Tag className="h-3 w-3" />
                    Label
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={handleDelete}
                    className="h-7 gap-1.5 rounded-[7px] px-2.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    title="Delete link"
                  >
                    <Trash2 className="h-3 w-3" />
                    Delete
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Edit mode for unlabeled edge */}
          <AnimatePresence>
            {isEditing && !hasLabel && (
              <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className={POPUP}
                style={{
                  position: "absolute",
                  left: `${labelX}px`,
                  top: `${labelY}px`,
                  transform: "translate(-50%, -50%)",
                  pointerEvents: "all",
                  zIndex: 9999,
                  borderRadius: "var(--radius-inner)",
                }}
              >
                <div className="w-64 p-3">
                  {editFields}
                  <div className="mt-3 flex justify-end gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsEditing(false)}
                      className="h-7 rounded-[7px] px-2.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    >
                      Cancel
                    </Button>
                    <Button size="sm" onClick={handleSaveEdit} className="h-7 rounded-[7px] px-3 text-xs">
                      Save
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </EdgeLabelRenderer>
      )}

      {/* LABEL */}
      {hasLabel &&
        Number.isFinite(labelX) &&
        Number.isFinite(labelY) && (
          <EdgeLabelRenderer>
            <div
              ref={labelWrapRef}
              className="nodrag nopan"
              style={{
                position: "absolute",
                left: `${labelX}px`,
                top: `${labelY}px`,
                transform: "translate(-50%, -50%)",
                pointerEvents: "all",
                zIndex: 9999,
              }}
            >
              {/* Label chip */}
              <div
                onClick={(e) => { e.stopPropagation(); setShowPanel((open) => !open); }}
                onDoubleClick={(e) => { e.stopPropagation(); setShowPanel(true); }}
                className={cn(
                  "cursor-pointer select-none rounded-[8px] border border-glass-border bg-card/85 px-2.5 py-1",
                  "text-[11px] font-medium text-foreground/90 shadow-sm backdrop-blur-md",
                  "transition-colors hover:bg-muted/90 hover:text-foreground",
                  selected && "ring-2 ring-foreground/25",
                )}
              >
                {edgeData.label}
              </div>

              {/* Info panel */}
              <AnimatePresence>
                {(showPanel || selected) && !isEditing && (
                  <motion.div
                    ref={panelRef}
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    className={cn(POPUP, "absolute left-1/2 top-full z-50 mt-2 w-72")}
                    style={{ borderRadius: "var(--radius-inner)", transform: `translate(calc(-50% + ${panelOffset.x}px), ${panelOffset.y}px)` }}
                  >
                    <div className="p-3">
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold leading-snug text-foreground">
                          {edgeData.label}
                        </span>
                      </div>

                      {edgeData.explanation && (
                        <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
                          {edgeData.explanation}
                        </p>
                      )}

                      <div className="flex items-center gap-0.5 border-t border-border/50 pt-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setIsEditing(true)}
                          className="h-7 gap-1.5 rounded-[7px] px-2 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        >
                          <Edit2 className="h-3 w-3" />
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={handleRecompute}
                          className="h-7 gap-1.5 rounded-[7px] px-2 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Recompute
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={handleDelete}
                          className="ml-auto h-7 gap-1.5 rounded-[7px] px-2 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete
                        </Button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Edit mode */}
              <AnimatePresence>
                {isEditing && (
                  <motion.div
                    ref={panelRef}
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    className={cn(POPUP, "absolute left-1/2 top-full z-50 mt-2 w-72")}
                    style={{ borderRadius: "var(--radius-inner)", transform: `translate(calc(-50% + ${panelOffset.x}px), ${panelOffset.y}px)` }}
                  >
                    <div className="p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-sm font-semibold text-foreground">Edit link</span>
                      </div>
                      {editFields}
                      <div className="mt-3 flex justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setIsEditing(false)}
                          className="h-7 rounded-[7px] px-2.5 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                        >
                          Cancel
                        </Button>
                        <Button size="sm" onClick={handleSaveEdit} className="h-7 rounded-[7px] px-3 text-xs">
                          Save changes
                        </Button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </EdgeLabelRenderer>
        )}
    </>
  );
}

export const BezierLabeledEdge = memo(BezierLabeledEdgeComponent);
