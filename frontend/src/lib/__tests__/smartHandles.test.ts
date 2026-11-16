import { describe, it, expect } from "vitest";
import type { Node } from "@xyflow/react";
import { bestSides } from "../smartHandles";

const n = (id: string, x: number, y: number): Node => ({
  id,
  position: { x, y },
  data: {},
  measured: { width: 300, height: 200 },
});

describe("bestSides", () => {
  it("links a card directly below via bottom -> top", () => {
    expect(bestSides(n("a", 0, 0), n("b", 0, 500))).toEqual({ source: "bottom", target: "top" });
  });
  it("links a card to the right via right -> left", () => {
    expect(bestSides(n("a", 0, 0), n("b", 700, 50))).toEqual({ source: "right", target: "left" });
  });
  it("links a card above via top -> bottom", () => {
    expect(bestSides(n("a", 0, 600), n("b", 40, 0))).toEqual({ source: "top", target: "bottom" });
  });
  it("links a card to the left via left -> right", () => {
    expect(bestSides(n("a", 900, 0), n("b", 0, 0))).toEqual({ source: "left", target: "right" });
  });
});
