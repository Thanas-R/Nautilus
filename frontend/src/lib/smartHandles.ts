import type { Edge, Node } from "@xyflow/react";

export type Side = "top" | "right" | "bottom" | "left";

const FALLBACK = { width: 340, height: 220 };

export function nodeBox(node: Node) {
  const width = node.measured?.width ?? node.width ?? FALLBACK.width;
  const height = node.measured?.height ?? node.height ?? FALLBACK.height;
  // Always use the live node.position while dragging
  const absolute = node as Node & { positionAbsolute?: { x: number; y: number } };
  const x = typeof node.position?.x === "number" ? node.position.x : (absolute.positionAbsolute?.x ?? 0);
  const y = typeof node.position?.y === "number" ? node.position.y : (absolute.positionAbsolute?.y ?? 0);
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}


/**
 * Picks the most natural pair of sides for a link between two cards.
 * Uses the gap between box edges (not just centres), so wide cards that
 * overlap horizontally connect top/bottom and stacked columns connect left/right.
 */
export function bestSides(source: Node, target: Node): { source: Side; target: Side } {
  const a = nodeBox(source);
  const b = nodeBox(target);
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const halfW = (a.width + b.width) / 2;
  const halfH = (a.height + b.height) / 2;
  // gap = clear space between the boxes; negative means the projections overlap.
  const gapX = Math.abs(dx) - halfW;
  const gapY = Math.abs(dy) - halfH;

  // Overlapping cards are the common failure case: centre-based routing then
  // picks a side that is buried under the other card. Measure penetration on
  // each axis and route out of the shallower overlap instead.
  if (gapX < 0 && gapY < 0) {
    const pressureX = -gapX / Math.max(1, Math.min(a.width, b.width));
    const pressureY = -gapY / Math.max(1, Math.min(a.height, b.height));
    const horizontal = pressureX <= pressureY;
    if (horizontal) {
      return dx >= 0 ? { source: "right", target: "left" } : { source: "left", target: "right" };
    }
    return dy >= 0 ? { source: "bottom", target: "top" } : { source: "top", target: "bottom" };
  }

  // Otherwise the axis with the larger clear gap is the natural link axis.
  // On an exact tie, prefer the axis with the bigger centre separation.
  const horizontal = gapX > gapY || (gapX === gapY && Math.abs(dx) >= Math.abs(dy));
  if (horizontal) {
    return dx >= 0 ? { source: "right", target: "left" } : { source: "left", target: "right" };
  }
  return dy >= 0 ? { source: "bottom", target: "top" } : { source: "top", target: "bottom" };
}

/** Re-routes every edge to its best handles given current node positions. */
export function applySmartHandles(edges: Edge[], nodes: Node[]): Edge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return edges.map((e) => {
    const s = byId.get(e.source);
    const t = byId.get(e.target);
    if (!s || !t || (e.data as Record<string, unknown> | undefined)?.pinnedHandles) return e;
    const sides = bestSides(s, t);
    const sourceHandle = `${sides.source}-source`;
    const targetHandle = `${sides.target}-target`;
    if (e.sourceHandle === sourceHandle && e.targetHandle === targetHandle) return e;
    return { ...e, sourceHandle, targetHandle };
  });
}
