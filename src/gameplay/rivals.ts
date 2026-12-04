import { SPECIES_IDS, TUNING } from "../core/constants"
import { phenotype } from "../core/genetics"
import type { AbilityId, Point, WorldState } from "../core/types"
import {
  abilityBlockedReason,
  applyGameplayAction,
  now,
  openOffer,
} from "./actions"
import { ensureGameplay } from "./state"
import { ABILITIES, RIVAL_PROFILES } from "./tuning"

const THREAT_RANGE = 140
const HUNT_RANGE = 180
const HUNGRY_SHARE = 0.4
const MITOSIS_SHARE = 0.6

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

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

/** Deterministic, cheap tactics through the same validated commands, costs and cooldowns as the player. */
function think(world: WorldState, id: "rival-a" | "rival-b") {
  const profile = RIVAL_PROFILES[id]
  const own = world.organisms.filter((o) => o.speciesId === id)
  if (own.length === 0) return
  const affordable = (ability: AbilityId) =>
    profile.abilities.includes(ability) &&
    world.species[id].dna >= ABILITIES[ability].dnaCost + profile.dnaReserve &&
    abilityBlockedReason(world, id, ability) === null
  const use = (abilityId: AbilityId, position?: Point) =>
    applyGameplayAction(world, {
      type: "ACTIVATE_ABILITY",
      speciesId: id,
      abilityId,
      position,
    }).ok

  // Situation: colony centre, energy reserves, nearest enemy and relative strength.
  const home = {
    x: own.reduce((s, o) => s + o.position.x, 0) / own.length,
    y: own.reduce((s, o) => s + o.position.y, 0) / own.length,
  }
  const energyShare =
    own.reduce((s, o) => s + o.energy / phenotype(o.genome).maxEnergy, 0) /
    own.length
  const hungry = energyShare < HUNGRY_SHARE
  const enemy = nearest(
    home,
    world.organisms.filter((o) => o.speciesId !== id),
  )
  const enemyCount = enemy
    ? world.organisms.filter((o) => o.speciesId === enemy.speciesId).length
    : 0
  const strongEnough = own.length >= enemyCount * 0.7
  const enemyNear = (range: number) =>
    enemy !== null && dist2(home, enemy.position) < range ** 2

  // 1) Directed evolution: resolve an open offer toward the profile's preferred genes.
  const offer = openOffer(world, id)
  if (offer) {
    const score = (c: (typeof offer.choices)[number]) =>
      Object.entries(c.delta).reduce(
        (s, [gene, v]) =>
          s +
          (profile.geneWeights[gene as keyof typeof profile.geneWeights] ?? 0) *
            (v ?? 0),
        0,
      )
    const best = [...offer.choices].sort((a, b) => score(b) - score(a))[0]
    if (best)
      applyGameplayAction(world, {
        type: "SELECT_MUTATION",
        speciesId: id,
        mutationId: best.id,
      })
  }

  // 2) At most one ability per decision, so rivals never spam.
  if (profile.style === "hunter") {
    if (
      !hungry &&
      strongEnough &&
      enemyNear(HUNT_RANGE) &&
      affordable("bloodlust")
    )
      use("bloodlust")
    else if (!offer && affordable("directed-evolution"))
      use("directed-evolution")
  } else {
    if (enemyNear(THREAT_RANGE) && affordable("toxic-bloom"))
      use("toxic-bloom", enemy!.position)
    else if (
      energyShare >= MITOSIS_SHARE &&
      own.length < TUNING.speciesLimit &&
      affordable("mitosis")
    )
      use("mitosis")
    else if (!offer && affordable("directed-evolution"))
      use("directed-evolution")
  }

  // 3) Pheromones only to retreat. Markers recruit the whole colony, and every attract policy measured
  // worse than none: steering to food crowded one nutrient, steering into fights fed rival-a to
  // group mobbing (rival-a births 114 with no markers, 30 with attack markers).
  const threatened = enemyNear(THREAT_RANGE)
  if (threatened && (profile.style === "forager" || !strongEnough))
    mark(enemy!.position, "repel")

  function mark(position: Point, mode: "attract" | "repel") {
    applyGameplayAction(world, {
      type: "PLACE_PHEROMONE",
      speciesId: id,
      position: { x: position.x, y: position.y },
      mode,
    })
  }
}

export function runRivals(world: WorldState): void {
  const { gameplay } = ensureGameplay(world)
  const t = now(world)
  for (const id of SPECIES_IDS) {
    if (id === "player" || world.species[id].controller !== "ai") continue
    if (t < gameplay.rivalNextActAt[id]) continue
    gameplay.rivalNextActAt[id] = t + RIVAL_PROFILES[id].thinkSeconds
    think(world, id)
  }
}
