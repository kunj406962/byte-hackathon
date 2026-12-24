import type { BiomeId, HazardKind } from "./types"

/**
 * A biome is data for shared systems; there is no per-biome code path. Selection pressure comes
 * from the traits these numbers reward: resist (toxin, heat, cold), speed (currents), range (dark).
 */
export interface Biome {
  id: BiomeId
  name: string
  blurb: string
  /** What survives here, in plain words. */
  pressure: string
  nutrients: { spawn: number; max: number; energy: number }
  /** -1 freezing to 1 scorching: extra upkeep, plus slower movement in the cold. */
  temperature: number
  /** Multiplies every cell's perception range. */
  visibility: number
  /** Pixels per second; `swirl` circles the dish, `tide` reverses direction over time. */
  current: { kind: "none" | "swirl" | "tide"; strength: number }
  obstacles: { rings: number; radius: [number, number] }
  hotspots: { perColony: number; centre: boolean }
  /** Permanent toxic patches per colony sector. */
  toxicPatches: { perColony: number; radius: number; strength: number }
  /** Timed events: relative weights, and the hazard they raise. */
  events: {
    everySeconds: number
    bloom: number
    famine: number
    hazard: number
    hazardKind: HazardKind
    hazardStrength: number
  }
  wildlife: { grazers: number; stalkers: number }
}

const base: Biome = {
  id: "basin",
  name: "Primordial Basin",
  blurb: "Warm, calm water with food everywhere. The fairest place to learn.",
  pressure: "No single gene is favoured.",
  nutrients: { spawn: 1, max: 1, energy: 1 },
  temperature: 0,
  visibility: 1,
  current: { kind: "none", strength: 0 },
  obstacles: { rings: 0, radius: [0, 0] },
  hotspots: { perColony: 0, centre: true },
  toxicPatches: { perColony: 0, radius: 0, strength: 0 },
  events: {
    everySeconds: 40,
    bloom: 3,
    famine: 1,
    hazard: 0,
    hazardKind: "toxin",
    hazardStrength: 0,
  },
  wildlife: { grazers: 0, stalkers: 0 },
}

export const BIOMES: Record<BiomeId, Biome> = {
  basin: base,
  wastes: {
    ...base,
    id: "wastes",
    name: "Toxic Wastes",
    blurb: "Poison pools guard the richest food, and new ones keep opening.",
    pressure: "Resilience pays; fragile strains stay hungry at the edges.",
    nutrients: { spawn: 1.05, max: 1, energy: 1.1 },
    hotspots: { perColony: 1, centre: false },
    toxicPatches: { perColony: 1, radius: 62, strength: 7 },
    events: {
      ...base.events,
      everySeconds: 28,
      bloom: 1,
      famine: 1,
      hazard: 3,
      hazardStrength: 14,
    },
  },
  abyss: {
    ...base,
    id: "abyss",
    name: "Frozen Abyss",
    blurb:
      "Cold slows every cell and burns energy. Frost fronts sweep through.",
    pressure: "Metabolism and resilience outlast speed.",
    nutrients: { spawn: 0.85, max: 0.9, energy: 1.25 },
    temperature: -0.8,
    events: {
      ...base.events,
      everySeconds: 34,
      bloom: 2,
      famine: 2,
      hazard: 2,
      hazardKind: "frost",
      hazardStrength: 9,
    },
  },
  coral: {
    ...base,
    id: "coral",
    name: "Coral Labyrinth",
    blurb: "Coral heads split the dish into channels and choke points.",
    pressure: "Perception finds the way; cooperation holds the gaps.",
    obstacles: { rings: 3, radius: [20, 38] },
    hotspots: { perColony: 1, centre: true },
    wildlife: { grazers: 8, stalkers: 0 },
  },
  fungal: {
    ...base,
    id: "fungal",
    name: "Fungal Network",
    blurb: "Few scattered meals, many fertile nodes worth holding.",
    pressure: "Cooperation feeds the hungry; territory wins.",
    nutrients: { spawn: 0.7, max: 0.8, energy: 1 },
    obstacles: { rings: 1, radius: [14, 22] },
    hotspots: { perColony: 2, centre: true },
    wildlife: { grazers: 6, stalkers: 0 },
  },
  vents: {
    ...base,
    id: "vents",
    name: "Volcanic Vents",
    blurb: "Scalding water. Eruptions kill, then leave a feast behind.",
    pressure: "Mobility escapes eruptions; resilience shrugs off heat.",
    nutrients: { spawn: 0.95, max: 1, energy: 1.1 },
    temperature: 0.7,
    obstacles: { rings: 1, radius: [18, 30] },
    events: {
      ...base.events,
      everySeconds: 18,
      bloom: 1,
      famine: 0,
      hazard: 4,
      hazardKind: "vent",
      hazardStrength: 32,
    },
  },
  deep: {
    ...base,
    id: "deep",
    name: "Deep Ocean",
    blurb: "Dark, drifting water with wild predators moving through it.",
    pressure: "Perception sees first; mobility beats the current.",
    nutrients: { spawn: 0.95, max: 1.1, energy: 1.15 },
    temperature: -0.3,
    visibility: 0.75,
    current: { kind: "swirl", strength: 16 },
    wildlife: { grazers: 10, stalkers: 4 },
  },
}

export const BIOME_IDS = Object.keys(BIOMES) as BiomeId[]
