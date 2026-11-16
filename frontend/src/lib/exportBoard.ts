import { getNodesBounds, getViewportForBounds, type Node } from "@xyflow/react";

/**
 * Raster helpers shared by "Export PNG" and the full-screen capture.
 *
 * The hard parts of a faithful PNG export are not the screenshot call itself:
 *
 *  1. Images. A cross-origin <img> taints the export canvas, and
 *     html-to-image's own fetch can silently fail, leaving blank slots. Every
 *     picture is therefore read once, turned into a data URL, and put back
 *     before the capture. The originals are restored afterwards.
 *  2. Layout noise. Handles, resize grips, copy buttons, hover affordances and
 *     selection rings are editor chrome, not board content, so they are
 *     filtered out of the clone.
 *  3. Size. A large board at 2x DPR can exceed the browser's canvas limit and
 *     the whole export fails with no useful error. The pixel budget is capped
 *     and the capture is retried at a lower ratio instead of giving up.
 */

const MAX_PIXELS = 34_000_000;
const MAX_IMAGE_BYTES = 8_000_000;
const IMAGE_TIMEOUT = 8_000;

/** html-to-image is only needed when something is actually exported. */
type ToPng = typeof import("html-to-image")["toPng"];
let toPngPromise: Promise<ToPng> | null = null;

function loadToPng(): Promise<ToPng> {
  toPngPromise ??= import("html-to-image").then((module) => module.toPng);
  return toPngPromise;
}

/** A 1x1 transparent GIF: keeps the slot without any external reference. */
const BLANK_PIXEL =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read image"));
    reader.readAsDataURL(blob);
  });
}

/** Fetch a picture and return it as a data URL, or null when it cannot be read. */
async function toDataUrl(src: string): Promise<string | null> {
  if (src.startsWith("data:")) return src;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT);
  try {
    const response = await fetch(src, {
      mode: "cors",
      credentials: "omit",
      cache: "force-cache",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const type = response.headers.get("content-type") ?? "";
    if (type && !type.startsWith("image/")) return null;
    const blob = await response.blob();
    if (!blob.size || blob.size > MAX_IMAGE_BYTES) return null;
    return await blobToDataUrl(blob);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Swap every remote <img> under `root` for an inline copy. Returns a function
 * that puts the original sources back.
 *
 * A picture that cannot be read is replaced by a blank pixel for the capture.
 * Browsers refuse to render an SVG image that still points at an unloadable
 * URL (even when the element is hidden), and html-to-image surfaces that only
 * as a bare `Event`, so one dead link used to abort the entire export. The
 * original source and srcset are restored immediately afterwards.
 */
async function inlineImages(root: HTMLElement): Promise<() => void> {
  const images = Array.from(root.querySelectorAll("img"));
  const restorers: Array<() => void> = [];

  await Promise.all(
    images.map(async (image) => {
      const original = image.getAttribute("src");
      if (!original || original.startsWith("data:")) return;

      const inline = await toDataUrl(original);
      if (!inline) {
        const srcset = image.getAttribute("srcset");
        image.removeAttribute("srcset");
        image.setAttribute("src", BLANK_PIXEL);
        restorers.push(() => {
          if (srcset !== null) image.setAttribute("srcset", srcset);
          image.setAttribute("src", original);
        });
        return;
      }

      restorers.push(() => image.setAttribute("src", original));
      image.setAttribute("src", inline);
      try {
        await image.decode();
      } catch {
        // decode() rejects for a broken picture; the data URL is still there.
      }
    }),
  );

  return () => restorers.forEach((restore) => restore());
}

/** The nearest painted background, so exports are never transparent. */
function backgroundColorOf(element: HTMLElement | null): string {
  let node: HTMLElement | null = element;
  while (node) {
    const color = getComputedStyle(node).backgroundColor;
    if (color && color !== "transparent" && !/rgba\([^)]*,\s*0\)/.test(color)) return color;
    node = node.parentElement;
  }
  return getComputedStyle(document.documentElement).backgroundColor || "#ffffff";
}

export function downloadFileName(prefix: string, extension = "png") {
  const stamp = new Date().toISOString().slice(0, 10);
  return `${prefix}-${stamp}.${extension}`;
}

/** Turn the renderer's data URL into a Blob so big boards do not have to be
 *  downloaded through a multi-megabyte `href`, which browsers may refuse. */
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const head = comma === -1 ? "" : dataUrl.slice(0, comma);
  const body = comma === -1 ? dataUrl : dataUrl.slice(comma + 1);
  const type = /data:([^;,]+)/.exec(head)?.[1] ?? "image/png";
  if (!head.includes(";base64")) {
    return new Blob([decodeURIComponent(body)], { type });
  }
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type });
}

function download(dataUrl: string, fileName: string) {
  const objectUrl = URL.createObjectURL(dataUrlToBlob(dataUrl));
  const link = document.createElement("a");
  link.download = fileName;
  link.href = objectUrl;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking immediately can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

type RenderOptions = {
  width: number;
  height: number;
  pixelRatio: number;
  backgroundColor: string;
  style: Record<string, string>;
};

/** Editor chrome that should never appear in a capture. */
function isEditorChrome(node: Node_): boolean {
  if (!(node instanceof HTMLElement)) return false;
  if (node.dataset.exportIgnore) return true;
  const className = typeof node.className === "string" ? node.className : "";
  return (
    className.includes("react-flow__handle") ||
    className.includes("resize-handle") ||
    className.includes("react-flow__edge-interaction") ||
    className.includes("react-flow__selection") ||
    className.includes("react-flow__nodesselection") ||
    className.includes("react-flow__minimap")
  );
}

type Node_ = globalThis.Node;

async function renderPng(element: HTMLElement, base: RenderOptions): Promise<string> {
  const ratios = Array.from(
    new Set([
      Math.max(1, Math.min(3, base.pixelRatio)),
      Math.max(1, Math.min(2, base.pixelRatio)),
      1,
    ]),
  ).filter((ratio) => ratio <= Math.max(1, Math.sqrt(MAX_PIXELS / (base.width * base.height)) || 1));

  const restoreImages = await inlineImages(element);
  document.documentElement.classList.add("is-exporting");
  let dataUrl = "";
  let lastError: unknown = null;

  try {
    if (document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
    const toPng = await loadToPng();

    for (const pixelRatio of ratios.length ? ratios : [1]) {
      // Embedding the web fonts keeps headings in their real family, but a
      // cross-origin stylesheet without CORS makes html-to-image throw before
      // it renders anything. Retry the same size without font embedding
      // instead of failing the whole export.
      for (const skipFonts of [false, true]) {
        try {
          dataUrl = await toPng(element, {
            ...base,
            pixelRatio,
            cacheBust: false,
            skipFonts,
            filter: (node) => !isEditorChrome(node),
          });
          if (dataUrl && dataUrl !== "data:,") return dataUrl;
          lastError = new Error("The renderer returned an empty image");
        } catch (error) {
          lastError = error;
          if (skipFonts) {
            console.warn(`PNG capture failed at ${pixelRatio}x, retrying…`, error);
          }
        }
        if (dataUrl && dataUrl !== "data:,") break;
      }
    }
    if (dataUrl && dataUrl !== "data:,") return dataUrl;
    // html-to-image rejects with a bare DOM Event for an unrenderable clone,
    // which would otherwise surface as "[object Event]" in a toast.
    console.warn("PNG capture failed:", lastError);
    throw new Error(
      "Could not render this view as a picture. Reload the page and try again - a picture that fails to load can block the capture.",
    );
  } finally {
    document.documentElement.classList.remove("is-exporting");
    restoreImages();
  }
}

/**
 * Export the board: fit every card (and the group titles above them) into one
 * PNG, regardless of the current pan or zoom.
 */
export async function exportBoard(options: {
  nodes: Node[];
  flowRoot: HTMLElement | null;
  fileName?: string;
}): Promise<void> {
  const { nodes, flowRoot } = options;
  const viewport = flowRoot?.querySelector<HTMLElement>(".react-flow__viewport")
    ?? document.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) throw new Error("The board is not ready to export yet");

  const nodeBounds = getNodesBounds(nodes);
  // Group titles sit above the top edge of an area frame; include headroom so
  // the exported picture does not clip the name of a group.
  const bounds = nodes.some((node) => node.type === "area")
    ? { ...nodeBounds, y: nodeBounds.y - 52, height: nodeBounds.height + 52 }
    : nodeBounds;

  const padding = 80;
  const width = Math.min(6000, Math.max(900, Math.ceil(bounds.width + padding * 2)));
  const height = Math.min(6000, Math.max(600, Math.ceil(bounds.height + padding * 2)));
  const transform = getViewportForBounds(bounds, width, height, 0.05, 2, 0);
  const surface = flowRoot?.querySelector<HTMLElement>(".react-flow__pane") ?? flowRoot;

  const dataUrl = await renderPng(viewport, {
    width,
    height,
    pixelRatio: 2,
    backgroundColor: backgroundColorOf(surface),
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.zoom})`,
    },
  });

  download(dataUrl, options.fileName ?? downloadFileName("nautilus-board"));
}

/** Capture an element at its natural size, in CSS pixels. */
export async function captureElement(
  element: HTMLElement,
  options: { fileName: string; pixelRatio?: number; padding?: number },
): Promise<void> {
  const padding = options.padding ?? 0;
  const width = Math.max(1, Math.ceil(element.clientWidth || element.scrollWidth)) + padding * 2;
  const height = Math.max(1, Math.ceil(element.clientHeight || element.scrollHeight)) + padding * 2;

  const dataUrl = await renderPng(element, {
    width,
    height,
    pixelRatio: options.pixelRatio ?? 2,
    backgroundColor: backgroundColorOf(element),
    style: padding
      ? { padding: `${padding}px`, margin: "0", boxSizing: "border-box" }
      : { margin: "0" },
  });

  download(dataUrl, options.fileName);
}

/**
 * Capture the whole app exactly as it looks: canvas, cards, sidebar, toolbars
 * and the page background. Used by PrtScr and the Settings button.
 */
export async function captureScreen(shell: HTMLElement | null): Promise<void> {
  const target =
    shell ??
    document.querySelector<HTMLElement>("[data-app-shell]") ??
    document.body;
  await captureElement(target, {
    fileName: downloadFileName("nautilus-screen"),
    pixelRatio: 2,
  });
}
