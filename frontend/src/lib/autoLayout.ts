import dagre from "@dagrejs/dagre";
import type { Edge, Node } from "@xyflow/react";
import { nodeSize } from "./nodeMetrics";

export type AutoLayoutDirection = "TB" | "LR";

export interface AutoLayoutOptions {
  direction?: AutoLayoutDirection;
  nodeSep?: number;
  rankSep?: number;
  edgeSep?: number;
  marginX?: number;
  marginY?: number;
  /** Fallback size when a node has not been measured yet. */
  defaultNodeSize?: { width: number; height: number };
}

const DEFAULTS: Required<AutoLayoutOptions> = {
  direction: "TB",
  nodeSep: 70,
  rankSep: 120,
  edgeSep: 40,
  marginX: 0,
  marginY: 0,
  defaultNodeSize: { width: 340, height: 230 },
};

/**
 * Tall and wide cards need a little more room than the base separation. The
 * bonus grows with the excess size above a threshold and caps out so a single
 * oversized card cannot spread the whole board thin.
 */
function extraGap(size: number, threshold: number, factor: number, cap: number): number {
  return Math.min(cap, Math.max(0, size - threshold) * factor);
}


/**
 * Deterministic hierarchical layout for flowcharts.
 *
 * Dagre positions nodes by their centre; React Flow expects a top-left corner,
 * so every position is converted before it is returned. A graph without edges
 * falls back to a grid so cards still never sit on top of each other.
 */
export function autoLayoutNodes(
  nodes: Node[],
  edges: Edge[],
  opts: AutoLayoutOptions = {}
): Node[] {
  const options = { ...DEFAULTS, ...opts };
  const sizes = new Map(nodes.map((node) => [node.id, nodeSize(node)]));

  if (nodes.length === 0) return nodes;

  if (edges.length === 0) {
    const columns = Math.max(1, Math.min(4, Math.ceil(Math.sqrt(nodes.length))));
    return nodes.map((node, index) => {
      const { width, height } = sizes.get(node.id) ?? options.defaultNodeSize;
      return {
        ...node,
        position: {
          x: options.marginX + (index % columns) * (width + options.nodeSep),
          y: options.marginY + Math.floor(index / columns) * (height + options.rankSep),
        },
      };
    });
  }

  const widest = Math.max(...Array.from(sizes.values()).map((size) => size.width));
  const tallest = Math.max(...Array.from(sizes.values()).map((size) => size.height));
  // In TB the cross axis is horizontal, in LR it is vertical. Tall cards packed
  // side by side need more cross-axis room; width matters much less there.
  const crossBonus = options.direction === "LR"
    ? extraGap(tallest, 360, 0.16, 160)
    : extraGap(widest, 620, 0.12, 80);

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: options.direction,
    nodesep: options.nodeSep + crossBonus,
    ranksep: options.rankSep,
    edgesep: options.edgeSep,
    marginx: options.marginX,
    marginy: options.marginY,
  });

  nodes.forEach((node) => {
    const { width, height } = sizes.get(node.id) ?? options.defaultNodeSize;
    graph.setNode(node.id, { width, height });
  });

  edges.forEach((edge) => {
    if (!edge.source || !edge.target || edge.source === edge.target) return;
    if (!graph.hasNode(edge.source) || !graph.hasNode(edge.target)) return;
    graph.setEdge(edge.source, edge.target);
  });

  dagre.layout(graph);

  // Dagre uses one global rank gap. Tall ranks still deserve extra distance, so
  // measure each rank and push every following rank further down (or right).
  const rankById = new Map<string, number>();
  const rankSizes = new Map<number, { width: number; height: number }>();
  nodes.forEach((node) => {
    const positioned = graph.node(node.id) as { rank?: number } | undefined;
    const rank = typeof positioned?.rank === "number" ? positioned.rank : 0;
    rankById.set(node.id, rank);
    const size = sizes.get(node.id) ?? options.defaultNodeSize;
    const current = rankSizes.get(rank) ?? { width: 0, height: 0 };
    rankSizes.set(rank, {
      width: Math.max(current.width, size.width),
      height: Math.max(current.height, size.height),
    });
  });

  const rankShift = new Map<number, number>();
  const ranks = Array.from(rankSizes.keys()).sort((a, b) => a - b);
  let shift = 0;
  ranks.forEach((rank, index) => {
    if (index === 0) return;
    const previous = rankSizes.get(ranks[index - 1]);
    const current = rankSizes.get(rank);
    if (!previous || !current) return;
    shift += options.direction === "LR"
      ? extraGap(Math.max(previous.width, current.width), 560, 0.16, 160)
      : extraGap(Math.max(previous.height, current.height), 360, 0.16, 160);
    rankShift.set(rank, shift);
  });

  return nodes.map((node) => {
    const positioned = graph.node(node.id);
    if (!positioned) return node;
    const { width, height } = sizes.get(node.id) ?? options.defaultNodeSize;
    const extra = rankShift.get(rankById.get(node.id) ?? 0) ?? 0;
    return {
      ...node,
      position: {
        x: positioned.x - width / 2 + (options.direction === "LR" ? extra : 0),
        y: positioned.y - height / 2 + (options.direction === "TB" ? extra : 0),
      },
    };
  });
}
