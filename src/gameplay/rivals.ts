import { SPECIES_IDS } from "../core/constants"
import { ARENA } from "../core/constants"
import type { Point, SpeciesId } from "../core/types"
import {
  abilityBlockedReason,
  applyGameplayAction,
  isInsideArena,
  now,
  openOffer,
} from "./actions"
import type { GameplayWorld } from "./state"
import { RIVAL_PROFILES } from "./tuning"

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2
const clamp = (p: Point): Point => ({
  x: Math.max(0, Math.min(ARENA.width, p.x)),
  y: Math.max(0, Math.min(ARENA.height, p.y)),
})

function centroid(points: Point[]): Point | null {
  if (points.length === 0) return null
  const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), {
    x: 0,
    y: 0,
  })
  return { x: sum.x / points.length, y: sum.y / points.length }
}

function nearest<T extends { position: Point }>(
  from: Point,
  items: readonly T[],
): T | null {
  let best: T | null = null
  let bestD = Infinity
  for (const item of items) {
    const d = dist2(from, item.position)
    if (d < bestD) {
      best = item
      bestD = d
    }
  }
  return best
}

function think(world: GameplayWorld, id: "rival-a" | "rival-b") {
  const profile = RIVAL_PROFILES[id]
  const dna = () => world.species[id].dna

  // 1) Directed evolution: resolve an open offer, or open one when affordable beyond the reserve.
  const offer = openOffer(world, id)
  if (offer) {
    const score = (c: (typeof offer.choices)[number]) =>
      Object.entries(c.delta).reduce(
        (s, [gene, v]) =>
          s +
          (profile.geneWeights[gene as keyof typeof profile.geneWeights] ?? 0) *
            v,
        0,
      )
    const best = [...offer.choices].sort((a, b) => score(b) - score(a))[0]
    if (best)
      applyGameplayAction(world, {
        type: "SELECT_MUTATION",
        speciesId: id,
        mutationId: best.id,
      })
  } else if (
    dna() >= 8 + profile.dnaReserve &&
    abilityBlockedReason(world, id, "directed-evolution") === null
  ) {
    applyGameplayAction(world, {
      type: "ACTIVATE_ABILITY",
      speciesId: id,
      abilityId: "directed-evolution",
    })
  }

  // 2) Bloodlust for aggressive styles.
  if (
    profile.usesBloodlust &&
    dna() >= 5 + profile.dnaReserve &&
    abilityBlockedReason(world, id, "bloodlust") === null
  ) {
    applyGameplayAction(world, {
      type: "ACTIVATE_ABILITY",
      speciesId: id,
      abilityId: "bloodlust",
    })
  }

  // 3) Pheromone, using the same action (and cooldown) as the human.
  const own = world.organisms.filter((o) => o.speciesId === id)
  const home = centroid(own.map((o) => o.position))
  if (!home) return
  const enemies = world.organisms.filter((o) => o.speciesId !== id)
  const enemy = nearest(home, enemies)

  let target: Point | null = null
  let mode: "attract" | "repel" = "attract"
  if (profile.style === "hunter") {
    target = enemy?.position ?? null
  } else if (enemy && dist2(home, enemy.position) < 140 ** 2) {
    target = enemy.position
    mode = "repel"
  } else {
    target = nearest(home, world.nutrients)?.position ?? null
  }
  if (!target) return
  const position = clamp(target)
  if (!isInsideArena(position)) return
  applyGameplayAction(world, {
    type: "PLACE_PHEROMONE",
    speciesId: id,
    position,
    mode,
  })
}

export function runRivals(world: GameplayWorld): void {
  const t = now(world)
  for (const id of SPECIES_IDS) {
    if (id === "player" || world.species[id].controller !== "ai") continue
    if (t < world.gameplay.rivalNextActAt[id]) continue
    world.gameplay.rivalNextActAt[id] = t + RIVAL_PROFILES[id].thinkSeconds
    think(world, id)
  }
}

export type { SpeciesId }
