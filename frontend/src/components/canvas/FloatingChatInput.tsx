import React, { useState, useRef, useEffect, useCallback, memo } from "react";
import { ArrowUp, Loader2, Plus, Upload, Brain, ImagePlus, Check, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { GenerationMode } from "./GenerationModeToggle";
import { useIsMobile } from "@/hooks/use-mobile";

interface RippleEffect {
  x: number;
  y: number;
  id: number;
}

interface Position {
  x: number;
  y: number;
}

interface FloatingChatInputProps {
  placeholder?: string;
  onSubmit?: (value: string, mode: GenerationMode) => void;
  disabled?: boolean;
  isLoading?: boolean;
  /** Currently selected generation mode (owned by the canvas). */
  mode?: GenerationMode;
  /** Mode this board is locked to; the other option is disabled. */
  lockedMode?: GenerationMode | null;
  /** Thinking mode: a slower model that writes much deeper cards and answers. */
  thinking?: boolean;
  onThinkingChange?: (thinking: boolean) => void;
  /** Files picked from the + menu, handed to the canvas (images, text, markdown). */
  onUploadFiles?: (files: File[]) => void;
  /** Direct image link typed into the + menu. */
  onAddImageLink?: (url: string) => void;
}

const SendButton = memo(({ isDisabled, isLoading }: { isDisabled: boolean; isLoading?: boolean }) => {
  return (
    <button
      type="submit"
      aria-label="Send message"
      disabled={isDisabled || isLoading}
      className={cn(
        "self-end mb-2 mr-2 h-8 w-8 flex items-center justify-center rounded-[10px] border-0 p-0 transition-all z-20 shrink-0",
        isDisabled || isLoading
          ? "opacity-40 cursor-not-allowed bg-muted-foreground/30 text-muted-foreground"
          : "opacity-90 bg-foreground text-background hover:opacity-100 cursor-pointer hover:shadow-lg"
      )}
    >
      {isLoading ? (
        <Loader2 className="w-4 h-4 animate-spin" />
      ) : (
        <ArrowUp className="w-4 h-4" strokeWidth={2} />
      )}
    </button>
  );
});

SendButton.displayName = "SendButton";

const GlowEffects = memo(({ mousePosition }: { mousePosition: Position }) => {
  return (
    <>
      <div className="absolute inset-0 bg-gradient-to-r from-white/5 via-white/10 to-white/5 backdrop-blur-2xl rounded-[15px] pointer-events-none" />
      <div
        className="absolute inset-0 rounded-[15px] opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-500 pointer-events-none"
        style={{
          boxShadow: `0 0 0 1px rgba(147, 51, 234, 0.08), 0 0 8px rgba(147, 51, 234, 0.12), 0 0 16px rgba(236, 72, 153, 0.08), 0 0 24px rgba(59, 130, 246, 0.06)`,
          filter: "blur(0.5px)",
        }}
      />
      <div
        className="absolute inset-0 rounded-[15px] opacity-0 group-hover:opacity-20 transition-opacity duration-300 pointer-events-none"
        style={{
          background: `radial-gradient(circle 120px at ${mousePosition.x}% ${mousePosition.y}%, rgba(147,51,234,0.06) 0%, rgba(236,72,153,0.04) 30%, rgba(59,130,246,0.03) 60%, transparent 100%)`,
        }}
      />
      <div className="absolute inset-0 rounded-[15px] opacity-0 group-hover:opacity-15 transition-opacity duration-500 bg-gradient-to-r from-transparent via-white/5 to-transparent pointer-events-none" />
    </>
  );
});

GlowEffects.displayName = "GlowEffects";

const RippleEffects = memo(({ ripples }: { ripples: RippleEffect[] }) => {
  if (ripples.length === 0) return null;
  return (
    <>
      {ripples.map((ripple) => (
        <div
          key={ripple.id}
          className="absolute pointer-events-none"
          style={{ left: ripple.x - 25, top: ripple.y - 25, width: 50, height: 50 }}
        >
          <div className="w-full h-full rounded-full bg-gradient-to-r from-purple-400/10 via-pink-400/8 to-blue-400/10 animate-ping" />
        </div>
      ))}
    </>
  );
});

RippleEffects.displayName = "RippleEffects";

export function FloatingChatInput({
  placeholder = "Ask anything...",
  onSubmit,
  disabled = false,
  isLoading = false,
  mode = "flowchart",
  lockedMode = null,
  thinking = false,
  onThinkingChange,
  onUploadFiles,
  onAddImageLink,
}: FloatingChatInputProps) {
  const isMobile = useIsMobile();
  const [value, setValue] = useState("");
  const [ripples, setRipples] = useState<RippleEffect[]>([]);
  const [mousePosition, setMousePosition] = useState<Position>({ x: 50, y: 50 });
  // The + menu only holds attachments now, so it opens either on the two
  // actions or on the image-link field.
  const [menuOpen, setMenuOpen] = useState(false);
  const [linkMode, setLinkMode] = useState(false);
  const [linkValue, setLinkValue] = useState("");

  // A started board keeps its mode; switching would mix a tree and a flow.
  const activeMode = lockedMode ?? mode;

  // The Thinking switch sits beside the mode control; the shortcut confirms
  // with a toast because there is no menu row showing its state.
  const toggleThinkingWithToast = useCallback(() => {
    onThinkingChange?.(!thinking);
    toast.success(thinking ? "Thinking mode off" : "Thinking mode on");
  }, [onThinkingChange, thinking]);

  // Ctrl/⌘+Shift+M toggles Thinking from anywhere on the canvas.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.shiftKey) return;
      if (event.key.toLowerCase() !== "m") return;
      event.preventDefault();
      toggleThinkingWithToast();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleThinkingWithToast]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const throttleRef = useRef<number | null>(null);

  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setLinkMode(false);
    setLinkValue("");
  }, []);

  // A menu that floats over the board closes the way every popover does: a
  // click outside or Escape, never because the pointer left it.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      closeMenu();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen, closeMenu]);

  const handleFilesPicked = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    closeMenu();
    onUploadFiles?.(files);
  }, [closeMenu, onUploadFiles]);

  const addImageLink = useCallback((event?: React.FormEvent) => {
    event?.preventDefault();
    const url = linkValue.trim();
    if (!/^https?:\/\/\S+$/i.test(url)) {
      toast.error("Paste a direct image link starting with http(s)://");
      return;
    }
    closeMenu();
    onAddImageLink?.(url);
  }, [linkValue, closeMenu, onAddImageLink]);

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      const scrollHeight = textareaRef.current.scrollHeight;
      const lineHeight = 24;
      const minHeight = lineHeight * 1;
      const maxHeight = lineHeight * (isMobile ? 4 : 6);
      textareaRef.current.style.height = Math.min(Math.max(scrollHeight, minHeight), maxHeight) + "px";
    }
  }, [value, isMobile]);

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      if (value.trim() && onSubmit && !disabled && !isLoading) {
        onSubmit(value.trim(), activeMode);
        setValue("");
      }
    },
    [value, onSubmit, disabled, isLoading, activeMode]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        // Enter saves/sends; Ctrl/⌘+Enter inserts a line break.
        if (e.ctrlKey || e.metaKey) {
          e.stopPropagation();
          return;
        }
        if (e.shiftKey) return;
        e.preventDefault();
        handleSubmit(e as unknown as React.FormEvent);
      }
    },
    [handleSubmit]
  );

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (containerRef.current && !throttleRef.current) {
      throttleRef.current = window.setTimeout(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
          const x = ((e.clientX - rect.left) / rect.width) * 100;
          const y = ((e.clientY - rect.top) / rect.height) * 100;
          setMousePosition({ x, y });
        }
        throttleRef.current = null;
      }, 50);
    }
  }, []);

  const addRipple = useCallback((x: number, y: number) => {
    if (ripples.length < 5) {
      const newRipple: RippleEffect = { x, y, id: Date.now() };
      setRipples((prev) => [...prev, newRipple]);
      setTimeout(() => {
        setRipples((prev) => prev.filter((ripple) => ripple.id !== newRipple.id));
      }, 600);
    }
  }, [ripples.length]);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        addRipple(e.clientX - rect.left, e.clientY - rect.top);
      }
    },
    [addRipple]
  );

  const isSubmitDisabled = disabled || !value.trim() || isLoading;

  return (
    <div className="flex w-full flex-col items-center gap-2 md:gap-3">
      {/* Input form */}
      <form onSubmit={handleSubmit} className="w-full">
        <div
          ref={containerRef}
          onMouseMove={!isMobile ? handleMouseMove : undefined}
          onClick={!isMobile ? handleClick : undefined}
          className={cn(
            "relative flex w-full",
            "bg-card/80 backdrop-blur-xl shadow-lg rounded-[15px]",
            "border border-border/50",
            "overflow-visible group transition-all duration-300",
            "hover:bg-card/90 hover:border-border/70 hover:shadow-xl"
          )}
          style={{
            boxShadow: "0 4px 24px -4px rgba(0, 0, 0, 0.12), 0 2px 8px -2px rgba(0, 0, 0, 0.08)",
          }}
        >
          {!isMobile && <GlowEffects mousePosition={mousePosition} />}
          {!isMobile && <RippleEffects ripples={ripples} />}

          {/* + button: uploads, the Thinking switch and a direct image link,
              kept in one menu so the prompt bar stays a single line. */}
          <div ref={menuRef} className="relative z-30 flex shrink-0 items-end pb-2 pl-2">
            <button
              type="button"
              aria-label="Add to prompt"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              title="Upload, Thinking, Image link"
              onClick={() => (menuOpen ? closeMenu() : setMenuOpen(true))}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors",
                menuOpen
                  ? "bg-foreground/[0.08] text-foreground"
                  : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
              )}
            >
              <Plus
                className={cn("h-4 w-4 transition-transform duration-200", menuOpen && "rotate-45")}
                strokeWidth={2}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                // Solid surface: a translucent panel over a bright drawing used
                // to disappear. The ring and deep shadow keep it readable.
                className="absolute bottom-full left-0 z-[80] mb-2 w-[15.5rem] overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-2xl ring-1 ring-black/[0.06]"
              >
                {linkMode ? (
                  <div className="p-1">
                    <div className="flex items-center gap-1.5 px-1.5 pb-1.5 pt-1">
                      <button
                        type="button"
                        aria-label="Back"
                        onClick={() => { setLinkMode(false); setLinkValue(""); }}
                        className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                      >
                        <ArrowLeft className="h-3 w-3" strokeWidth={2} />
                      </button>
                      <span className="text-[11px] font-medium text-foreground">Image link</span>
                    </div>
                    <input
                      autoFocus
                      value={linkValue}
                      onChange={(e) => setLinkValue(e.target.value)}
                      onKeyDown={(e) => {
                        // Enter adds the image instead of submitting the prompt.
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        e.stopPropagation();
                        addImageLink();
                      }}
                      placeholder="https://…/image.jpg"
                      aria-label="Image link"
                      className="w-full rounded-lg border border-border/70 bg-background/70 px-2.5 py-2 text-[11px] text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-foreground/30"
                    />
                    <button
                      type="button"
                      onClick={addImageLink}
                      disabled={!linkValue.trim()}
                      className="mt-1.5 w-full rounded-lg bg-foreground px-2.5 py-1.5 text-[11px] font-medium text-background transition-opacity disabled:opacity-40"
                    >
                      Add image
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/[0.06]"
                    >
                      <Upload className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-medium text-foreground">Upload</span>
                        <span className="block text-[10px] text-muted-foreground">Images, text, markdown</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={thinking}
                      onClick={() => onThinkingChange?.(!thinking)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/[0.06]"
                    >
                      <Brain
                        className={cn("h-4 w-4 shrink-0", thinking ? "text-topic-yellow" : "text-muted-foreground")}
                        strokeWidth={1.8}
                      />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-[11.5px] font-medium", thinking ? "text-topic-yellow" : "text-foreground")}>
                          Thinking
                        </span>
                        <span className="block text-[10px] text-muted-foreground">Ctrl+Shift+M</span>
                      </span>
                      {thinking && <Check className="h-3.5 w-3.5 shrink-0 text-topic-yellow" strokeWidth={2.2} />}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => setLinkMode(true)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-foreground/[0.06]"
                    >
                      <ImagePlus className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11.5px] font-medium text-foreground">Image link</span>
                        <span className="block text-[10px] text-muted-foreground">Add a picture from a URL</span>
                      </span>
                    </button>
                  </>
                )}
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*,.txt,.md,.markdown,.csv,.json"
              className="hidden"
              onChange={handleFilesPicked}
            />
          </div>

          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-label="Message Input"
            rows={1}
            className={cn(
              "flex-1 bg-transparent font-sans text-sm font-normal text-left",
              "text-foreground placeholder-muted-foreground/60",
              "border-0 outline-none ring-0 focus:outline-none focus:ring-0",
              "pl-1 pr-4 py-3 z-20 relative resize-none overflow-y-auto no-scrollbar"
            )}
            style={{
              lineHeight: "24px",
              minHeight: "24px",
              maxHeight: isMobile ? "96px" : "144px",
            }}
            disabled={disabled || isLoading}
          />
          
          <SendButton isDisabled={isSubmitDisabled} isLoading={isLoading} />
        </div>
      </form>
    </div>
  );
}
