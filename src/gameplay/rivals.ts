import { TUNING } from "../core/constants"
import { phenotype } from "../core/genetics"
import { hypot } from "../core/maths"
import type {
  AbilityId,
  Organism,
  PheromoneMode,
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
  CONVERSION,
  DIFFICULTY,
  PERSONALITY_PROFILES,
  TOXIC_BLOOM,
} from "./tuning"

/** Cells within this distance of a point count as being there. */
const SITE = 110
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
  let energy = 0
  let fed = 0
  let hurt = 0
  const front: Organism[] = []
  const running: Organism[] = []
  for (const o of own) {
    const { maxEnergy, maxHealth } = phenotype(o.genome)
    const share = o.energy / maxEnergy
    energy += share
    if (share >= TUNING.mitosisMinShare) fed++
    if (o.health < maxHealth * 0.6) hurt++
    if (o.behavior === "hunt" || o.behavior === "defend") front.push(o)
    else if (o.behavior === "flee") running.push(o)
  }
  let largest = 0
  for (const members of hostile.values())
    largest = Math.max(largest, members.length)
  return {
    own,
    home: centreOf(own),
    hostile,
    largest,
    energy: energy / own.length,
    /** Cells able to divide on the spot. */
    fed,
    hurt,
    /** Cells attacking or holding their ground, and cells running away. */
    front,
    running,
    /** Share of the colony in contact with an enemy. */
    pressure: (front.length + running.length) / own.length,
    /** More of its cells stand than run. */
    winning: front.length > running.length,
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

/** Poison, frost or an eruption that covers a point now or is about to. */
const dangerous = (world: WorldState, team: number, at: Point) =>
  world.hazards.some((h) => dist2(h.position, at) < h.radius ** 2) ||
  world.effects.some(
    (e) =>
      e.kind === "toxic-bloom" &&
      world.species[e.speciesId ?? ""]?.team !== team &&
      dist2(e.position!, at) < e.radius! ** 2,
  )

/** Meals within reach of a point, less one for every rival cell already there. */
function pickings(world: WorldState, { hostile }: Survey, at: Point) {
  let value = 0
  for (const n of world.nutrients)
    if (dist2(n.position, at) < SITE ** 2) value += n.energy / 15
  for (const members of hostile.values())
    for (const o of members) if (dist2(o.position, at) < SITE ** 2) value--
  return value
}

/** The feeding ground with the most to gain, if any beats staying. */
function richestGround(world: WorldState, id: SpeciesId, s: Survey) {
  const { team } = world.species[id]!
  let best: Point | null = null
  let most = pickings(world, s, s.home) + 4
  for (const { position } of [
    ...world.hotspots,
    ...world.effects.filter((e) => e.kind === "nutrient-bloom"),
  ]) {
    if (dangerous(world, team, position!)) continue
    const value = pickings(world, s, position!)
    if (value <= most) continue
    most = value
    best = position!
  }
  return best
}

/** The nearest hotspot this colony does not hold and could take. */
function openHotspot(world: WorldState, id: SpeciesId, s: Survey) {
  const { team } = world.species[id]!
  let best: Point | null = null
  let nearest = 320 ** 2
  for (const { position, ownerId } of world.hotspots) {
    if (ownerId === id || dangerous(world, team, position)) continue
    const d2 = dist2(position, s.home)
    if (d2 >= nearest) continue
    let guards = 0
    for (const members of s.hostile.values())
      for (const o of members)
        if (dist2(o.position, position) < SITE ** 2) guards++
    if (guards * 2 > s.own.length) continue
    nearest = d2
    best = position
  }
  return best
}

function nearestFoe(s: Survey, to: Point) {
  let best = to
  let nearest = Infinity
  for (const members of s.hostile.values())
    for (const { position } of members) {
      const d2 = dist2(position, to)
      if (d2 >= nearest) continue
      nearest = d2
      best = position
    }
  return best
}

/** The centre of the nearest colony this one clearly outnumbers. */
function prey(s: Survey) {
  let best: Point | null = null
  let nearest = 360 ** 2
  for (const members of s.hostile.values()) {
    if (members.length * 1.3 > s.own.length) continue
    const at = centreOf(members)
    const d2 = dist2(at, s.home)
    if (d2 >= nearest) continue
    nearest = d2
    best = at
  }
  return best
}

/** How useful an ability is right now, 0 to 1, and where to put it. */
function appraise(
  world: WorldState,
  id: SpeciesId,
  s: Survey,
  abilityId: AbilityId,
): { score: number; at?: Point } {
  const { personality, team } = world.species[id]!
  const left = world.config.durationSeconds - now(world)
  switch (abilityId) {
    case "bloodlust":
      // Six seconds of rage are wasted unless the fight is on and going well.
      return {
        score: s.winning && s.front.length >= 5 && s.energy > 0.3 ? 0.9 : 0,
      }
    case "mitosis": {
      const room = speciesLimit(world) - s.own.length
      if (s.fed < 5 || room < 5) return { score: 0 }
      // The match is won on cells, so whatever can still divide at the end should.
      if (left < 14) return { score: 1 }
      return { score: s.fed >= s.own.length * 0.45 ? 0.75 : 0 }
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
      const safe = !dangerous(world, team, s.home)
      return {
        score:
          safe && (s.energy < 0.18 || (famine && s.energy < 0.3)) ? 0.8 : 0,
      }
    }
    case "biofilm": {
      const line = s.winning ? s.front : [...s.front, ...s.running]
      return {
        score: line.length >= 5 ? (s.winning ? 0.6 : 0.85) : 0,
        at: line.length ? centreOf(line) : undefined,
      }
    }
    case "decoy": {
      if (s.running.length < 4) return { score: 0 }
      // On the far side of whoever is chasing, so taking the bait means turning away.
      const at = centreOf(s.running)
      return {
        score: Math.min(1, 0.5 + s.running.length / s.own.length),
        at: inside(world, { x: at.x * 2 - s.home.x, y: at.y * 2 - s.home.y }),
      }
    }
    case "migration": {
      if (dangerous(world, team, s.home) || s.energy < 0.3) {
        const at = richestGround(world, id, s)
        return at ? { score: 0.9, at } : { score: 0 }
      }
      if (s.energy < 0.45 || s.pressure > 0.3) return { score: 0 }
      const at =
        personality === "predator"
          ? prey(s)
          : personality === "hoarder"
            ? openHotspot(world, id, s)
            : null
      return at ? { score: 0.7, at } : { score: 0 }
    }
    case "regeneration":
      return { score: s.hurt >= 6 && s.energy > 0.3 ? 0.8 : 0 }
    case "conversion":
      return bestFeast(world, id, s)
  }
}

/** Poison to turn, or bodies to enrich, where this colony will be the one to eat. */
function bestFeast(world: WorldState, id: SpeciesId, s: Survey) {
  const { team } = world.species[id]!
  const r2 = CONVERSION.radius ** 2
  let best = { score: s.energy < 0.35 ? 0.45 : 0, at: s.home }
  const weigh = (at: Point, base: number) => {
    let mine = 0
    let theirs = 0
    let meat = 0
    for (const o of s.own) if (dist2(o.position, at) < r2) mine++
    for (const members of s.hostile.values())
      for (const o of members) if (dist2(o.position, at) < r2) theirs++
    if (mine < 4 || mine < theirs) return
    for (const n of world.nutrients)
      if (n.corpse && dist2(n.position, at) < r2) meat += n.energy
    const score = Math.min(1, base + meat / 150)
    if (score > best.score) best = { score, at }
  }
  for (const e of world.effects)
    if (
      e.kind === "toxic-bloom" &&
      world.species[e.speciesId ?? ""]?.team !== team
    )
      weigh(e.position!, 0.6)
  for (const n of world.nutrients) if (n.corpse) weigh(n.position, 0)
  return best
}

function inside(world: WorldState, at: Point): Point {
  const { radius } = world.arena
  const dx = at.x - radius
  const dy = at.y - radius
  const scale = Math.min(1, (radius * 0.92) / (hypot(dx, dy) || 1))
  return { x: radius + dx * scale, y: radius + dy * scale }
}

function chooseStance(world: WorldState, id: SpeciesId, s: Survey): Stance {
  const { personality } = world.species[id]!
  const pressed = s.pressure > 0.35
  const beaten = pressed && !s.winning
  switch (personality) {
    case "predator":
      return s.energy < 0.25 || beaten ? "balanced" : "hunt"
    case "colonizer":
      return pressed ? "forage" : "breed"
    case "survivor":
      return pressed ? "defend" : "forage"
    case "hoarder":
      return beaten ? "defend" : "forage"
    case "scavenger":
      return s.winning && s.energy > 0.35 ? "balanced" : "forage"
    case "tactician":
      if (beaten) return "forage"
      return s.own.length > s.largest * 1.2 ? "hunt" : "breed"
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
    const { score: need, at } = appraise(world, id, s, abilityId)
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

  if (skill.plans && random() < profile.steers) {
    const signal = chooseSignal(world, id, s)
    if (signal)
      applyGameplayAction(world, {
        type: "PLACE_PHEROMONE",
        speciesId: id,
        ...signal,
      })
  }
}

/** Cells of a list within `reach` of a point. */
const around = (cells: readonly Organism[], at: Point, reach: number) => {
  let count = 0
  for (const o of cells) if (dist2(o.position, at) < reach * reach) count++
  return count
}

/** The most useful order for part of the colony, or none: a signal that gains nothing costs meals. */
function chooseSignal(
  world: WorldState,
  id: SpeciesId,
  s: Survey,
): { position: Point; mode: PheromoneMode; from?: Point } | null {
  const foes = [...s.hostile.values()].flat()
  // A group that is losing falls back on the rest; with nowhere to go it scatters.
  if (s.running.length >= 4 && !s.winning) {
    const from = centreOf(s.running)
    if (dist2(from, s.home) > SITE ** 2)
      return { position: s.home, mode: "hold", from }
    return { position: { ...nearestFoe(s, from) }, mode: "repel" }
  }
  let best: { at: Point; theirs: number } | null = null
  let nearest = 280 ** 2
  for (const { surge, position, radius } of world.hotspots) {
    if (!surge || surge.closesAt - world.time < 3) continue
    const mine = around(s.own, position, radius)
    const theirs = around(foes, position, radius)
    if (mine >= theirs + 5 || theirs > s.own.length * 0.5) continue
    for (const o of s.own) {
      const d2 = dist2(o.position, position)
      if (d2 >= nearest) continue
      nearest = d2
      best = { at: position, theirs }
    }
  }
  if (best)
    return {
      position: { ...best.at },
      mode: best.theirs > 2 ? "hunt" : "attract",
    }
  if (world.species[id]!.stance !== "hunt" || s.energy < 0.4) return null
  // Strays: a few rivals that many of our cells can reach at once.
  let quarry: Point | null = null
  let most = 0
  for (let i = 0; i < foes.length; i += 2) {
    const at = foes[i]!.position
    const pack = around(foes, at, 90)
    const mine = around(s.own, at, 180)
    if (mine < 5 || mine < pack * 2 || pack <= most) continue
    most = pack
    quarry = at
  }
  return quarry && { position: { ...quarry }, mode: "hunt" }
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
