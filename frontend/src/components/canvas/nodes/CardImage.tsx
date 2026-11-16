import { memo, useEffect, useState } from "react";
import { ExternalLink, ImageOff, Maximize2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { imageCandidates } from "@/lib/imageUrl";

/**
 * Inline image for a card, with a full-size preview. Every remote picture is
 * tried through the backend proxy first and the original URL second, so one
 * failed host never leaves a permanently blank card. Images are not
 * lazy-loaded: React Flow's transformed canvas can keep IntersectionObserver
 * from firing.
 */
const paintedCardImages = new Set<string>();

export const CardImage = memo(function CardImage({ src, alt, limited = false }: { src?: string; alt: string; limited?: boolean }) {
  const candidates = imageCandidates(src);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(() => candidates.some((url) => paintedCardImages.has(url)));
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const currentSrc = candidates[attempt];

  useEffect(() => {
    setAttempt(0);
    setFailed(false);
    setLoaded(candidates.some((url) => paintedCardImages.has(url)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  if (!currentSrc) return null;

  const nextCandidate = () => {
    if (attempt < candidates.length - 1) {
      setLoaded(false);
      setAttempt((value) => value + 1);
      return true;
    }
    return false;
  };

  return (
    <>
      {/* One <img> stays mounted for the whole load. Hiding the wrapper, not
          swapping the element, is what prevents the remount/flicker loop. */}
      <button
        type="button"
        data-card-image
        onClick={(e) => { e.stopPropagation(); if (!failed) setOpen(true); }}
        className={cn(
          "nodrag group/img relative mt-2 block w-full overflow-hidden rounded-md border border-border/40 bg-muted/30",
          (!loaded || failed) && "hidden",
        )}
        aria-label={`Preview image: ${alt}`}
      >
        <img
          key={currentSrc}
          src={currentSrc}
          alt={alt}
          referrerPolicy="no-referrer"
          loading="eager"
          decoding="async"
          onLoad={() => {
            paintedCardImages.add(currentSrc);
            setLoaded(true);
            setFailed(false);
          }}
          onError={() => {
            if (!nextCandidate()) setFailed(true);
          }}
          className={cn(
            "block h-auto w-full object-contain transition-opacity duration-300 group-hover/img:opacity-95",
            limited ? "max-h-[260px]" : "max-h-[360px]",
          )}
        />
        {alt && (
          <span className="block border-t border-border/30 bg-background/60 px-2 py-1 text-center text-[10px] italic leading-snug text-muted-foreground/75">
            {alt}
          </span>
        )}
        <span className="absolute right-1.5 top-1.5 rounded bg-background/80 p-1 opacity-0 transition-opacity group-hover/img:opacity-100">
          <Maximize2 className="h-3 w-3 text-foreground" />
        </span>
      </button>
      {failed && (
        <span className="mt-2 flex items-center gap-1.5 rounded-md border border-border/40 bg-muted/20 px-2 py-1.5 text-[10px] text-muted-foreground">
          <ImageOff className="h-3 w-3 shrink-0" /> {alt || "Image unavailable"}
        </span>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl p-3">
          <DialogTitle className="sr-only">{alt}</DialogTitle>
          <img
            src={currentSrc}
            alt={alt}
            referrerPolicy="no-referrer"
            className="max-h-[78vh] w-full rounded-md object-contain"
          />
          {src?.startsWith("http") && (
            <a href={src} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ExternalLink className="h-3 w-3" /> Open original
            </a>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
});
