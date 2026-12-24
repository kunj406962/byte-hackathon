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

type Rgb = [number, number, number]

/** `#rrggbb` or the `rgb(r g b / a)` strings made here, so mixes can be mixed again. */
function parse(color: string): Rgb {
  if (color.startsWith("#")) {
    const n = Number.parseInt(color.slice(1), 16)
    return [n >> 16, (n >> 8) & 255, n & 255]
  }
  return color
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number) as Rgb
}

/** `color` at an opacity. */
export const fade = (color: string, opacity: number) =>
  `rgb(${parse(color).join(" ")} / ${opacity})`

/** From `a` at 0 to `b` at 1. */
export function mix(a: string, b: string, t: number) {
  const from = parse(a)
  const to = parse(b)
  return `rgb(${from.map((v, i) => Math.round(v + (to[i]! - v) * t)).join(" ")})`
}

function rotateHue(color: string, degrees: number) {
  const [r, g, b] = parse(color)
  const angle = (degrees * Math.PI) / 180
  const cos = Math.cos(angle)
  const third = (1 - cos) / 3
  const root = Math.sin(angle) / Math.sqrt(3)
  const turn = (x: number, y: number, z: number) =>
    Math.round(
      Math.min(
        255,
        Math.max(
          0,
          x * (cos + third) + y * (third - root) + z * (third + root),
        ),
      ),
    )
  return `rgb(${turn(r, g, b)} ${turn(g, b, r)} ${turn(b, r, g)})`
}

/** Every shade one cell needs, worked out once per colony and branch. */
export interface Tint {
  line: string
  fill: string
  /** Bright core and highlights. */
  pale: string
  /** Between membrane and cytoplasm. */
  mid: string
  /** Mottling: the colony's own colour pushed toward a neighbour hue. */
  patch: string
  plate: string
  /** Which branch of the colony this is; 0 for founders. */
  branch: number
}

/** Branches keep their colony's hue: a small shift, plus the bars drawn from `branch`. */
const BRANCH_HUES = [0, 11, -11, 17, -17, 7, -7]

const tints = new Map<string, Tint>()

export function tintOf(
  index: number,
  branch = 0,
  palette: PaletteId = "standard",
): Tint {
  const key = `${palette}${index}/${branch}`
  let tint = tints.get(key)
  if (!tint) {
    const base = colonyColor(index, palette)
    const line = rotateHue(base.line, BRANCH_HUES[branch % BRANCH_HUES.length]!)
    tint = {
      line,
      fill: base.fill,
      pale: mix(line, "#ffffff", 0.62),
      mid: mix(base.fill, line, 0.42),
      patch: mix(rotateHue(line, 48), "#ffffff", 0.12),
      plate: mix(line, "#dfe9ee", 0.4),
      branch,
    }
    tints.set(key, tint)
  }
  return tint
}
