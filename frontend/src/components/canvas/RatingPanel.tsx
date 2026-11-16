import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { RefreshCw, Sparkles, Star, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCanvasStore } from "@/hooks/useCanvasStore";
import {
  getCachedWeights,
  getRatingCandidates,
  getUserWeights,
  listCards,
  type LinkRecord,
  type UserWeightsResponse,
} from "@/lib/api";

const CANDIDATE_LIMIT = 8;

interface RatingPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

/** The review surface for personalization, opened from the star in the sidebar.
 * It pulls the unrated links nearest the threshold from GET /links/candidates,
 * so the list is ordered by how much a human opinion would change the ranking. */
export function RatingPanel({ isOpen, onClose }: RatingPanelProps) {
  const { rateLink, nodes } = useCanvasStore();
  const [candidates, setCandidates] = useState<LinkRecord[]>([]);
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [busyLid, setBusyLid] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [weights, setWeights] = useState<UserWeightsResponse | null>(() => getCachedWeights());
  const [remoteTitles, setRemoteTitles] = useState<Map<number, string>>(() => new Map());

  const cardTitles = useMemo(() => {
    const map = new Map<number, string>(remoteTitles);
    nodes.forEach((node) => {
      const data = node.data as Record<string, unknown>;
      const backendId = data.backendId;
      const rawTitle = data.title ?? data.label;
      if (typeof backendId === "number" && typeof rawTitle === "string" && rawTitle.trim()) {
        map.set(backendId, rawTitle.trim());
      }
    });
    return map;
  }, [nodes, remoteTitles]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [links, nextWeights, cards] = await Promise.all([
        getRatingCandidates(CANDIDATE_LIMIT),
        getUserWeights(),
        listCards(),
      ]);
      setCandidates(links);
      setWeights(nextWeights);
      // Candidate links can point at cards from another board, so the server's
      // card list supplies the names the canvas alone cannot.
      setRemoteTitles(
        new Map(
          cards
            .filter((card) => card.data?.title)
            .map((card) => [card.id, card.data.title]),
        ),
      );
      setDrafts((current) => {
        const next: Record<string, number> = {};
        links.forEach((link) => {
          next[link.lid] = current[link.lid] ?? 50;
        });
        return next;
      });
    } catch (error) {
      console.warn("Failed to load rating candidates:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) void refresh();
  }, [isOpen, refresh]);

  const handleRate = async (link: LinkRecord) => {
    const value = drafts[link.lid] ?? 50;
    setBusyLid(link.lid);
    const result = await rateLink(link.lid, value);
    setBusyLid(null);
    if (!result) return;
    setCandidates((current) => current.filter((item) => item.lid !== link.lid));
    setWeights((current) =>
      current
        ? {
            ...current,
            total_ratings: current.total_ratings + 1,
            ratings_until_next_refit: result.ratings_until_next_refit,
            is_personalized: current.is_personalized || result.refit_triggered,
          }
        : current,
    );
    // A refit changes every score, so pull a clean candidate list afterwards.
    if (result.refit_triggered) void refresh();
  };

  const batchSize = weights?.batch_size && weights.batch_size > 0 ? weights.batch_size : 20;
  const untilNext = weights ? Math.max(0, weights.ratings_until_next_refit) : batchSize;
  const progress = Math.min(100, Math.round(((batchSize - untilNext) / batchSize) * 100));

  return createPortal(
    <>
      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onClose}
              className="fixed inset-0 z-[80] bg-foreground/20 backdrop-blur-[2px]"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="pointer-events-none fixed inset-0 z-[81] flex items-center justify-center p-3"
            >
              <div className="pointer-events-auto flex max-h-[85vh] w-[440px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-border/70 bg-background/95 shadow-2xl backdrop-blur-xl">
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/60 px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Star className="h-4 w-4 text-foreground/70" strokeWidth={1.75} />
                      Rate connections
                    </h2>
                    <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                      {untilNext > 0
                        ? `${untilNext} more rating${untilNext === 1 ? "" : "s"} until your weights update`
                        : "The next rating triggers a recalibration"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      onClick={() => void refresh()}
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      title="Refresh candidates"
                      aria-label="Refresh candidates"
                    >
                      <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
                    </button>
                    <button
                      onClick={onClose}
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                      aria-label="Close"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="shrink-0 border-b border-border/60 px-5 py-3">
                  <div className="mb-1.5 flex items-center justify-between text-[10px] text-muted-foreground">
                    <span>
                      {weights?.total_ratings ?? 0} rating{(weights?.total_ratings ?? 0) === 1 ? "" : "s"} total
                    </span>
                    {weights?.is_personalized ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-foreground/10 px-1.5 py-0.5 font-medium text-foreground">
                        <Sparkles className="h-2.5 w-2.5" /> Personalized
                      </span>
                    ) : (
                      <span>Default weights</span>
                    )}
                  </div>
                  <div className="h-1 overflow-hidden rounded-full bg-muted">
                    <motion.div
                      className="h-full rounded-full bg-foreground"
                      initial={false}
                      animate={{ width: `${progress}%` }}
                      transition={{ duration: 0.3, ease: "easeOut" }}
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                  {candidates.length === 0 && !loading && (
                    <div className="px-2 py-8 text-center">
                      <p className="text-xs font-medium text-foreground/85">Nothing left to rate right now</p>
                      <p className="mx-auto mt-1 max-w-[280px] text-[11px] leading-snug text-muted-foreground">
                        Links appear here as Converge cards connect. Generate a few cards, then come back and
                        judge the pairs the model was least sure about.
                      </p>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {candidates.map((link) => {
                      const value = drafts[link.lid] ?? 50;
                      const titleA = cardTitles.get(link.card_a_id) ?? `Card ${link.card_a_id}`;
                      const titleB = cardTitles.get(link.card_b_id) ?? `Card ${link.card_b_id}`;
                      return (
                        <div
                          key={link.lid}
                          className="rounded-lg border border-border/60 bg-muted/15 p-3 transition-colors hover:bg-muted/25"
                        >
                          <div className="mb-1 flex items-start justify-between gap-2">
                            <p className="min-w-0 text-[11.5px] font-medium leading-snug text-foreground">
                              {titleA}
                              <span className="mx-1 text-muted-foreground/70">and</span>
                              {titleB}
                            </p>
                            <span className="shrink-0 rounded bg-muted/70 px-1.5 py-0.5 text-[9px] tabular-nums text-muted-foreground">
                              {link.similarity.toFixed(2)}
                            </span>
                          </div>
                          <p className="mb-2 line-clamp-2 text-[10.5px] leading-snug text-muted-foreground">
                            {link.short_label}
                            {link.reason ? ` · ${link.reason}` : ""}
                          </p>

                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={100}
                              value={value}
                              onChange={(event) =>
                                setDrafts((current) => ({ ...current, [link.lid]: Number(event.target.value) }))
                              }
                              className="h-1.5 flex-1 cursor-pointer"
                              style={{ accentColor: "hsl(var(--foreground))" }}
                              aria-label={`Rating for ${titleA} and ${titleB}`}
                            />
                            <span className="w-7 text-right text-[11px] tabular-nums text-muted-foreground">
                              {value}
                            </span>
                            <button
                              onClick={() => void handleRate(link)}
                              disabled={busyLid === link.lid}
                              className="rounded-md bg-foreground px-2.5 py-1 text-[10.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              {busyLid === link.lid ? "Saving" : "Rate"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="shrink-0 border-t border-border/60 px-5 py-2.5">
                  <p className="text-[9.5px] leading-snug text-muted-foreground/75">
                    Stored per browser. Field weights refit every {batchSize} ratings.
                  </p>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
