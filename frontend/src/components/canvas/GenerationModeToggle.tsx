import React, { memo } from "react";
import { cn } from "@/lib/utils";
import { GitBranch, Lightbulb } from "lucide-react";

export type GenerationMode = "flowchart" | "knowledge";

interface GenerationModeToggleProps {
  mode: GenerationMode;
  onModeChange: (mode: GenerationMode) => void;
  lockedMode?: GenerationMode | null;
  /** Icon-only control used beside or above the prompt bar. */
  compact?: boolean;
  /** `sm` is the above-prompt iPad size; `md` matches the prompt bar height. */
  size?: "sm" | "md";
}

const modes: { id: GenerationMode; label: string; icon: React.ElementType; tone: string }[] = [
  { id: "flowchart", label: "Flowchart", icon: GitBranch, tone: "text-topic-green" },
  { id: "knowledge", label: "Converge", icon: Lightbulb, tone: "text-topic-purple" },
];

function GenerationModeToggleComponent({ mode, onModeChange, lockedMode = null, compact = false, size = "md" }: GenerationModeToggleProps) {
  if (compact) {
    const small = size === "sm";
    return (
      <div
        className={cn(
          "flex items-center gap-0.5 border border-border/60 bg-card/90 shadow-sm backdrop-blur-xl",
          small ? "h-8 rounded-[9px] p-0.5" : "h-[50px] rounded-[12px] p-[3px]",
        )}
      >
        {modes.map(({ id, label, icon: Icon, tone }) => {
          const locked = lockedMode !== null && lockedMode !== id;
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => { if (!locked) onModeChange(id); }}
              disabled={locked}
              aria-label={label}
              className={cn(
                "group/mode relative flex items-center justify-center text-muted-foreground transition-colors",
                small ? "h-7 w-7 rounded-[7px]" : "h-11 w-11 rounded-[9px]",
                active
                  ? "bg-background text-foreground shadow-[0_1px_3px_hsl(var(--foreground)/0.12)]"
                  : "hover:bg-foreground/[0.05] hover:text-foreground",
                locked && "cursor-not-allowed opacity-35",
              )}
            >
              <Icon
                className={cn(
                  "transition-colors",
                  small ? "h-[14px] w-[14px]" : "h-[18px] w-[18px]",
                  active ? tone : "text-muted-foreground",
                )}
                strokeWidth={1.8}
              />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-[95] mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-[10px] font-medium text-popover-foreground opacity-0 shadow-lg backdrop-blur-md transition-opacity delay-100 group-hover/mode:opacity-100">
                {locked ? `Locked to ${lockedMode === "knowledge" ? "Converge" : "Flowchart"}` : label}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-0.5 rounded-full border border-border/60 bg-card/90 p-0.5 shadow-sm backdrop-blur-xl">
      {modes.map(({ id, label, icon: Icon, tone }) => {
        const locked = lockedMode !== null && lockedMode !== id;
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => { if (!locked) onModeChange(id); }}
            disabled={locked}
            title={locked ? `This board is locked to ${lockedMode === "knowledge" ? "Converge" : "Flowchart"}` : label}
            className={cn(
              "flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium transition-colors md:h-8 md:px-3 md:text-xs",
              active
                ? "bg-background text-foreground shadow-[0_1px_2px_hsl(var(--foreground)/0.08)]"
                : "text-muted-foreground hover:text-foreground",
              locked && "cursor-not-allowed opacity-35 hover:text-muted-foreground",
            )}
          >
            <Icon className={cn("h-3 w-3 md:h-3.5 md:w-3.5", active ? tone : "text-muted-foreground/70")} strokeWidth={1.9} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export const GenerationModeToggle = memo(GenerationModeToggleComponent);
