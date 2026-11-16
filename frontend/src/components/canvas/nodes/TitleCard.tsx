import { memo, useEffect, useState } from "react";
import { NodeProps } from "@xyflow/react";
import { cn } from "@/lib/utils";
import { cardTypographyVars, cardFontBoostVars } from "@/lib/cardFonts";

export interface TitleCardData {
  title: string;
  subtitle?: string;
  align?: "left" | "center";
  headingFont?: string;
  bodyFont?: string;
  cardFont?: string;
  onUpdate?: (data: Partial<TitleCardData>) => void;
}

/** A board or section title. It is not part of the graph. */
function TitleCardComponent({ data, selected }: NodeProps) {
  const card = data as unknown as TitleCardData;
  // Legacy board titles keep the script face unless a font was chosen later.
  const typographyVars = cardTypographyVars(card.headingFont || card.cardFont || "script", card.bodyFont);
  const fontBoostVars = cardFontBoostVars(card.headingFont || card.cardFont || "script", card.bodyFont);
  const headingStyle = { fontFamily: "var(--card-heading-font)" };
  const bodyStyle = { fontFamily: "var(--card-body-font)" };
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(card.title || "Untitled board");
  const [subtitle, setSubtitle] = useState(card.subtitle || "");

  useEffect(() => setTitle(card.title || "Untitled board"), [card.title]);
  useEffect(() => setSubtitle(card.subtitle || ""), [card.subtitle]);

  const save = () => {
    setEditing(false);
    card.onUpdate?.({
      title: title.trim() || "Untitled board",
      subtitle: subtitle.trim() || undefined,
    });
  };

  return (
    <div
      className={cn(
        "drag-handle min-w-[280px] max-w-[680px] cursor-grab select-none rounded-md px-3 py-2 transition-shadow active:cursor-grabbing",
        selected && "ring-2 ring-foreground/15",
        card.align === "center" && "text-center",
      )}
      style={{ ...typographyVars, ...fontBoostVars }}
    >
      {editing ? (
        <div className="space-y-1">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") { setTitle(card.title); setSubtitle(card.subtitle || ""); setEditing(false); }
            }}
            autoFocus
            className="nodrag nopan w-full select-text bg-transparent text-[length:calc(42px*var(--card-text-scale,1)*var(--card-heading-boost,1))] leading-[1.05] outline-none"
            style={headingStyle}
            placeholder="Board title"
          />
          <input
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") { setTitle(card.title); setSubtitle(card.subtitle || ""); setEditing(false); }
            }}
            className="nodrag nopan w-full select-text bg-transparent text-[length:calc(13px*var(--card-text-scale,1)*var(--card-body-boost,1))] text-muted-foreground outline-none"
            style={bodyStyle}
            placeholder="Optional subtitle"
          />
        </div>
      ) : (
        <div onDoubleClick={() => setEditing(true)} className="cursor-text">
          <h1 className="text-[length:calc(42px*var(--card-text-scale,1)*var(--card-heading-boost,1))] leading-[1.05] text-foreground" style={headingStyle}>
            {card.title || "Untitled board"}
          </h1>
          {card.subtitle && (
            <p className="mt-1 text-[length:calc(13px*var(--card-text-scale,1)*var(--card-body-boost,1))] leading-relaxed text-muted-foreground" style={bodyStyle}>{card.subtitle}</p>
          )}
        </div>
      )}
    </div>
  );
}

export const TitleCard = memo(TitleCardComponent);
