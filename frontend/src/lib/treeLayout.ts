import type { Edge, Node } from "@xyflow/react";
import { FALLBACK_NODE_SIZE, nodeSize } from "./nodeMetrics";

/**
 * Tidy tree layout for Converge boards.
 *
 * Converge cards are not a step-by-step flow: each new card links back to the
 * cards it grew out of, which makes the board a tree. This lays that tree out
 * the way it reads - one root at the top, children spread underneath, siblings
 * the same distance apart, parents centred over their subtrees - instead of
 * stacking cards in the order they were generated.
 */

export { nodeSize };

export interface TreeLayoutOptions {
  /** Space between sibling subtrees. */
  horizontalGap?: number;
  /** Space between depth levels. */
  verticalGap?: number;
  /** Top-left corner of the laid-out forest. */
  originX?: number;
  originY?: number;
  /** Space between separate trees on the same board. */
  componentGap?: number;
}

const DEFAULTS: Required<TreeLayoutOptions> = {
  horizontalGap: 110,
  verticalGap: 130,
  originX: 120,
  originY: 120,
  componentGap: 200,
};

/**
 * Tall or very wide cards need more breathing room than the base grid gap.
 * The bonus grows with the excess size above a threshold and stops at a cap so
 * one oversized card cannot spread the whole board thin.
 */
function extraGap(size: number, threshold: number, factor: number, cap: number): number {
  return Math.min(cap, Math.max(0, size - threshold) * factor);
}

/** Undirected adjacency, ignoring self-loops and edges to nodes we don't have. */
function buildAdjacency(nodes: Node[], edges: Edge[]): Map<string, string[]> {
  const adjacency = new Map<string, string[]>();
  nodes.forEach((node) => adjacency.set(node.id, []));
  edges.forEach((edge) => {
    const source = adjacency.get(edge.source);
    const target = adjacency.get(edge.target);
    if (!source || !target || edge.source === edge.target) return;
    if (!source.includes(edge.target)) source.push(edge.target);
    if (!target.includes(edge.source)) target.push(edge.source);
  });
  return adjacency;
}

/** Every node reachable from `start` (one connected component). */
function collectComponent(start: string, adjacency: Map<string, string[]>): string[] {
  const members: string[] = [];
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    members.push(id);
    (adjacency.get(id) ?? []).forEach((neighbour) => {
      if (seen.has(neighbour)) return;
      seen.add(neighbour);
      stack.push(neighbour);
    });
  }
  return members;
}

/**
 * Picks the root of a tree: the card created first. Keeping the seed card on
 * top makes the layout stable across generations - a later card that happens
 * to link to everything never re-roots the board and shuffles every card.
 */
function pickRoot(members: string[], order: Map<string, number>): string {
  return members.reduce((best, id) => ((order.get(id) ?? 0) < (order.get(best) ?? 0) ? id : best), members[0]);
}

interface SpanningTree {
  root: string;
  members: string[];
  children: Map<string, string[]>;
  depth: Map<string, number>;
}

/** Breadth-first spanning tree rooted at `root`. */
function growTree(root: string, adjacency: Map<string, string[]>): SpanningTree {
  const children = new Map<string, string[]>();
  const depth = new Map<string, number>([[root, 0]]);
  const members = [root];
  const queue = [root];

  while (queue.length > 0) {
    const parent = queue.shift() as string;
    const kids: string[] = [];
    (adjacency.get(parent) ?? []).forEach((neighbour) => {
      if (depth.has(neighbour)) return;
      depth.set(neighbour, (depth.get(parent) ?? 0) + 1);
      kids.push(neighbour);
      members.push(neighbour);
      queue.push(neighbour);
    });
    children.set(parent, kids);
  }

  return { root, members, children, depth };
}

/**
 * Re-lays a forest of trees. Nodes keep their data and only positions change,
 * so this is safe to call after every generation.
 */
export function layoutTree(nodes: Node[], edges: Edge[], options: TreeLayoutOptions = {}): Node[] {
  const config = { ...DEFAULTS, ...options };
  if (nodes.length === 0) return nodes;

  const adjacency = buildAdjacency(nodes, edges);
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const sizes = new Map(nodes.map((node) => [node.id, nodeSize(node)]));
  const positions = new Map<string, { x: number; y: number }>();
  const sizeOf = (id: string) => sizes.get(id) ?? FALLBACK_NODE_SIZE;

  const visited = new Set<string>();
  let forestX = config.originX;

  // Every connected component becomes one tree, laid out left to right.
  nodes.forEach((node) => {
    if (visited.has(node.id)) return;

    const tree = growTree(pickRoot(collectComponent(node.id, adjacency), order), adjacency);
    tree.members.forEach((id) => visited.add(id));

    const widest = Math.max(...tree.members.map((id) => sizeOf(id).width));
    const horizontalGap = config.horizontalGap + extraGap(widest, 620, 0.12, 80);

    // Width of the box a node's whole subtree needs.
    const subtreeWidth = new Map<string, number>();
    const measureSubtree = (id: string): number => {
      const kids = tree.children.get(id) ?? [];
      let total = 0;
      kids.forEach((kid, index) => {
        if (index > 0) total += horizontalGap;
        total += measureSubtree(kid);
      });
      const width = Math.max(sizeOf(id).width, total);
      subtreeWidth.set(id, width);
      return width;
    };
    const treeWidth = measureSubtree(tree.root);

    // Parents are centred over the span their children occupy.
    const xById = new Map<string, number>();
    const placeSubtree = (id: string, left: number) => {
      const own = sizeOf(id).width;
      const width = subtreeWidth.get(id) ?? own;
      const kids = tree.children.get(id) ?? [];
      if (kids.length === 0) {
        xById.set(id, left + (width - own) / 2);
        return;
      }
      let cursor = left;
      const centres: number[] = [];
      kids.forEach((kid, index) => {
        if (index > 0) cursor += horizontalGap;
        placeSubtree(kid, cursor);
        centres.push((xById.get(kid) ?? cursor) + sizeOf(kid).width / 2);
        cursor += subtreeWidth.get(kid) ?? 0;
      });
      const centre = (centres[0] + centres[centres.length - 1]) / 2;
      xById.set(id, Math.min(Math.max(centre - own / 2, left), left + Math.max(width - own, 0)));
    };
    placeSubtree(tree.root, forestX);

    // The tallest card at each depth decides how far the next level sits.
    const heightByDepth = new Map<number, number>();
    tree.members.forEach((id) => {
      const level = tree.depth.get(id) ?? 0;
      heightByDepth.set(level, Math.max(heightByDepth.get(level) ?? 0, sizeOf(id).height));
    });
    const yByDepth = new Map<number, number>();
    let cursorY = config.originY;
    Array.from(heightByDepth.keys())
      .sort((a, b) => a - b)
      .forEach((level) => {
        const levelHeight = heightByDepth.get(level) ?? FALLBACK_NODE_SIZE.height;
        yByDepth.set(level, cursorY);
        cursorY += levelHeight + config.verticalGap + extraGap(levelHeight, 360, 0.16, 160);
      });

    tree.members.forEach((id) => {
      positions.set(id, {
        x: Math.round(xById.get(id) ?? forestX),
        y: Math.round(yByDepth.get(tree.depth.get(id) ?? 0) ?? config.originY),
      });
    });

    forestX += treeWidth + config.componentGap;
  });

  return nodes.map((node) => {
    const position = positions.get(node.id);
    return position ? { ...node, position } : node;
  });
}
