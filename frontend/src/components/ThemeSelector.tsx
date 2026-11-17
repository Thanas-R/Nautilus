import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

export type ThemePalette = {
  sidebar: string;
  panel: string;
  border: string;
  strong: string;
  muted: string;
  tile: string;
};

export type ThemeOption = {
  value: string;
  label: string;
  colors: ThemePalette;
};

export const DEFAULT_THEMES: ThemeOption[] = [
  {
    value: "light",
    label: "Light",
    colors: {
      sidebar: "#FAFAFC",
      panel: "#FFFFFF",
      border: "rgba(0, 0, 0, 0.06)",
      strong: "#D6D6DE",
      muted: "#EBEBF0",
      tile: "#F2F2F6",
    },
  },
  {
    value: "dark",
    label: "Dark",
    colors: {
      sidebar: "#1C1C1E",
      panel: "#111112",
      border: "transparent",
      strong: "#4A4A50",
      muted: "#2C2C30",
      tile: "#232326",
    },
  },
];

const bar = "block h-[2.2cqw] rounded-full";
const dot = "h-[2cqw] w-[2cqw] rounded-full";

function Preview({ colors }: { colors: ThemePalette }) {
  const vars = {
    "--ts-sidebar": colors.sidebar,
    "--ts-panel": colors.panel,
    "--ts-border": colors.border,
    "--ts-strong": colors.strong,
    "--ts-muted": colors.muted,
    "--ts-tile": colors.tile,
  } as CSSProperties;

  return (
    <span
      aria-hidden
      style={vars}
      className="absolute -bottom-[10cqw] -right-[10cqw] left-[13cqw] top-[13cqw] flex rounded-tl-[5cqw] bg-[var(--ts-sidebar)]"
    >
      <span className="flex w-[25cqw] shrink-0 flex-col px-[3cqw] pb-[14cqw] pt-[4cqw]">
        <span className="flex gap-[1.3cqw] px-[1.2cqw]">
          {[0, 1, 2].map((item) => (
            <span key={item} className={cn(dot, "bg-[var(--ts-muted)]")} />
          ))}
        </span>
        <span className="mt-[4cqw] flex flex-col gap-[1cqw]">
          <span className="flex h-[4.6cqw] items-center rounded-[1.6cqw] bg-[var(--ts-muted)] px-[1.2cqw]">
            <span className={cn(bar, "w-[10cqw] bg-[var(--ts-strong)]")} />
          </span>
          <span className="flex h-[4.6cqw] items-center px-[1.2cqw]">
            <span className={cn(bar, "w-[13cqw] bg-[var(--ts-muted)]")} />
          </span>
          <span className="flex h-[4.6cqw] items-center px-[1.2cqw]">
            <span className={cn(bar, "w-[8cqw] bg-[var(--ts-muted)]")} />
          </span>
        </span>
        <span className="mt-auto flex items-center gap-[1.6cqw] px-[1.2cqw]">
          <span className="h-[4.4cqw] w-[4.4cqw] shrink-0 rounded-full bg-[var(--ts-strong)]" />
          <span className={cn(bar, "w-[7cqw] bg-[var(--ts-muted)]")} />
        </span>
      </span>
      <span className="mt-[3cqw] flex min-w-0 flex-1 flex-col overflow-hidden rounded-tl-[4cqw] bg-[var(--ts-panel)] pl-[5cqw] pt-[5cqw]">
        <span className="flex flex-col gap-[2cqw]">
          <span className={cn(bar, "w-[11cqw] bg-[var(--ts-strong)]")} />
          <span className={cn(bar, "w-[19cqw] bg-[var(--ts-muted)]")} />
        </span>
        <span className="mt-[5cqw] flex gap-[2.5cqw]">
          {[0, 1, 2].map((tile) => (
            <span
              key={tile}
              className="h-[12cqw] w-[19cqw] shrink-0 rounded-[2.4cqw] bg-[var(--ts-tile)]"
            />
          ))}
        </span>
        <span className="mt-[2.5cqw] h-[20cqw] w-[70cqw] shrink-0 rounded-[2.4cqw] bg-[var(--ts-tile)]" />
      </span>
    </span>
  );
}

const STEPS = new Map([
  ["ArrowRight", 1],
  ["ArrowDown", 1],
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
]);

export function ThemeSelector({
  themes = DEFAULT_THEMES,
  value,
  onChange,
  labels = true,
  disabled,
  className,
}: {
  themes?: ThemeOption[];
  value?: string | null;
  onChange?: (value: string) => void;
  labels?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [uncontrolled, setUncontrolled] = useState(themes[0]?.value);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const selected = value === undefined ? uncontrolled : value;
  const selectedIndex = themes.findIndex((theme) => theme.value === selected);

  const select = (next: string) => {
    if (next === selected) return;
    if (value === undefined) setUncontrolled(next);
    onChange?.(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = STEPS.get(event.key);
    let target: number;
    if (event.key === "Home") target = 0;
    else if (event.key === "End") target = themes.length - 1;
    else if (step) target = (index + step + themes.length) % themes.length;
    else return;
    event.preventDefault();
    items.current[target]?.focus();
    select(themes[target].value);
  };

  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      aria-disabled={disabled || undefined}
      className={cn("flex min-w-0 gap-4", disabled && "pointer-events-none opacity-50", className)}
    >
      {themes.map((theme, index) => {
        const active = theme.value === selected;
        return (
          <div key={theme.value} className="flex min-w-0 flex-col items-center gap-2">
            <button
              ref={(el) => { items.current[index] = el; }}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={theme.label}
              tabIndex={(selectedIndex === -1 ? index === 0 : active) ? 0 : -1}
              disabled={disabled}
              onClick={() => select(theme.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "group relative aspect-[4/3] w-32 max-w-full cursor-pointer rounded-xl outline-none transition-transform sm:w-36",
                active ? "scale-[1.02]" : "hover:scale-[1.01]",
              )}
            >
              <span style={{ containerType: "inline-size" }} className="absolute inset-0 overflow-hidden rounded-xl bg-[#F4F4F9] transition-colors duration-150 group-hover:bg-[#EDEDF3] dark:bg-[#262626] dark:group-hover:bg-[#2C2C2C]">
                <Preview colors={theme.colors} />
              </span>
            </button>
            {labels && (
              <span
                className={cn(
                  "text-[11px]",
                  active ? "font-semibold text-foreground" : "font-medium text-muted-foreground",
                )}
              >
                {theme.label}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default ThemeSelector;
