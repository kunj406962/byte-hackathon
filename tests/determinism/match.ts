// Plays whole AI matches and returns their fingerprints. Node and every browser must agree.
import { matchFingerprint } from "@/app/replay"
import { BIOME_IDS } from "@/core/biomes"
import { PERSONALITIES } from "@/core/config"
import { BASE_GENOME, TUNING } from "@/core/constants"
import { advanceMatch, beginMatch } from "@/core/match"
import { createMatchWorld } from "@/core/world"

export function fingerprints(): string[] {
  return BIOME_IDS.map((biome, seed) => {
    const world = createMatchWorld({
      seed,
      biome,
      durationSeconds: 60,
      colonies: Array.from({ length: 2 + (seed % 3) * 2 }, (_, i) => ({
        id: `c${i}`,
        name: `Colony ${i}`,
        controller: "ai",
        personality: PERSONALITIES[(seed + i) % PERSONALITIES.length]!,
        difficulty: "hard",
        genome: { ...BASE_GENOME },
        team: i,
        color: i,
      })),
    })
    beginMatch(world)
    while (world.match.phase === "running") advanceMatch(world, TUNING.tick)
    return `${biome} ${matchFingerprint(world)}`
  })
}

Object.assign(globalThis, { fingerprints })
