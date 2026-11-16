import { memo, useState, useRef, useCallback } from "react";
import { NodeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { NodeHandles } from "./NodeHandles";

export interface ImageNodeData {
  src: string;
  alt?: string;
  naturalWidth?: number;
  naturalHeight?: number;
  onUpdate?: (data: Partial<ImageNodeData>) => void;
  onDelete?: () => void;
}

/** Starting width only - the height always comes from the file itself, so a
    pasted picture keeps its own aspect ratio at every size. */
const DEFAULT_WIDTH = 320;
const INITIAL_MAX_WIDTH = 520;
const MIN_WIDTH = 80;
const MAX_WIDTH = 1600;

function ImageNodeComponent({ data, selected }: NodeProps) {
  const imgData = data as unknown as ImageNodeData;
  const [width, setWidth] = useState(() =>
    Math.min(Math.max(imgData.naturalWidth || DEFAULT_WIDTH, MIN_WIDTH), INITIAL_MAX_WIDTH),
  );
  const isResizing = useRef(false);

  const handleResizeStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      isResizing.current = true;
      const startX = e.clientX;
      const startWidth = width;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        if (!isResizing.current) return;
        const next = Math.min(
          MAX_WIDTH,
          Math.max(MIN_WIDTH, startWidth + (moveEvent.clientX - startX)),
        );
        setWidth(next);
      };

      const handlePointerUp = () => {
        isResizing.current = false;
        document.removeEventListener("pointermove", handlePointerMove);
        document.removeEventListener("pointerup", handlePointerUp);
      };

      document.addEventListener("pointermove", handlePointerMove);
      document.addEventListener("pointerup", handlePointerUp);
    },
    [width],
  );

  return (
    <div
      className={cn(
        "relative group border-2 border-border/40 rounded-xl overflow-visible bg-card/50 backdrop-blur-sm transition-all",
        selected && "ring-2 ring-foreground/25",
      )}
      style={{ width }}
    >
      <NodeHandles />

      <div className="overflow-hidden rounded-xl">
        <img
          src={imgData.src}
          alt={imgData.alt || "Pasted image"}
          className="block h-auto w-full"
          draggable={false}
        />
      </div>

      {/* Delete button */}
      {imgData.onDelete && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            imgData.onDelete?.();
          }}
          className="absolute -top-2 -right-2 z-10 p-1 bg-card border border-border rounded-full shadow-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-destructive/20 hover:text-destructive"
        >
          <X className="w-3 h-3" />
        </button>
      )}

      {/* Resize handle */}
      <div
        className="nodrag resize-handle bottom-0 right-0 z-20"
        onPointerDown={handleResizeStart}
      />
    </div>
  );
}

export const ImageNode = memo(ImageNodeComponent);
