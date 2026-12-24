/** Eight colony colours, distinct in lightness as well as hue. `fill` is the dark cytoplasm. */
export interface ColonyColor {
  name: string
  line: string
  fill: string
}

export const PALETTES = {
  standard: [
    { name: "Emerald", line: "#5eead4", fill: "#0d2f33" },
    { name: "Coral", line: "#fb8b82", fill: "#3a1719" },
    { name: "Violet", line: "#c4a1ff", fill: "#261a3d" },
    { name: "Amber", line: "#fbbf4a", fill: "#37270a" },
    { name: "Azure", line: "#5fb4ff", fill: "#0e2542" },
    { name: "Lime", line: "#b4e85a", fill: "#25330d" },
    { name: "Rose", line: "#ff8fcf", fill: "#3b1530" },
    { name: "Pearl", line: "#e6edf2", fill: "#2a3238" },
  ],
  /** Okabe-Ito hues, lightened for the dark dish. */
  colorblind: [
    { name: "Sky", line: "#6cc5f5", fill: "#0d2a3b" },
    { name: "Orange", line: "#f5a623", fill: "#38240a" },
    { name: "Yellow", line: "#f7ec59", fill: "#35320d" },
    { name: "Blue", line: "#4f8fe8", fill: "#0c1f3d" },
    { name: "Vermilion", line: "#f0703a", fill: "#391a0d" },
    { name: "Green", line: "#2fc79a", fill: "#08301f" },
    { name: "Pink", line: "#e7a3cb", fill: "#371d2e" },
    { name: "Pearl", line: "#f2f4f5", fill: "#2c3236" },
  ],
} satisfies Record<string, ColonyColor[]>

export type PaletteId = keyof typeof PALETTES

export const WILD: ColonyColor = {
  name: "Wild",
  line: "#93a7ad",
  fill: "#1a2326",
}

export const colonyColor = (index: number, palette: PaletteId = "standard") =>
  PALETTES[palette][index] ?? WILD
