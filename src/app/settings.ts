// The player's preferences: read once at start-up, validated field by field, saved on every change.
import type { KeyCommand, Settings } from "./contracts"

const STORAGE_KEY = "swarm.settings"

export const KEY_COMMANDS: readonly KeyCommand[] = [
  "ability1",
  "ability2",
  "ability3",
  "ability4",
  "ability5",
  "stanceNext",
  "hold",
  "pause",
  "zoomIn",
  "zoomOut",
  "recenter",
]

export const DEFAULT_SETTINGS: Settings = {
  masterVolume: 0.6,
  effectsVolume: 0.8,
  interfaceVolume: 0.5,
  muted: false,
  palette: "standard",
  motion: "system",
  quality: "high",
  keys: {
    ability1: "q",
    ability2: "w",
    ability3: "e",
    ability4: "r",
    ability5: "t",
    stanceNext: "f",
    hold: "g",
    pause: "p",
    zoomIn: "=",
    zoomOut: "-",
    recenter: "c",
  },
}

/** Keys with a fixed job: mutation cards, cancelling, moving focus and pressing controls. */
const FIXED_KEYS: Record<string, string> = {
  "1": "picks the first mutation",
  "2": "picks the second mutation",
  "3": "picks the third mutation",
  escape: "cancels aiming and closes dialogs",
  tab: "moves between controls",
  enter: "presses the focused control",
  " ": "presses the focused control",
}
const MODIFIERS = new Set(["shift", "control", "alt", "meta", "capslock"])

/** Why a key cannot take a command: a fixed job, or the command already using it. */
export function keyProblem(
  keys: Settings["keys"],
  command: KeyCommand,
  key: string,
): { reason: string; usedBy?: KeyCommand } | null {
  if (MODIFIERS.has(key)) return { reason: "needs another key with it" }
  if (FIXED_KEYS[key]) return { reason: `already ${FIXED_KEYS[key]}` }
  const usedBy = KEY_COMMANDS.find((c) => c !== command && keys[c] === key)
  return usedBy ? { reason: "is already in use", usedBy } : null
}

const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback

const volume = (value: unknown, fallback: number) =>
  typeof value === "number" && value >= 0 && value <= 1 ? value : fallback

/** Keeps every valid field of untrusted data and defaults the rest. */
export function parseSettings(value: unknown): Settings {
  const v = (typeof value === "object" && value !== null ? value : {}) as {
    [K in keyof Settings]?: unknown
  }
  const d = DEFAULT_SETTINGS
  const saved = (
    typeof v.keys === "object" && v.keys !== null ? v.keys : {}
  ) as Record<string, unknown>
  const keys = { ...d.keys }
  for (const command of KEY_COMMANDS) {
    const key = saved[command]
    if (typeof key === "string" && key.length > 0 && key.length < 20)
      keys[command] = key
  }
  // A command added since the save must not take a key the player already uses.
  for (const command of KEY_COMMANDS)
    if (
      saved[command] === undefined &&
      keyProblem(keys, command, keys[command])
    )
      keys[command] =
        [..."ghjkbnvxyzuiom"].find((k) => !keyProblem(keys, command, k)) ??
        keys[command]
  const usable = KEY_COMMANDS.every((c) => !keyProblem(keys, c, keys[c]))
  return {
    masterVolume: volume(v.masterVolume, d.masterVolume),
    effectsVolume: volume(v.effectsVolume, d.effectsVolume),
    interfaceVolume: volume(v.interfaceVolume, d.interfaceVolume),
    muted: pick(v.muted, [true, false], d.muted),
    palette: pick(v.palette, ["standard", "colorblind"], d.palette),
    motion: pick(v.motion, ["system", "full", "reduced"], d.motion),
    quality: pick(v.quality, ["low", "medium", "high"], d.quality),
    keys: usable ? keys : { ...d.keys },
  }
}

export function loadSettings(): Settings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"))
  } catch {
    // Blocked storage or damaged data: play on with the defaults.
    return parseSettings(null)
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Private windows can refuse storage; the settings still hold for this visit.
  }
}

/** The motion choice after asking the operating system. */
export const prefersReducedMotion = ({ motion }: Pick<Settings, "motion">) =>
  motion === "reduced" ||
  (motion === "system" &&
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches)
