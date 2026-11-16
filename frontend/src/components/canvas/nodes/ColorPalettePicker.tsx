import { memo } from "react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { Check } from "lucide-react";

export type NodeColor = "green" | "blue" | "purple" | "orange" | "pink" | "mint" | "coral" | "yellow" | "red" | "gray";

export const PALETTE_COLORS: { value: NodeColor; css: string; label: string }[] = [
  { value: "green", css: "hsl(var(--topic-green))", label: "Green" },
  { value: "blue", css: "hsl(var(--topic-blue))", label: "Blue" },
  { value: "purple", css: "hsl(var(--topic-purple))", label: "Purple" },
  { value: "mint", css: "hsl(var(--topic-mint))", label: "Mint" },
  { value: "yellow", css: "hsl(var(--topic-yellow))", label: "Yellow" },
  { value: "pink", css: "hsl(var(--topic-pink))", label: "Pink" },
  { value: "coral", css: "hsl(var(--topic-coral))", label: "Coral" },
  { value: "orange", css: "hsl(var(--topic-orange))", label: "Orange" },
  { value: "red", css: "hsl(var(--topic-red))", label: "Red" },
  { value: "gray", css: "hsl(var(--topic-gray))", label: "Gray" },
];

interface ColorPalettePickerProps {
  isOpen: boolean;
  currentColor: NodeColor;
  onSelect: (color: NodeColor) => void;
  className?: string;
}

function ColorPalettePickerComponent({ isOpen, currentColor, onSelect, className }: ColorPalettePickerProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: -4 }}
          transition={{ duration: 0.15 }}
          className={cn(
            "absolute z-50 w-[212px] rounded-xl border border-border/60 bg-popover/95 p-3 shadow-xl backdrop-blur-xl",
            className
          )}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          role="group"
          aria-label="Card color"
        >
          <p className="mb-2.5 text-xs font-medium text-muted-foreground">Card color</p>
          <div className="grid grid-cols-5 gap-2">
            {PALETTE_COLORS.map((color) => {
              const isSelected = currentColor === color.value;
              return (
                <button
                  key={color.value}
                  type="button"
                  onClick={() => onSelect(color.value)}
                  className={cn(
                    "flex h-8 w-8 items-center justify-center rounded-md border border-border/20 transition-all hover:scale-105 hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected && "ring-2 ring-accent ring-offset-2 ring-offset-popover"
                  )}
                  style={{ backgroundColor: color.css }}
                  title={color.label}
                  aria-label={color.label}
                  aria-pressed={isSelected}
                >
                  {isSelected && <Check className="h-3.5 w-3.5 text-background drop-shadow-sm" />}
                </button>
              );
            })}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const ColorPalettePicker = memo(ColorPalettePickerComponent);
