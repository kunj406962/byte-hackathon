// Stand-ins for people: they see what a player sees, act at a person's pace and go through the same
// commands. Every style plays the same strain, so differences between them are differences in play.
import type { TacticalAction } from "../../src/core/events"
import { phenotype } from "../../src/core/genetics"
import type {
  AbilityId,
  Organism,
  PheromoneMode,
  Point,
  SpeciesId,
  Stance,
  WorldState,
} from "../../src/core/types"
import { abilityBlockedReason, openOffer } from "../../src/gameplay/actions"
import { mulberry32 } from "../../src/gameplay/rng"

/** Abilities alone, then with one kind of signal each, then all together: which are worth giving? */
export const STYLES = [
  "idle",
  "random",
  "cast",
  "surge",
  "rescue",
  "strike",
  "graze",
  "captain",
] as const
export type Style = (typeof STYLES)[number]

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const within = <T extends { position: Point }>(
  items: readonly T[],
  at: Point,
  radius: number,
) => items.filter((o) => dist(o.position, at) < radius)

export interface Hand {
  /** Seconds between decisions. */
  pace: number
  act(world: WorldState): TacticalAction[]
}

export function hand(style: Style, id: SpeciesId, seed: number): Hand {
  const random = mulberry32(seed * 31 + 7)
  const call = (
    position: Point,
    mode: PheromoneMode = "attract",
    from?: Point,
  ): TacticalAction => ({
    type: "PLACE_PHEROMONE",
    speciesId: id,
    position: { ...position },
    mode,
    ...(from && { from: { ...from } }),
  })
  const cast = (abilityId: AbilityId, position?: Point): TacticalAction => ({
    type: "ACTIVATE_ABILITY",
    speciesId: id,
    abilityId,
    position,
  })

  function look(world: WorldState) {
    const own: Organism[] = []
    const foes: Organism[] = []
    const { team } = world.species[id]!
    for (const o of world.organisms) {
      const them = world.species[o.speciesId]!
      if (o.speciesId === id) own.push(o)
      else if (them.team !== team && them.controller !== "neutral") foes.push(o)
    }
    return { own, foes }
  }
  /** The most food near some of our cells that rivals are not already eating. */
  function pasture(world: WorldState, own: Organism[], foes: Organism[]) {
    let best: Point | null = null
    let most = 3
    for (const n of world.nutrients) {
      const mine = within(own, n.position, 200).length
      if (mine < 4) continue
      const value =
        within(world.nutrients, n.position, 70).length -
        within(own, n.position, 70).length * 0.7 -
        within(foes, n.position, 90).length
      if (value > most) {
        most = value
        best = n.position
      }
    }
    return best
  }
  /** A few rival cells on their own that we clearly outnumber. */
  function quarry(own: Organism[], foes: Organism[]) {
    let best: Point | null = null
    let most = 0
    for (const foe of foes) {
      const mine = within(own, foe.position, 180).length
      const pack = within(foes, foe.position, 90).length
      if (mine < pack * 2 || mine < 5) continue
      const value = pack / (1 + dist(foe.position, own[0]!.position) / 300)
      if (value > most) {
        most = value
        best = foe.position
      }
    }
    return best
  }

  const energyOf = (own: Organism[]) =>
    own.reduce((s, o) => s + o.energy / phenotype(o.genome).maxEnergy, 0) /
    own.length

  /** A group in trouble falls back on the rest of the colony. */
  function rescue(own: Organism[], foes: Organism[]) {
    const trouble = own.find((o) => {
      if (o.behavior !== "flee" && o.behavior !== "defend") return false
      const friends = within(own, o.position, 80).length
      return friends > 2 && within(foes, o.position, 80).length > friends * 1.5
    })
    if (!trouble) return null
    const safety = (o: Organism) =>
      within(own, o.position, 90).length -
      within(foes, o.position, 90).length * 2
    const home = [...own].sort((a, b) => safety(b) - safety(a))[0]!
    return dist(home.position, trouble.position) > 90
      ? call(home.position, "hold", trouble.position)
      : null
  }

  function contest(world: WorldState, own: Organism[], foes: Organism[]) {
    const surge = world.hotspots
      .filter((h) => h.surge && h.surge.closesAt - world.time > 3)
      .map((h) => ({
        at: h.position,
        far: Math.min(...own.map((o) => dist(o.position, h.position))),
        mine: within(own, h.position, h.radius).length,
        theirs: within(foes, h.position, h.radius).length,
      }))
      .sort((a, b) => a.far - b.far)[0]
    return surge &&
      surge.far < 260 &&
      surge.theirs < own.length * 0.6 &&
      surge.mine < surge.theirs + 5
      ? call(surge.at, surge.theirs > 2 ? "hunt" : "attract")
      : null
  }

  function strike(own: Organism[], foes: Organism[]) {
    const prey = energyOf(own) > 0.4 ? quarry(own, foes) : null
    return prey && call(prey, "hunt")
  }

  function graze(world: WorldState, own: Organism[], foes: Organism[]) {
    const field = pasture(world, own, foes)
    return field && call(field)
  }

  function abilities(world: WorldState, own: Organism[], foes: Organism[]) {
    const ready = (a: AbilityId) => !abilityBlockedReason(world, id, a)
    const out: TacticalAction[] = []
    const fighting = own.filter(
      (o) => o.behavior === "hunt" || o.behavior === "defend",
    ).length
    const fed = own.filter(
      (o) => o.energy > phenotype(o.genome).maxEnergy * 0.5,
    ).length
    if (fighting >= 5 && ready("bloodlust")) out.push(cast("bloodlust"))
    else if (fed > own.length * 0.5 && ready("mitosis"))
      out.push(cast("mitosis"))
    else if (ready("toxic-bloom")) {
      const at = foes.find(
        (f) => within(foes, f.position, 70).length >= 6,
      )?.position
      if (at) out.push(cast("toxic-bloom", { ...at }))
    } else if (
      world.match.elapsedSeconds < 130 &&
      ready("directed-evolution") &&
      world.species[id]!.dna >= 8
    )
      out.push(cast("directed-evolution"))
    return out
  }

  return {
    pace: 2.5,
    act(world) {
      if (style === "idle") return []
      const { own, foes } = look(world)
      if (!own.length) return []
      const out: TacticalAction[] = []
      const offer = openOffer(world, id)
      if (offer)
        out.push({
          type: "SELECT_MUTATION",
          speciesId: id,
          mutationId:
            offer.choices[Math.floor(random() * offer.choices.length)]!.id,
        })
      if (style === "random") {
        const angle = random() * 6.283
        const { radius } = world.arena
        const reach = Math.sqrt(random()) * radius * 0.95
        const at = {
          x: radius + Math.cos(angle) * reach,
          y: radius + Math.sin(angle) * reach,
        }
        out.push(call(at))
        const { loadout } = world.species[id]!
        out.push(cast(loadout[Math.floor(random() * loadout.length)]!, at))
        return out
      }
      const uses = (skill: Style) => style === skill || style === "captain"
      if (style === "captain") {
        const stance: Stance = energyOf(own) < 0.35 ? "forage" : "balanced"
        if (stance !== world.species[id]!.stance)
          out.push({ type: "SET_STANCE", speciesId: id, stance })
      }
      // One signal per decision, the most urgent first.
      const signal =
        (uses("rescue") && rescue(own, foes)) ||
        (uses("surge") && contest(world, own, foes)) ||
        (uses("strike") && strike(own, foes)) ||
        (uses("graze") && graze(world, own, foes))
      if (signal) out.push(signal)
      out.push(...abilities(world, own, foes))
      return out
    },
  }
}
