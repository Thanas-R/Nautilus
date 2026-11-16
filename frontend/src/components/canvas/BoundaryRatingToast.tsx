import { useState } from "react";
import { Star, X } from "lucide-react";
import type { LinkRecord, RatingResponse } from "@/lib/api";

interface BoundaryRatingToastProps {
  links: LinkRecord[];
  onRate: (lid: string, rating: number) => Promise<RatingResponse | null>;
  onDismiss: () => void;
}

/** Quick-rate card for the links from a just-created card that the default
 * weights were least confident about (LinkRecord.is_boundary). Those pairs sit
 * closest to the link threshold, so a human opinion on them improves the
 * personalization fastest. Cycles one link at a time; rating or skipping
 * advances. */
export function BoundaryRatingToast({ links, onRate, onDismiss }: BoundaryRatingToastProps) {
  const [index, setIndex] = useState(0);
  const [rating, setRating] = useState(50);
  const [submitting, setSubmitting] = useState(false);

  const current = links[index];
  if (!current) return null;

  const advance = () => {
    if (index + 1 >= links.length) {
      onDismiss();
    } else {
      setIndex(index + 1);
      setRating(50);
    }
  };

  const handleRate = async () => {
    setSubmitting(true);
    const result = await onRate(current.lid, rating);
    setSubmitting(false);
    // Keep the card on screen if the request failed so the rating is not lost.
    if (result) advance();
  };

  return (
    <div
      data-region-ignore
      className="w-[320px] rounded-xl border border-border/60 bg-background/95 p-3.5 shadow-2xl backdrop-blur-xl"
    >
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-foreground">
          <Star className="h-3.5 w-3.5 text-foreground/70" strokeWidth={1.75} />
          How related are these cards?
        </div>
        <button
          onClick={onDismiss}
          className="rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="mb-3 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
        {current.short_label || "A link the model was unsure about"}
      </p>

      <div className="mb-1.5 flex items-center gap-2">
        <span className="w-7 text-[10px] text-muted-foreground">Not</span>
        <input
          type="range"
          min={0}
          max={100}
          value={rating}
          onChange={(event) => setRating(Number(event.target.value))}
          className="h-1.5 flex-1 cursor-pointer"
          style={{ accentColor: "hsl(var(--foreground))" }}
          aria-label="Relatedness"
        />
        <span className="w-9 text-right text-[10px] text-muted-foreground">Very</span>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-[11px] tabular-nums text-muted-foreground">
          {links.length > 1 ? `${index + 1} of ${links.length} · ${rating}` : rating}
        </span>
        <div className="flex gap-1.5">
          <button
            onClick={advance}
            className="rounded-md px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            Skip
          </button>
          <button
            onClick={handleRate}
            disabled={submitting}
            className="rounded-md bg-foreground px-3 py-1 text-[11px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? "Saving" : "Rate"}
          </button>
        </div>
      </div>
    </div>
  );
}
