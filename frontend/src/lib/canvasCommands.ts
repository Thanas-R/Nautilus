/**
 * Commands the command palette (and anything else outside the canvas tree) can
 * hand to the active canvas. Keeping them in one small event contract avoids
 * threading a dozen callbacks through the page and the React Flow provider.
 */
export type CanvasCommand =
  | "add-card"
  | "add-sticky"
  | "add-text"
  | "fit-view"
  | "undo"
  | "redo"
  | "toggle-thinking"
  | "clear";

export const CANVAS_COMMAND_EVENT = "nautilus:canvas-command";

export function runCanvasCommand(command: CanvasCommand) {
  window.dispatchEvent(new CustomEvent(CANVAS_COMMAND_EVENT, { detail: { command } }));
}
