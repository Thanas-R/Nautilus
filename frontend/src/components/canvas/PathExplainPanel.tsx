import React, { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { explainPath, type PathExplanation } from "@/lib/api";
import { motion, AnimatePresence } from "framer-motion";
import { Route, X, Sparkles, ArrowRight, Quote } from "lucide-react";
import { toast } from "sonner";
import { Loader } from "@/components/ui/loader";

interface PathExplainPanelProps {
  isOpen: boolean;
  onClose: () => void;
  selectedNodes: { id: string; title: string }[];
}

export function PathExplainPanel({
  isOpen,
  onClose,
  selectedNodes
}: PathExplainPanelProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [explanation, setExplanation] = useState<PathExplanation | null>(null);

  // Escape dismisses the panel the same way clicking the backdrop does.
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handleExplain = async () => {
    if (selectedNodes.length < 2) {
      toast.error("Select at least 2 nodes to explain a path");
      return;
    }

    setIsLoading(true);
    try {
      const data = await explainPath(selectedNodes);
      setExplanation(data);
    } catch (err) {
      console.error("Failed to explain path:", err);
      toast.error(err instanceof Error ? err.message : "Failed to explain path - is the backend running?");
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 16 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 16 }}
          className={cn(
            "w-full max-w-lg p-5 rounded-xl shadow-2xl",
            "bg-card border border-border"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center gap-2 mb-4">
            <Route className="w-5 h-5 text-accent" />
            <h3 className="text-lg font-semibold text-foreground">Explain the path</h3>
            <button
              onClick={onClose}
              className="ml-auto p-1.5 rounded-lg hover:bg-muted/60 transition-colors"
              aria-label="Close"
            >
              <X className="w-4 h-4 text-muted-foreground" />
            </button>
          </div>

          {/* Selected chain */}
          <div className="mb-4 p-3 bg-muted/50 rounded-lg">
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedNodes.map((node, idx) => (
                <React.Fragment key={node.id}>
                  {idx > 0 && <ArrowRight className="w-3 h-3 text-muted-foreground shrink-0" />}
                  <span className="px-2 py-0.5 rounded-full bg-background border border-border text-xs text-foreground truncate max-w-[160px]">
                    {node.title}
                  </span>
                </React.Fragment>
              ))}
            </div>
          </div>

          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader className="w-6 h-6" />
              <span className="ml-2 text-sm text-muted-foreground">Synthesizing the path...</span>
            </div>
          ) : explanation ? (
            <>
              <div className="mb-4">
                <span className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> Summary
                </span>
                <p className="text-sm text-foreground/90 leading-relaxed">{explanation.summary}</p>
              </div>

              {explanation.conclusion && (
                <div className="mb-4 p-3 bg-muted/30 rounded-lg">
                  <span className="text-xs text-muted-foreground">Takeaway</span>
                  <p className="text-sm text-foreground/80 mt-1">{explanation.conclusion}</p>
                </div>
              )}

              {explanation.citations?.length > 0 && (
                <div className="mb-4 space-y-2">
                  <span className="text-xs text-muted-foreground flex items-center gap-1">
                    <Quote className="w-3 h-3" /> Steps
                  </span>
                  {explanation.citations.map((c, idx) => (
                    <p key={idx} className="text-xs text-foreground/70 italic pl-3 border-l-2 border-accent/30">
                      {c.snippet}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end pt-3 border-t border-border">
                <button
                  onClick={handleExplain}
                  className="px-3 py-1.5 rounded-md text-xs font-medium bg-muted text-muted-foreground hover:bg-muted/80 transition-colors"
                >
                  Regenerate
                </button>
              </div>
            </>
          ) : (
            <button
              onClick={handleExplain}
              disabled={selectedNodes.length < 2}
              className={cn(
                "w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-md transition-colors",
                "bg-accent text-accent-foreground hover:bg-accent/90",
                selectedNodes.length < 2 && "opacity-50 cursor-not-allowed"
              )}
            >
              <Sparkles className="w-4 h-4" />
              {selectedNodes.length < 2 ? "Select at least 2 nodes" : "Generate explanation"}
            </button>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
