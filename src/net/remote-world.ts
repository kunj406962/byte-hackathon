import { TUNING } from "../core/constants"
import { driftAt, FOOD_DRIFT } from "../core/environment"
import { phenotype } from "../core/genetics"
import type {
  MatchConfig,
  MatchResult,
  Organism,
  Pheromone,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "../core/types"
import { FOREVER } from "../core/world"
import { biomeOf, clampToArena, createMatchWorld } from "../core/world"
import { ABILITIES, PHEROMONE } from "../gameplay/tuning"
import { type Birth, type Frame, FrameDecoder, NO_ID } from "./codec"
import type { Intent, PrivateState } from "./protocol"

const TICKS_PER_MS = 1 / (TUNING.tick * 1000)
/** Playback runs this far behind the newest frame, hiding ordinary jitter. */
const DELAY_TICKS = 5
/** Beyond this the view jumps instead of catching up. */
const SNAP_TICKS = 45
const MAX_EXTRAPOLATION = 4
const GHOST_MS = 1500
/** A hidden tab draws nothing, so frames beyond this are applied instead of piling up. */
const MAX_QUEUED = 30

interface Tracked {
  organism: Organism
  /** Position at the last applied frame. */
  x: number
  y: number
}

/**
 * The online match as this client sees it: the server's frames played back slightly late and
 * smoothed, with the player's own commands shown at once until the server answers.
 */
export class RemoteWorld {
  private readonly state: WorldState
  private readonly viewerId: SpeciesId | null
  private readonly cells = new Map<number, Tracked>()
  private decoder = new FrameDecoder()
  private queue: Frame[] = []
  private ready = false
  private playTick = 0
  private newest = 0
  private newestAt = 0
  private jitterTicks = 0
  private renderedAt = 0
  private me: PrivateState | null = null
  private confirmed: Pheromone[] = []
  private ghosts: { n: number; marker: Pheromone; until: number }[] = []

  constructor(config: MatchConfig, viewerId: SpeciesId | null) {
    // The map comes from the seed, so only living things need to travel.
    this.state = createMatchWorld(config)
    this.state.match = { phase: "running", elapsedSeconds: 0 }
    this.viewerId = viewerId
  }

  /** False when the stream is broken and a keyframe is needed. */
  receive(buffer: ArrayBuffer, now: number): boolean {
    let frame: Frame
    try {
      frame = this.decoder.decode(buffer)
    } catch {
      // Half-read state is useless: refuse deltas until a keyframe arrives.
      this.decoder = new FrameDecoder()
      return false
    }
    if (frame.key) this.queue = []
    else if (!this.ready || frame.tick <= this.newest) return this.ready
    if (!frame.key && this.ready) {
      const variation = Math.abs(
        (now - this.newestAt) * TICKS_PER_MS - (frame.tick - this.newest),
      )
      this.jitterTicks += (Math.min(variation, 12) - this.jitterTicks) * 0.1
    } else this.jitterTicks = 0
    this.newest = frame.tick
    this.newestAt = now
    if (frame.key) {
      this.apply(frame)
      this.ready = true
      this.playTick = frame.tick
    } else {
      this.queue.push(frame)
      if (this.queue.length > MAX_QUEUED) this.apply(this.queue.shift()!)
    }
    return true
  }

  setPrivate(me: PrivateState) {
    this.me = me
    this.showPrivate()
  }

  private showPrivate() {
    const { me, viewerId, state } = this
    if (!me || !viewerId) return
    const species = state.species[viewerId]!
    species.dna = me.dna
    species.loadout = me.loadout
    state.gameplay.cooldowns[viewerId] = { ...me.cooldowns }
    state.gameplay.offers[viewerId] = me.offer
    state.gameplay.offspringModifier[viewerId] = me.shift
  }

  /** Shows a command's cost and marker immediately; the server's answer replaces the guess. */
  predict(n: number, intent: Intent, now: number) {
    const { viewerId, state } = this
    if (!viewerId) return
    const time = state.match.elapsedSeconds
    const cooldowns = state.gameplay.cooldowns[viewerId]!
    if (intent.type === "PLACE_PHEROMONE") {
      cooldowns.pheromone = time + PHEROMONE.placeCooldownSeconds
      this.ghosts.push({
        n,
        until: now + GHOST_MS,
        marker: {
          id: `ghost${n}`,
          speciesId: viewerId,
          position: intent.position,
          mode: intent.mode,
          radius: PHEROMONE.radius,
          expiresAt: FOREVER,
        },
      })
    } else if (
      intent.type === "ACTIVATE_ABILITY" &&
      intent.abilityId !== "directed-evolution"
    ) {
      const { dnaCost, cooldownSeconds } = ABILITIES[intent.abilityId]
      const species = state.species[viewerId]!
      species.dna = Math.max(0, species.dna - dnaCost)
      cooldowns[intent.abilityId] = time + cooldownSeconds
    }
  }

  /** A refused command: take back what `predict` showed. */
  reject(n: number) {
    this.ghosts = this.ghosts.filter((ghost) => ghost.n !== n)
    this.showPrivate()
  }

  /** The world at the playback clock. Call once per drawn frame. */
  view(now: number): WorldSnapshot {
    const { state } = this
    if (!this.ready || now === this.renderedAt) return state
    const elapsed = (now - this.renderedAt) * TICKS_PER_MS
    this.renderedAt = now

    // Follow the server clock, running a little fast or slow to absorb drift.
    const goal =
      this.newest +
      (now - this.newestAt) * TICKS_PER_MS -
      Math.min(12, DELAY_TICKS + this.jitterTicks * 2)
    const lead = goal - this.playTick
    if (Math.abs(lead) > SNAP_TICKS) this.playTick = goal
    else
      // A stalled stream can be a second behind; catch up before the backlog grows.
      this.playTick += elapsed * (1 + Math.min(2, Math.max(-0.25, lead * 0.06)))
    this.playTick = Math.min(this.playTick, this.newest + MAX_EXTRAPOLATION)
    // Never backwards: a frame already shown stays shown.
    this.playTick = Math.max(this.playTick, state.tick)

    let fresh = false
    while (this.queue[0] && this.queue[0].tick <= this.playTick) {
      const events = fresh ? state.events : []
      this.apply(this.queue.shift()!)
      // Catching up over several frames must not lose what happened in them.
      if (events.length > 0) state.events = [...events, ...state.events]
      fresh = true
    }

    const next = this.queue[0]
    if (next) {
      const share = (this.playTick - state.tick) / (next.tick - state.tick)
      for (const cell of next.cells) {
        const tracked = this.cells.get(cell.seq)
        if (!tracked) continue
        const { position } = tracked.organism
        position.x = tracked.x + (cell.x - tracked.x) * share
        position.y = tracked.y + (cell.y - tracked.y) * share
      }
    } else {
      const seconds = (this.playTick - state.tick) * TUNING.tick
      for (const { organism, x, y } of this.cells.values()) {
        organism.position.x = x + organism.velocity.x * seconds
        organism.position.y = y + organism.velocity.y * seconds
      }
    }
    state.time = this.playTick * TUNING.tick
    if (state.match.phase === "running")
      state.match.elapsedSeconds = Math.min(
        state.time,
        state.config.durationSeconds,
      )
    this.showMarkers(now)
    return state
  }

  private showMarkers(now: number) {
    this.ghosts = this.ghosts.filter(
      ({ until, marker }) =>
        until > now &&
        !this.confirmed.some(
          (p) =>
            p.speciesId === marker.speciesId &&
            p.mode === marker.mode &&
            p.position.x === marker.position.x &&
            p.position.y === marker.position.y,
        ),
    )
    this.state.pheromones = this.ghosts.length
      ? [...this.confirmed, ...this.ghosts.map(({ marker }) => marker)]
      : this.confirmed
  }

  private apply(frame: Frame) {
    const { state, cells } = this
    const { tail } = frame
    const passed = frame.key ? 0 : frame.tick - state.tick
    state.tick = frame.tick
    state.time = frame.tick * TUNING.tick
    if (frame.key) {
      cells.clear()
      state.nutrients = []
      state.history = []
      state.events = []
    }

    const species = Object.keys(state.species)
    for (const birth of frame.births)
      cells.set(birth.seq, {
        organism: born(birth, species[birth.species]!),
        x: 0,
        y: 0,
      })
    const alive = new Set<number>()
    state.organisms = []
    for (const cell of frame.cells) {
      const tracked = cells.get(cell.seq)
      if (!tracked) continue
      alive.add(cell.seq)
      const { organism } = tracked
      const { maxEnergy, maxHealth } = phenotype(organism.genome)
      tracked.x = organism.position.x = cell.x
      tracked.y = organism.position.y = cell.y
      organism.velocity.x = cell.vx
      organism.velocity.y = cell.vy
      if (cell.vx || cell.vy) organism.heading = Math.atan2(cell.vy, cell.vx)
      organism.energy = cell.energy * maxEnergy
      organism.health = cell.health * maxHealth
      organism.behavior = cell.behavior
      organism.targetId = cell.target === NO_ID ? null : `o${cell.target}`
      state.organisms.push(organism)
    }
    for (const seq of cells.keys()) if (!alive.has(seq)) cells.delete(seq)

    if (frame.eaten.length > 0) {
      const eaten = new Set(frame.eaten)
      state.nutrients = state.nutrients.filter(({ id }) => !eaten.has(id))
    }
    if (passed > 0 && biomeOf(state).current.kind !== "none")
      this.driftFood(passed)
    state.nutrients.push(...frame.food)

    if (tail.match) state.match = tail.match
    if (tail.species)
      for (const [id, shown] of Object.entries(tail.species))
        state.species[id] = { ...state.species[id]!, ...shown }
    if (tail.pheromones) this.confirmed = tail.pheromones
    if (tail.effects) state.effects = tail.effects
    if (tail.hazards) state.hazards = tail.hazards
    if (tail.hotspots) state.hotspots = tail.hotspots
    if (tail.clades) state.clades = tail.clades
    if (tail.discoveries) state.discoveries = tail.discoveries
    if (tail.counters) state.counters = tail.counters
    if (tail.samples)
      for (const sample of tail.samples)
        state.history.push({ ...sample, dna: {} })
    state.events = [
      ...(tail.events ?? []),
      ...frame.feeds.flatMap(({ organism, nutrient }) => {
        const eater = cells.get(organism)?.organism
        return eater
          ? {
              type: "feed" as const,
              organismId: eater.id,
              speciesId: eater.speciesId,
              nutrientId: `n${nutrient}`,
            }
          : []
      }),
    ]
  }

  /** The current is a pure function of place and time, so food drift is computed, not sent. */
  private driftFood(ticks: number) {
    const seconds = ticks * TUNING.tick * FOOD_DRIFT
    for (const nutrient of this.state.nutrients) {
      const drift = driftAt(this.state, nutrient.position)!
      nutrient.position = clampToArena(
        this.state,
        {
          x: nutrient.position.x + drift.x * seconds,
          y: nutrient.position.y + drift.y * seconds,
        },
        TUNING.nutrient.margin,
      )
    }
  }

  /** Shows the final state at once instead of waiting for playback to reach it. */
  finish(result: MatchResult, ticks: number) {
    const { state } = this
    const events = this.queue.flatMap((frame) => frame.tail.events ?? [])
    for (const frame of this.queue.splice(0)) this.apply(frame)
    state.events = events
    // Nothing moves after the end.
    this.ready = false
    state.match = {
      phase: "finished",
      elapsedSeconds: Math.min(
        ticks * TUNING.tick,
        state.config.durationSeconds,
      ),
      result,
    }
  }

  /** The full record, once the match is over and nothing needs hiding. */
  reveal(history: WorldState["history"], config: MatchConfig) {
    this.state.history = history
    this.state.config = config
  }
}

function born(birth: Birth, speciesId: SpeciesId): Organism {
  return {
    id: `o${birth.seq}`,
    seq: birth.seq,
    speciesId,
    position: { x: 0, y: 0 },
    velocity: { x: 0, y: 0 },
    heading: 0,
    genome: birth.genome,
    energy: 0,
    health: 0,
    generation: birth.generation,
    parentId: birth.parent === NO_ID ? null : `o${birth.parent}`,
    clade: birth.clade,
    bornTick: birth.bornTick,
    attackCooldown: 0,
    reproduceCooldown: 1,
    behavior: "explore",
    targetId: null,
    orderId: null,
    helpId: null,
    allies: 0,
    flock: { x: 0, y: 0 },
    align: { x: 0, y: 0 },
    kills: 0,
    killerId: null,
    lastHarm: "starvation",
  }
}
