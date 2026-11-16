import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Node } from "@xyflow/react";
import { Copy, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CARD_FONTS } from "@/lib/cardFonts";
import { CARD_TEXT_SCALES, DEFAULT_CARD_TEXT_SCALE, DEFAULT_STICKY_TEXT_SCALE, normaliseCardTextScale } from "@/lib/cardTextScale";
import { STICKY_COLORS } from "@/lib/stickyColors";
import { TEXT_LEVELS } from "@/lib/textLevels";

export const CARD_COLORS = [
  { id: "green", className: "bg-topic-green" },
  { id: "blue", className: "bg-topic-blue" },
  { id: "purple", className: "bg-topic-purple" },
  { id: "orange", className: "bg-topic-orange" },
  { id: "pink", className: "bg-topic-pink" },
  { id: "mint", className: "bg-topic-mint" },
  { id: "coral", className: "bg-topic-coral" },
  { id: "yellow", className: "bg-topic-yellow" },
  { id: "red", className: "bg-red-500" },
  { id: "gray", className: "bg-gray-400" },
];

const TEXT_COLORS = [
  { id: "", label: "Default", color: "" },
  { id: "muted", label: "Muted", color: "hsl(var(--muted-foreground))" },
  { id: "green", label: "Green", color: "#3E9B62" },
  { id: "blue", label: "Blue", color: "#4C82C8" },
  { id: "purple", label: "Purple", color: "#8067C8" },
  { id: "orange", label: "Orange", color: "#D07A36" },
  { id: "yellow", label: "Gold", color: "#B8952B" },
  { id: "red", label: "Red", color: "#C85555" },
];

const TEXT_VARIANTS = [
  { id: "plain", label: "Plain" },
  { id: "quote", label: "Quote" },
  { id: "label", label: "Label" },
];

interface NodeContextMenuProps {
  node: Node;
  x: number;
  y: number;
  onClose: () => void;
  onUpdate: (data: Record<string, unknown>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  /** True when the right-click landed on the group title inside the frame. */
  areaLabel?: boolean;
  /** Text scale the card currently inherits from Settings. */
  defaultTextScale?: number;
}

/** The subset of card data the menu reads. Unknown extras are ignored. */
interface MenuNodeData {
  label?: string;
  title?: string;
  text?: string;
  color?: string;
  cardStyle?: string;
  canvasMode?: string;
  alwaysExpanded?: boolean;
  expanded?: boolean;
  keepExpanded?: boolean;
  imageUrl?: string;
  imageHidden?: boolean;
  textScale?: number;
  bodyFont?: string;
  headingFont?: string;
  cardFont?: string;
  font?: string;
  level?: string;
  variant?: string;
  align?: string;
  content?: string;
  [key: string]: unknown;
}

function Label({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">{children}</p>;
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded border px-1.5 py-1 text-[10px] transition-colors",
        active
          ? "border-foreground/45 bg-muted/70 text-foreground"
          : "border-border/50 text-foreground/65 hover:bg-muted/50",
      )}
    >
      {children}
    </button>
  );
}

export function NodeContextMenu({ node, x, y, onClose, onUpdate, onDelete, onDuplicate, areaLabel, defaultTextScale }: NodeContextMenuProps) {
  const data = node.data as MenuNodeData;
  const panelRef = useRef<HTMLDivElement>(null);
  const [groupName, setGroupName] = useState(data.label || "Group 1");
  const sticky = node.type === "concept" && data.cardStyle === "sticky";
  const isCard = node.type === "concept" || node.type === "content";
  const isDocument = node.type === "documentCard";
  const isText = node.type === "text";
  const isTitle = node.type === "title";
  const isArea = node.type === "area";
  const isConvergeCard = (isCard || isDocument) && data.canvasMode === "knowledge" && !data.alwaysExpanded;
  // Cards without their own override inherit the Settings scale; sticky notes
  // with no explicit choice use their own large default.
  const inheritedScale = Number(defaultTextScale ?? DEFAULT_CARD_TEXT_SCALE);
  const currentScale = normaliseCardTextScale(
    typeof data.textScale === "number"
      ? data.textScale
      : sticky
        ? DEFAULT_STICKY_TEXT_SCALE
        : inheritedScale,
  );
  // Measure the panel after it mounts so a right-click near any edge opens
  // fully inside the viewport instead of running off the bottom/right.
  const clamp = (value: number, size: number, viewport: number) =>
    Math.max(8, Math.min(value, Math.max(8, viewport - size - 8)));
  const [position, setPosition] = useState(() => ({
    left: clamp(x, 256, window.innerWidth),
    top: clamp(y, 460, window.innerHeight),
  }));
  const groupText: Record<string, string> = {
    green: "text-topic-green",
    blue: "text-topic-blue",
    purple: "text-topic-purple",
    orange: "text-topic-orange",
    pink: "text-topic-pink",
    mint: "text-topic-mint",
    coral: "text-topic-coral",
    yellow: "text-topic-yellow",
    red: "text-red-500",
    gray: "text-muted-foreground",
  };

  useEffect(() => {
    setGroupName(data.label || "Group 1");
  }, [data.label, node.id]);

  const saveGroupName = () => {
    const next = groupName.trim();
    if (next && next !== data.label) onUpdate({ label: next });
  };

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as globalThis.Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onPointer), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const nextLeft = clamp(x, rect.width, window.innerWidth);
    const nextTop = clamp(y, rect.height, window.innerHeight);
    setPosition((current) =>
      current.left === nextLeft && current.top === nextTop ? current : { left: nextLeft, top: nextTop },
    );
  }, [x, y, node.id]);

  const title = data.title || data.label || data.text || (sticky ? "Sticky note" : isText ? "Text" : "Card");

  const fontChoices = (part: "heading" | "body", current: string) => (
    <div className="grid grid-cols-3 gap-1">
      {CARD_FONTS.map((font) => (
        <Chip
          key={font.id}
          active={current === font.id}
          onClick={() => onUpdate({ [part === "heading" ? "headingFont" : "bodyFont"]: font.id })}
        >
          <span className={font.className}>{font.label}</span>
        </Chip>
      ))}
    </div>
  );

  return createPortal(
    <div
      ref={panelRef}
      className="fixed z-[100] flex w-[256px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-lg border border-border/80 bg-background/95 shadow-2xl backdrop-blur-xl"
      style={{
        left: position.left,
        top: position.top,
        maxHeight: `calc(100dvh - ${Math.max(8, position.top)}px - 8px)`,
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex shrink-0 items-center gap-0.5 border-b border-border/60 px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[10.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          {title}
        </span>
        <button onClick={() => { onDuplicate(); onClose(); }} className="rounded p-1 text-muted-foreground hover:bg-muted/60 hover:text-foreground" title="Duplicate" aria-label="Duplicate">
          <Copy className="h-3 w-3" />
        </button>
        <button onClick={() => { onDelete(); onClose(); }} className="rounded p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Delete" aria-label="Delete">
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      <div className="menu-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">

      {isArea && areaLabel && (
        <div className="border-b border-border/60 p-3">
          <Label>Group name</Label>
          <input
            value={groupName}
            onChange={(event) => setGroupName(event.target.value)}
            onBlur={saveGroupName}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); saveGroupName(); }
              if (event.key === "Escape") { setGroupName(data.label || "Group 1"); onClose(); }
            }}
            autoFocus
            className={cn(
              "w-full rounded-[7px] border border-border/60 bg-background px-2.5 py-1.5 font-display text-[20px] italic outline-none focus:border-foreground/25",
              groupText[data.color ?? ""] || "text-topic-green",
            )}
            placeholder="Group name…"
          />
          <p className="mt-1.5 text-[9.5px] text-muted-foreground/60">Shown inside the region · double-click the title to rename</p>
        </div>
      )}

      {sticky && (
        <div className="border-b border-border/60 p-3">
          <Label>Colour</Label>
          <div className="grid grid-cols-8 gap-1.5">
            {STICKY_COLORS.map((color) => (
              <button
                key={color.id}
                onClick={() => onUpdate({ color: color.id })}
                className={cn(
                  "h-6 w-6 rounded-[3px] ring-offset-2 ring-offset-background transition-transform hover:scale-110",
                  data.color === color.id && "ring-2 ring-foreground/50",
                )}
                style={{ backgroundColor: color.bg, border: `1px solid ${color.border}` }}
                title={color.label}
                aria-label={color.label}
              />
            ))}
          </div>
        </div>
      )}

      {(isCard || isArea || isDocument) && !sticky && (
        <div className="border-b border-border/60 p-3">
          <Label>Colour</Label>
          <div className="grid grid-cols-10 gap-1">
            {CARD_COLORS.map((color) => (
              <button
                key={color.id}
                onClick={() => onUpdate({ color: color.id })}
                className={cn(
                  "h-[18px] w-[18px] rounded-full ring-offset-2 ring-offset-background transition-transform hover:scale-110",
                  color.className,
                  data.color === color.id && "ring-2 ring-foreground/60",
                )}
                aria-label={`Set colour ${color.id}`}
              />
            ))}
          </div>
        </div>
      )}

      {isText && (
        <div className="border-b border-border/60 p-3">
          <Label>Colour</Label>
          <div className="grid grid-cols-8 gap-1.5">
            {TEXT_COLORS.map((color) => (
              <button
                key={color.id || "default"}
                onClick={() => onUpdate({ color: color.color || undefined })}
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full border border-border/60 text-[9px] text-muted-foreground ring-offset-2 ring-offset-background",
                  (data.color || "") === color.color && "ring-2 ring-foreground/50",
                )}
                style={color.color ? { backgroundColor: color.color } : undefined}
                title={color.label}
                aria-label={color.label}
              >
                {!color.color && "A"}
              </button>
            ))}
          </div>
        </div>
      )}

      {sticky && (
        <>
          <div className="border-b border-border/60 p-3">
            <Label>Font</Label>
            {fontChoices("body", data.bodyFont || "mono")}
          </div>
          <div className="border-b border-border/60 p-3">
            <Label>Text size</Label>
            <div className="grid grid-cols-3 gap-1">
              {CARD_TEXT_SCALES.map((size) => (
                <Chip
                  key={size.value}
                  active={currentScale === size.value}
                  onClick={() => onUpdate({ textScale: size.value })}
                >
                  {size.label}
                </Chip>
              ))}
            </div>
          </div>
        </>
      )}

      {!sticky && (isCard || isDocument) && (
        <>
          <div className="border-b border-border/60 p-3">
            <Label>Heading font</Label>
            {fontChoices("heading", data.headingFont || data.cardFont || "display")}
          </div>
          <div className="border-b border-border/60 p-3">
            <Label>Body font</Label>
            {fontChoices("body", data.bodyFont || "sans")}
          </div>
          <div className="border-b border-border/60 p-3">
            <Label>Text size</Label>
            <div className="grid grid-cols-3 gap-1">
              {CARD_TEXT_SCALES.map((size) => (
                <Chip
                  key={size.value}
                  active={currentScale === size.value}
                  onClick={() => onUpdate({ textScale: size.value })}
                >
                  {size.label}
                </Chip>
              ))}
            </div>
          </div>
        </>
      )}

      {!sticky && (isText || isTitle) && (
        <div className="border-b border-border/60 p-3">
          <Label>Font</Label>
          {fontChoices("heading", data.headingFont || data.font || data.cardFont || "display")}
        </div>
      )}

      {isText && (
        <>
          <div className="border-b border-border/60 p-3">
            <Label>Size</Label>
            <div className="grid grid-cols-4 gap-1">
              {TEXT_LEVELS.map((level) => (
                <Chip key={level.id} active={(data.level || "h1") === level.id} onClick={() => onUpdate({ level: level.id })}>
                  {level.short}
                </Chip>
              ))}
            </div>
          </div>
          <div className="border-b border-border/60 p-3">
            <Label>Style</Label>
            <div className="grid grid-cols-3 gap-1">
              {TEXT_VARIANTS.map((variant) => (
                <Chip key={variant.id} active={(data.variant || "plain") === variant.id} onClick={() => onUpdate({ variant: variant.id })}>
                  {variant.label}
                </Chip>
              ))}
            </div>
          </div>
        </>
      )}

      {isTitle && (
        <div className="border-b border-border/60 p-3">
          <Label>Alignment</Label>
          <div className="grid grid-cols-2 gap-1">
            <Chip active={(data.align || "left") === "left"} onClick={() => onUpdate({ align: "left" })}>Left</Chip>
            <Chip active={data.align === "center"} onClick={() => onUpdate({ align: "center" })}>Center</Chip>
          </div>
        </div>
      )}

      {(isCard || isDocument) && !data.alwaysExpanded && (isConvergeCard || !!(data.content?.length > 300 || data.imageUrl)) && (
        <div className="border-b border-border/60 p-3">
          <Label>Layout</Label>
          <button
            type="button"
            onClick={() => onUpdate({ expanded: !data.expanded })}
            className={cn(
              "flex w-full items-center justify-between rounded-[8px] border px-2.5 py-1.5 text-[10.5px] transition-colors",
              data.expanded
                ? "border-foreground/30 bg-muted/60 text-foreground"
                : "border-border/60 text-foreground/65 hover:bg-muted/50",
            )}
          >
            <span>Expand card</span>
            <span className="text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground">
              {data.expanded ? "On" : "Off"}
            </span>
          </button>
        </div>
      )}

      {isConvergeCard && (
        <div className="border-b border-border/60 p-3">
          <Label>Converge</Label>
          <button
            type="button"
            onClick={() => onUpdate({ keepExpanded: !data.keepExpanded })}
            className={cn(
              "flex w-full items-center justify-between rounded-[8px] border px-2.5 py-1.5 text-[10.5px] transition-colors",
              data.keepExpanded
                ? "border-foreground/30 bg-muted/60 text-foreground"
                : "border-border/60 text-foreground/65 hover:bg-muted/50",
            )}
          >
            <span>Keep open</span>
            <span className="text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground">
              {data.keepExpanded ? "On" : "Off"}
            </span>
          </button>
          <p className="mt-1.5 text-[9.5px] leading-snug text-muted-foreground/60">
            On: stays expanded when you click another card. Off: only one card is open at a time.
          </p>
        </div>
      )}

      {(isCard || isDocument) && data.imageUrl && (
        <div className="p-3">
          <button
            type="button"
            onClick={() => onUpdate({ imageHidden: !data.imageHidden })}
            className={cn(
              "flex w-full items-center justify-between rounded-[8px] border px-2.5 py-1.5 text-[10.5px] transition-colors",
              data.imageHidden
                ? "border-border/60 text-foreground/65 hover:bg-muted/50"
                : "border-foreground/30 bg-muted/60 text-foreground",
            )}
          >
            <span>Picture</span>
            <span className="text-[9.5px] uppercase tracking-[0.12em] text-muted-foreground">
              {data.imageHidden ? "Off" : "On"}
            </span>
          </button>
        </div>
      )}
      </div>
    </div>,
    document.body,
  );
}
