import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Camera, Download, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence } from "framer-motion";
import { ThemeSelector } from "@/components/ThemeSelector";
import { CARD_FONTS, type CardFont } from "@/lib/cardFonts";
import { CARD_TEXT_SCALES, DEFAULT_CARD_TEXT_SCALE } from "@/lib/cardTextScale";
import { getSettings, updateSettings } from "@/lib/api";

/** Gutter presets for generated trees and flowcharts. */
export type CardSpacing = "close" | "default" | "far" | "ultra";

export interface CanvasSettings {
  theme: "light" | "dark";
  canvasBackground: "dots" | "grid" | "none";
  flowchartDirection: "TB" | "LR";
  smartHandles?: boolean;
  /** Global card typography; per-card choices override these. */
  headingFont?: CardFont;
  bodyFont?: CardFont;
  /** Global body-copy scale for cards (1 = normal). */
  cardTextScale?: number;
  /** Gutter between generated cards. */
  cardSpacing?: CardSpacing;
  /** Bumped when a default changes so old boards migrate once. */
  settingsVersion?: number;
  /** Legacy single-font preference retained so old saved settings still load. */
  cardFont?: CardFont;
  showImages?: boolean;
  snapToGrid?: boolean;
}

interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  settings: CanvasSettings;
  onSettingsChange: (settings: CanvasSettings) => void;
  onClearCanvas?: () => void;
  /** Capture the whole app (background, sidebar, toolbars, cards) as a PNG. */
  onScreenshot?: () => void;
}

const backgroundOptions = [
  { value: "none", label: "Clean" },
  { value: "dots", label: "Dots" },
  { value: "grid", label: "Grid" },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 px-5 py-3">
      <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-foreground">{label}</p>
        {hint && <p className="mt-0.5 text-[9px] leading-snug text-muted-foreground/65">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Segmented({ options, value, onChange }: { options: { value: string; label: string }[]; value?: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-border/50 bg-muted/25 p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded-md px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-all",
            value === option.value
              ? "bg-background text-foreground shadow-sm"
              : "hover:bg-background/50 hover:text-foreground/80",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 ring-1 ring-inset transition-colors",
        checked ? "bg-foreground/80 ring-foreground/40" : "bg-muted ring-border",
      )}
    >
      <span
        className={cn(
          "block h-4 w-4 rounded-full bg-background shadow-sm transition-transform duration-150",
          checked ? "translate-x-4" : "translate-x-0",
        )}
      />
    </button>
  );
}

function FontSelect({ value, onChange }: { value?: CardFont; onChange: (font: CardFont) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = CARD_FONTS.find((font) => font.id === value) ?? CARD_FONTS[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-8 w-[124px] items-center justify-between rounded-lg border border-border/60 bg-background/70 pl-2.5 pr-2 text-[11.5px] font-medium text-foreground transition-colors hover:border-foreground/25"
      >
        <span className="truncate" style={{ fontFamily: selected.family }}>{selected.label}</span>
        <ChevronDown className={cn("h-3 w-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.12 }}
            className="absolute right-0 top-full z-30 mt-1 w-[150px] overflow-hidden rounded-lg border border-border/70 bg-popover p-1 shadow-xl"
          >
            {CARD_FONTS.map((font) => (
              <li key={font.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={font.id === selected.id}
                  onClick={() => { onChange(font.id); setOpen(false); }}
                  className={cn(
                    "flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11.5px] transition-colors hover:bg-muted/60",
                    font.id === selected.id ? "text-foreground" : "text-muted-foreground",
                  )}
                  style={{ fontFamily: font.family }}
                >
                  {font.label}
                  {font.id === selected.id && <span className="h-1.5 w-1.5 rounded-full bg-foreground/70" />}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

export function SettingsPanel({ isOpen, onClose, settings, onSettingsChange, onClearCanvas, onScreenshot }: SettingsPanelProps) {
  const update = (patch: Partial<CanvasSettings>) => onSettingsChange({ ...settings, ...patch });
  const panelRef = useRef<HTMLElement>(null);
  const [batchSize, setBatchSize] = useState<number | null>(null);
  const [batchError, setBatchError] = useState(false);

  // Personalization state lives on the backend, per visitor, so it is read
  // when the panel opens rather than stored in CanvasSettings.
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setBatchError(false);
    getSettings()
      .then((value) => { if (active) setBatchSize(value.batch_size); })
      .catch(() => { if (active) setBatchError(true); });
    return () => { active = false; };
  }, [isOpen]);

  const changeBatchSize = async (value: number) => {
    setBatchSize(value);
    setBatchError(false);
    try {
      const saved = await updateSettings({ batch_size: value });
      setBatchSize(saved.batch_size);
    } catch {
      setBatchError(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const timer = window.setTimeout(() => document.addEventListener("pointerdown", onPointerDown), 0);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, onClose]);

  // Render into document.body: the app shell uses backdrop-filter, which makes
  // fixed descendants position against that container instead of the viewport.
  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] bg-foreground/20 backdrop-blur-[2px]"
            onClick={onClose}
          />
          <motion.aside
            ref={panelRef}
            initial={{ x: 24, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 24, opacity: 0 }}
            transition={{ type: "spring", damping: 32, stiffness: 320 }}
            className="fixed right-0 top-0 z-[71] flex h-full w-full max-w-[370px] flex-col rounded-l-2xl border-l border-border/70 bg-background/95 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center justify-between px-5 pb-1.5 pt-4">
              <h2 className="font-display text-lg font-semibold tracking-[-0.01em]">Settings</h2>
              <button onClick={onClose} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted/60 hover:text-foreground" aria-label="Close settings">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="no-scrollbar flex-1 overflow-y-auto pb-3">
              <Section title="Appearance">
                <ThemeSelector value={settings.theme} onChange={(theme) => update({ theme: theme as CanvasSettings["theme"] })} />
                <Row label="Canvas">
                  <Segmented options={backgroundOptions} value={settings.canvasBackground} onChange={(v) => update({ canvasBackground: v as CanvasSettings["canvasBackground"] })} />
                </Row>
              </Section>

              <Section title="Canvas">
                <Row label="Direction">
                  <Segmented
                    options={[{ value: "TB", label: "Vertical" }, { value: "LR", label: "Horizontal" }]}
                    value={settings.flowchartDirection}
                    onChange={(v) => update({ flowchartDirection: v as CanvasSettings["flowchartDirection"] })}
                  />
                </Row>
                <Row label="Heading font">
                  <FontSelect
                    value={settings.headingFont ?? "display"}
                    onChange={(font) => update({ headingFont: font })}
                  />
                </Row>
                <Row label="Body font">
                  <FontSelect
                    value={settings.bodyFont ?? "sans"}
                    onChange={(font) => update({ bodyFont: font })}
                  />
                </Row>
                <Row label="Text size">
                  <Segmented
                    options={CARD_TEXT_SCALES.map((size) => ({ value: String(size.value), label: size.label }))}
                    value={String(settings.cardTextScale ?? DEFAULT_CARD_TEXT_SCALE)}
                    onChange={(value) => update({ cardTextScale: Number(value) })}
                  />
                </Row>
                <Row label="Card spacing">
                  <Segmented
                    options={[
                      { value: "close", label: "Close" },
                      { value: "default", label: "Default" },
                      { value: "far", label: "Far" },
                      { value: "ultra", label: "Ultra" },
                    ]}
                    value={settings.cardSpacing ?? "default"}
                    onChange={(value) => update({ cardSpacing: value as CardSpacing })}
                  />
                </Row>
                <Row label="Snap to grid" hint="Moves cards in 24px steps while dragging.">
                  <Toggle checked={!!settings.snapToGrid} onChange={(v) => update({ snapToGrid: v })} label="Snap to grid" />
                </Row>
                <Row label="Pictures">
                  <Toggle
                    checked={settings.showImages !== false}
                    onChange={(v) => update({ showImages: v })}
                    label="Pictures"
                  />
                </Row>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => window.dispatchEvent(new CustomEvent("nautilus:export-png"))}
                    title="Export PNG"
                    aria-label="Export PNG"
                    className="flex h-8 flex-1 items-center justify-center rounded-md border border-border/70 text-foreground/80 transition-colors hover:bg-muted/50"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={onScreenshot}
                    disabled={!onScreenshot}
                    title="Screenshot the whole app (Ctrl+Shift+L or PrtScr)"
                    aria-label="Screenshot"
                    className="flex h-8 flex-1 items-center justify-center rounded-md border border-border/70 text-foreground/80 transition-colors hover:bg-muted/50 disabled:opacity-40"
                  >
                    <Camera className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={onClearCanvas}
                    disabled={!onClearCanvas}
                    title="Clear canvas"
                    aria-label="Clear canvas"
                    className="flex h-8 flex-1 items-center justify-center rounded-md border border-destructive/30 text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </Section>

              <Section title="Personalization">
                <Row
                  label="Refit batch"
                  hint={
                    batchError
                      ? "Backend offline."
                      : "New ratings per refit."
                  }
                >
                  <Segmented
                    options={[
                      { value: "10", label: "10" },
                      { value: "20", label: "20" },
                      { value: "30", label: "30" },
                      { value: "50", label: "50" },
                    ]}
                    value={batchSize == null ? undefined : String(batchSize)}
                    onChange={(value) => void changeBatchSize(Number(value))}
                  />
                </Row>
              </Section>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}
