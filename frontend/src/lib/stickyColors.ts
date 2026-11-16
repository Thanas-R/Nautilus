export type StickyColor = {
  id: string;
  label: string;
  bg: string;
  border: string;
  fold: string;
};

export const STICKY_COLORS: StickyColor[] = [
  { id: "yellow", label: "Yellow", bg: "#F4E58A", border: "#DECB62", fold: "#D6C35F" },
  { id: "coral", label: "Peach", bg: "#F5B19A", border: "#DF9178", fold: "#D98E76" },
  { id: "gray", label: "Grey", bg: "#D9D9D9", border: "#C2C2C2", fold: "#BDBDBD" },
  { id: "blue", label: "Blue", bg: "#A7C9F0", border: "#83ADD8", fold: "#7FA8D6" },
  { id: "white", label: "White", bg: "#FFFFFF", border: "#E2E2E6", fold: "#DEDEE2" },
  { id: "purple", label: "Lavender", bg: "#C9BDF0", border: "#AA9ADB", fold: "#A99ADB" },
  { id: "green", label: "Green", bg: "#CDE8A8", border: "#ACCF7F", fold: "#A9CC7C" },
  { id: "pink", label: "Pink", bg: "#F5C6D0", border: "#DFA6B3", fold: "#DBA0AE" },
];

export function stickyColor(id?: string): StickyColor {
  return STICKY_COLORS.find((color) => color.id === id) ?? STICKY_COLORS[0];
}
