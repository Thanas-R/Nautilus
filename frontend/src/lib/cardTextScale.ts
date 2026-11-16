/**
 * One source of truth for card text sizes. The Settings panel and the
 * per-card right-click menu both read this list, so a value chosen globally
 * always has a matching chip inside the card settings.
 */
export const CARD_TEXT_SCALES = [
  { value: 0.9, label: "S" },
  { value: 1, label: "M" },
  { value: 1.15, label: "L" },
  { value: 1.3, label: "XL" },
  { value: 1.5, label: "2XL" },
  { value: 1.7, label: "3XL" },
] as const;

/** XL is the default: readable without being overwhelming. */
export const DEFAULT_CARD_TEXT_SCALE = 1.3;

/** Sticky notes read at their own comfortable size (M), independent of the
 *  larger default used by generated cards. */
export const DEFAULT_STICKY_TEXT_SCALE = 1;

/** Snap stored values onto the nearest chip (old XL was 1.35). */
export function normaliseCardTextScale(scale?: number | null): number {
  if (typeof scale !== "number" || !Number.isFinite(scale)) return DEFAULT_CARD_TEXT_SCALE;
  let best = CARD_TEXT_SCALES[0].value as number;
  let bestDistance = Infinity;
  for (const option of CARD_TEXT_SCALES) {
    const distance = Math.abs(option.value - scale);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = option.value;
    }
  }
  return best;
}
