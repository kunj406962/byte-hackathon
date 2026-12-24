import { phenotype } from "../core/genetics"
import { hypot } from "../core/maths"
import type {
  AbilityId,
  Organism,
  Point,
  SpeciesId,
  Stance,
  WorldState,
} from "../core/types"
import { speciesLimit } from "../core/world"
import {
  abilityBlockedReason,
  applyGameplayAction,
  cooldownRemaining,
  now,
  openOffer,
} from "./actions"
import { mulberry32 } from "./rng"
import {
  ABILITIES,
  DIFFICULTY,
  PERSONALITY_PROFILES,
  TOXIC_BLOOM,
} from "./tuning"

const THREAT_RANGE = 140
const HUNT_RANGE = 200
/** An ability is used only when its situation scores at least this much. */
const WORTH_IT = 0.3

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

function centreOf(members: readonly Organism[]): Point {
  let x = 0
  let y = 0
  for (const o of members) {
    x += o.position.x
    y += o.position.y
  }
  return { x: x / members.length, y: y / members.length }
}

/** What a rival knows. All of it is on every player's screen too. */
function survey(world: WorldState, id: SpeciesId) {
  const { team } = world.species[id]!
  const own: Organism[] = []
  const hostile = new Map<SpeciesId, Organism[]>()
  for (const o of world.organisms) {
    if (o.speciesId === id) {
      own.push(o)
      continue
    }
    const species = world.species[o.speciesId]!
    if (species.team === team || species.controller === "neutral") continue
    const members = hostile.get(o.speciesId)
    if (members) members.push(o)
    else hostile.set(o.speciesId, [o])
  }
  if (own.length === 0) return null
  const home = centreOf(own)
  let energy = 0
  let health = 0
  for (const o of own) {
    const traits = phenotype(o.genome)
    energy += o.energy / traits.maxEnergy
    health += o.health / traits.maxHealth
  }
  let foe: Organism | null = null
  let foeD2 = Infinity
  let largest = 0
  for (const members of hostile.values()) {
    largest = Math.max(largest, members.length)
    for (const o of members) {
      const d2 = dist2(home, o.position)
      if (d2 < foeD2) {
        foeD2 = d2
        foe = o
      }
    }
  }
  const foeCount = foe ? hostile.get(foe.speciesId)!.length : 0
  return {
    own,
    home,
    hostile,
    energy: energy / own.length,
    health: health / own.length,
    foe,
    foeDistance: Math.sqrt(foeD2),
    foeCount,
    largest,
    strong: own.length >= foeCount * 0.7,
  }
}
type Survey = NonNullable<ReturnType<typeof survey>>

/** The rival cell with the most rivals and fewest friends around it: where poison pays. */
function bestTarget({ hostile, own }: Survey, radius: number) {
  const r2 = radius * radius
  let best: { at: Point; hits: number } | null = null
  for (const members of hostile.values())
    // A sample is enough: neighbours in a cluster score alike.
    for (let i = 0; i < members.length; i += 3) {
      const at = members[i]!.position
      let hits = 0
      for (const o of members) if (dist2(at, o.position) < r2) hits++
      for (const o of own) if (dist2(at, o.position) < r2) hits -= 0.5
      if (!best || hits > best.hits) best = { at, hits }
    }
  return best
}

/** How useful an ability is right now, 0 to 1, and where to put it. */
function appraise(
  world: WorldState,
  s: Survey,
  abilityId: AbilityId,
): { score: number; at?: Point } {
  const threatened = s.foeDistance < THREAT_RANGE
  const left = world.config.durationSeconds - now(world)
  switch (abilityId) {
    case "bloodlust":
      return {
        score:
          s.strong && s.energy > 0.4 && s.foeDistance < HUNT_RANGE ? 0.9 : 0,
      }
    case "mitosis":
      // Well-fed cells only, and only when the colony has room to grow.
      return {
        score:
          s.energy >= 0.55 && s.own.length < speciesLimit(world) * 0.9
            ? 0.75
            : 0,
      }
    case "toxic-bloom": {
      const target = bestTarget(s, TOXIC_BLOOM.radius)
      if (!target || target.hits < 4) return { score: 0 }
      return { score: Math.min(1, 0.4 + target.hits * 0.05), at: target.at }
    }
    case "directed-evolution":
      // Pays off over generations, so it is worthless at the end.
      return { score: left > 35 ? 0.55 : 0 }
    case "dormancy": {
      const famine = world.effects.some((e) => e.kind === "famine")
      return { score: s.energy < 0.22 || (famine && s.energy < 0.4) ? 0.8 : 0 }
    }
    case "biofilm":
      return {
        score: threatened && s.own.length > 5 ? (s.strong ? 0.5 : 0.85) : 0,
        at: s.home,
      }
    case "decoy":
      if (!s.foe || !threatened) return { score: 0 }
      // Beyond the attacker, so chasing it means turning away.
      return {
        score: s.strong ? 0.35 : 0.8,
        at: inside(world, {
          x: s.foe.position.x * 2 - s.home.x,
          y: s.foe.position.y * 2 - s.home.y,
        }),
      }
    case "migration": {
      const danger = world.hazards.some(
        (h) =>
          h.endsAt - world.time < 60 &&
          dist2(h.position, s.home) < (h.radius + 40) ** 2,
      )
      const goal = richestGround(world, s)
      if (!goal) return { score: 0 }
      return { score: danger ? 0.9 : s.energy < 0.4 ? 0.6 : 0, at: goal }
    }
    case "regeneration":
      return { score: s.health < 0.62 && s.energy > 0.35 ? 0.8 : 0 }
    case "conversion": {
      const poisoned = world.effects.some(
        (e) =>
          e.kind === "toxic-bloom" &&
          e.speciesId !== s.own[0]!.speciesId &&
          e.position &&
          dist2(e.position, s.home) < 95 ** 2,
      )
      return { score: poisoned ? 0.95 : s.energy < 0.5 ? 0.6 : 0.2, at: s.home }
    }
  }
}

function inside(world: WorldState, at: Point): Point {
  const { radius } = world.arena
  const dx = at.x - radius
  const dy = at.y - radius
  const scale = Math.min(1, (radius * 0.92) / (hypot(dx, dy) || 1))
  return { x: radius + dx * scale, y: radius + dy * scale }
}

/** Nearest hotspot or bloom that no rival is standing on. */
function richestGround(world: WorldState, s: Survey): Point | null {
  const sites = [
    ...world.hotspots,
    ...world.effects.filter((e) => e.kind === "nutrient-bloom"),
  ]
  let best: Point | null = null
  let bestD2 = Infinity
  for (const site of sites) {
    const at = site.position!
    const d2 = dist2(at, s.home)
    if (d2 > bestD2 || d2 < 60 ** 2) continue
    let crowd = 0
    for (const members of s.hostile.values())
      for (const o of members) if (dist2(at, o.position) < 70 ** 2) crowd++
    if (crowd > s.own.length * 0.4) continue
    best = at
    bestD2 = d2
  }
  return best
}

function chooseStance(
  world: WorldState,
  id: SpeciesId,
  s: Survey,
): Stance | null {
  const { personality } = world.species[id]!
  const threatened = s.foeDistance < THREAT_RANGE
  if (s.energy < 0.35) return "forage"
  switch (personality) {
    case "predator":
      return s.strong ? "hunt" : "balanced"
    case "colonizer":
      return threatened ? "balanced" : "spread"
    case "survivor":
      return threatened ? "defend" : "forage"
    case "hoarder":
      return threatened && !s.strong ? "defend" : "forage"
    case "scavenger":
      return s.foeCount < s.own.length * 0.5 ? "hunt" : "balanced"
    case "tactician":
      if (s.own.length > s.largest * 1.25) return "hunt"
      return threatened && !s.strong ? "defend" : "balanced"
  }
}

/** One decision, through the same validated commands, costs and cooldowns as a player. */
function think(world: WorldState, id: SpeciesId, random: () => number) {
  const species = world.species[id]!
  const profile = PERSONALITY_PROFILES[species.personality]
  const skill = DIFFICULTY[species.difficulty]
  const s = survey(world, id)
  if (!s) return

  // An open offer always gets an answer: the gene this personality wants most.
  const offer = openOffer(world, id)
  if (offer) {
    const value = (choice: (typeof offer.choices)[number]) =>
      Object.entries(choice.delta).reduce(
        (sum, [gene, points]) =>
          sum +
          (profile.geneWeights[gene as keyof typeof profile.geneWeights] ?? 0) *
            points,
        0,
      )
    const best = [...offer.choices].sort((a, b) => value(b) - value(a))[0]
    if (best)
      applyGameplayAction(world, {
        type: "SELECT_MUTATION",
        speciesId: id,
        mutationId: best.id,
      })
  }

  // Weaker opponents overlook their chance entirely; nothing is made cheaper for anyone.
  if (random() < skill.miss) return

  if (skill.plans) {
    const stance = chooseStance(world, id, s)
    if (
      stance &&
      stance !== species.stance &&
      cooldownRemaining(world, id, "stance") === 0
    )
      applyGameplayAction(world, { type: "SET_STANCE", speciesId: id, stance })
  }

  // At most one ability per decision, so rivals never spam.
  let pick: { abilityId: AbilityId; at?: Point; score: number } | null = null
  for (const abilityId of species.loadout) {
    if (abilityId === "directed-evolution" && offer) continue
    if (abilityBlockedReason(world, id, abilityId)) continue
    const { score: need, at } = appraise(world, s, abilityId)
    const urgent = need >= 0.8
    if (!urgent && species.dna < ABILITIES[abilityId].dnaCost + profile.reserve)
      continue
    const score = need * (profile.taste[abilityId] ?? 0.5)
    if (score >= WORTH_IT && (!pick || score > pick.score))
      pick = { abilityId, at, score }
  }
  if (pick)
    applyGameplayAction(world, {
      type: "ACTIVATE_ABILITY",
      speciesId: id,
      abilityId: pick.abilityId,
      position: pick.at,
    })

  // Pheromones only to retreat. Markers recruit the whole colony, and every attract policy measured
  // worse than none: steering to food crowded one nutrient, steering into fights fed the enemy.
  if (
    s.foe &&
    s.foeDistance < THREAT_RANGE &&
    (!s.strong || species.personality === "survivor")
  )
    applyGameplayAction(world, {
      type: "PLACE_PHEROMONE",
      speciesId: id,
      position: { ...s.foe.position },
      mode: "repel",
    })
}

export function runRivals(world: WorldState): void {
  const { gameplay } = world
  const t = now(world)
  for (const { id } of world.config.colonies) {
    // Read live: the server hands a colony to the AI when its player leaves.
    const species = world.species[id]!
    if (species.controller !== "ai" || t < gameplay.rivalNextActAt[id]!)
      continue
    const random = mulberry32((world.seed + gameplay.counter++ * 7919) >>> 0)
    gameplay.rivalNextActAt[id] =
      t +
      PERSONALITY_PROFILES[species.personality].thinkSeconds *
        DIFFICULTY[species.difficulty].pace *
        (0.9 + random() * 0.2)
    think(world, id, random)
  }
}
