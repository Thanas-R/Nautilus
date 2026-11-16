/**
 * Card surfaces are no longer a user-facing choice. Sticky notes keep their
 * dedicated paper skin; every other card uses the soft glass surface.
 */
export function cardSkinClass(id?: string): string {
  if (id === "plain") return "card-plain";
  if (id === "sticky") return "card-sticky";
  return "card-glass";
}
