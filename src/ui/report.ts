// The finished match as plain data. Copied once, because the world may be recycled while the player
// is still reading, and every sentence is computed from what happened.
import { ADAPTATIONS } from "@/core/genetics"
import type {
  Clade,
  DeathCause,
  Genome,
  HistorySample,
  MatchResult,
  SpeciesId,
  WorldSnapshot,
} from "@/core/types"
import { countPopulation, speciesStats } from "@/core/world"

import type { Losses, Observer } from "./observer"
import { CAUSE_TEXT, clock, geneShift, percent, plural } from "./text"

export interface ReportRow {
  id: SpeciesId
  name: string
  color: number
  team: number
  mine: boolean
  winner: boolean
  population: number
  peak: number
  births: number
  kills: number
  deaths: number
  generation: number
}

export interface Finding {
  title: string
  text: string
}

export interface Report {
  outcome: "win" | "loss" | "draw" | "watched"
  headline: string
  reason: string
  /** Living cells side by side, or "" when they decided nothing. */
  score: string
  elapsed: number
  /** Too little happened for graphs or lessons to mean anything. */
  brief: boolean
  focusId: SpeciesId
  teams: boolean
  rows: ReportRow[]
  history: HistorySample[]
  clades: Clade[]
  founder: Genome
  mean: Genome | null
  findings: Finding[]
}

const cellsIn = (sample: HistorySample) => {
  let total = 0
  for (const count of Object.values(sample.population)) total += count
  return total
}

const shareOf = (sample: HistorySample, id: SpeciesId) => {
  const total = cellsIn(sample)
  return total ? (sample.population[id] ?? 0) / total : 0
}

/** The steepest rise or fall in a colony's share of the dish over about fifteen seconds. */
export function turningPoint(
  history: readonly HistorySample[],
  id: SpeciesId,
): { from: number; to: number; before: number; after: number } | null {
  const window = 5
  let best = null
  let swing = 0.08
  for (let i = window; i < history.length; i++) {
    const before = shareOf(history[i - window]!, id)
    const after = shareOf(history[i]!, id)
    const change = Math.abs(after - before)
    if (change <= swing || change * cellsIn(history[i]!) < NOTABLE_CELLS)
      continue
    swing = change
    best = {
      from: history[i - window]!.time,
      to: history[i]!.time,
      before,
      after,
    }
  }
  return best
}

const BRIEF_SECONDS = 15

/** Fewer cells than this are noise, not a story. */
const NOTABLE_CELLS = 5
/** Advice needs a pattern: this many cells lost the same way. */
const ADVICE_LOSSES = 10

const leaderOf = (sample: HistorySample) =>
  Object.entries(sample.population).reduce<[SpeciesId | null, number]>(
    (top, [id, count]) =>
      count > top[1] ? [id, count] : count === top[1] ? [null, count] : top,
    [null, 0],
  )[0]

const ADVICE: Record<DeathCause, string> = {
  starvation:
    "More metabolism, the Harvest priority or a feeding ground would help.",
  combat: "Biofilm, the Survive priority or a faster strain would help.",
  toxin: "Resilience, Migration or Conversion would help.",
  hazard: "Watch for marked water, and move the colony with your marker.",
}

function lossFinding(
  world: WorldSnapshot,
  id: SpeciesId,
  losses: Losses | null,
): Finding | null {
  const { deaths, starvations } = world.counters[id]!
  if (deaths === 0) return { title: "Losses", text: "Not one cell was lost." }
  if (deaths < NOTABLE_CELLS)
    return { title: "Losses", text: `Only ${plural(deaths, "cell")} died.` }
  if (!losses)
    return {
      title: "Losses",
      text: `${plural(deaths, "cell")} died, ${starvations} of starvation.`,
    }
  const causes = (Object.entries(losses.causes) as [DeathCause, number][])
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
  const [main, count] = causes[0]!
  const [killer] = Object.entries(losses.killers).sort((a, b) => b[1] - a[1])
  const rest = causes
    .slice(1)
    .map(([cause, n]) => `${n} ${CAUSE_TEXT[cause]}`)
    .join(", ")
  return {
    title: "Losses",
    text: [
      `${count} of ${deaths} dead cells were lost ${CAUSE_TEXT[main]} (${percent(count / deaths)})${rest ? `; ${rest}` : ""}.`,
      killer && main === "combat"
        ? `${world.species[killer[0]]?.name ?? "Wildlife"} killed ${killer[1]}.`
        : "",
      count >= ADVICE_LOSSES && count / deaths >= 0.4 ? ADVICE[main] : "",
    ]
      .filter(Boolean)
      .join(" "),
  }
}

export function findingsFor(
  world: WorldSnapshot,
  id: SpeciesId,
  losses: Losses | null,
  own = true,
): Finding[] {
  const { history } = world
  const findings: (Finding | null)[] = []
  const turn = turningPoint(history as readonly HistorySample[], id)
  if (turn) {
    const rose = turn.after > turn.before
    const at = (time: number) =>
      history.find((s) => s.time === time) as HistorySample
    const other = Object.keys(world.counters)
      .filter((rival) => rival !== id && rival in at(turn.to).population)
      .map((rival) => ({
        rival,
        change:
          at(turn.to).population[rival]! - at(turn.from).population[rival]!,
      }))
      .sort((a, b) => (rose ? a.change - b.change : b.change - a.change))[0]
    const note =
      other && (rose ? other.change < 0 : other.change > 0)
        ? ` ${world.species[other.rival]!.name} ${rose ? "lost" : "gained"} ${plural(Math.abs(other.change), "cell")} in the same time.`
        : ""
    findings.push({
      title: "Turning point",
      text: `From ${clock(turn.from)} to ${clock(turn.to)} ${own ? "your colony" : world.species[id]!.name} went from ${percent(turn.before)} to ${percent(turn.after)} of the dish.${note}`,
    })
  }
  const leaders = history.map((s) => leaderOf(s as HistorySample))
  const led = leaders.lastIndexOf(id)
  if (led >= 0) {
    let start = led
    while (start > 0 && leaders[start - 1] === id) start--
    findings.push({
      title: "The lead",
      text:
        led === leaders.length - 1
          ? `Took the lead at ${clock(history[start]!.time)} and kept it.`
          : `Last held the lead at ${clock(history[led]!.time)}.`,
    })
  } else if (history.length)
    findings.push({ title: "The lead", text: "Never led by population." })
  findings.push(lossFinding(world, id, losses))

  const mine = world.clades.filter((clade) => clade.speciesId === id)
  const branch = mine
    .filter((clade) => clade.parentId !== null)
    .sort((a, b) => b.peak - a.peak)[0]
  const { founder } = mine[0]!
  findings.push({
    title: "Strongest branch",
    text: !branch
      ? "No branch formed: offspring stayed close to the founders."
      : branch.peak < NOTABLE_CELLS
        ? `The founders' own line. Branches appeared, but none passed ${plural(branch.peak, "cell")}.`
        : `${branch.name} peaked at ${plural(branch.peak, "cell")}, with ${branch.alive} alive at the end. Against the founders it carried ${geneShift(branch.founder, founder, 3)}.`,
  })
  const found = world.discoveries[id] ?? []
  if (found.length)
    findings.push({
      title: "Adaptations",
      text: `Cells expressed ${found.map((a) => ADAPTATIONS[a].name).join(", ")}.`,
    })
  return findings.filter((finding) => finding !== null)
}

export function buildReport(
  world: WorldSnapshot,
  viewerId: SpeciesId | null,
  focusId: SpeciesId,
  observer: Pick<Observer, "losses">,
): Report {
  const result = (
    world.match.phase === "finished"
      ? world.match.result
      : { reason: "time", winnerIds: [], population: countPopulation(world) }
  ) as MatchResult
  const winners = result.winnerIds
  const winningTeams = new Set(winners.map((id) => world.species[id]!.team))
  const teams =
    new Set(world.config.colonies.map(({ team }) => team)).size <
    world.config.colonies.length
  const outcome =
    viewerId === null
      ? "watched"
      : winningTeams.size !== 1
        ? "draw"
        : winningTeams.has(world.species[viewerId]!.team)
          ? "win"
          : "loss"
  const [first] = winners
  const quitters = world.config.colonies
    .map(({ id }) => id)
    .filter((id) => !winners.includes(id))
  const elapsed = world.match.elapsedSeconds
  const brief = elapsed < BRIEF_SECONDS
  const stats = speciesStats(world)
  const headline =
    winners.length === 0
      ? "Nothing survived"
      : winningTeams.size > 1
        ? "A draw"
        : outcome === "win"
          ? teams
            ? "Your team wins"
            : "You win"
          : teams
            ? `Team ${world.species[first!]!.team + 1} wins`
            : `${world.species[first!]!.name} wins`
  const rows = world.config.colonies
    .map(({ id }): ReportRow => {
      const c = world.counters[id]!
      return {
        id,
        name: world.species[id]!.name,
        color: world.species[id]!.color,
        team: world.species[id]!.team,
        mine: id === viewerId,
        winner: winners.includes(id),
        population: result.population[id] ?? 0,
        peak: Math.max(
          result.population[id] ?? 0,
          ...world.history.map((s) => s.population[id] ?? 0),
        ),
        births: c.births,
        kills: c.kills,
        deaths: c.deaths,
        generation: stats[id]!.maxGeneration,
      }
    })
    // Winners first: whoever forfeits can still hold the most cells.
    .sort(
      (a, b) =>
        Number(winners.includes(b.id)) - Number(winners.includes(a.id)) ||
        b.population - a.population,
    )
  const sides = new Map<number, number>()
  for (const { team, population } of rows)
    sides.set(team, (sides.get(team) ?? 0) + population)
  const [best, next] = [...sides.values()].sort((a, b) => b - a)
  return {
    outcome,
    headline,
    score:
      result.reason === "forfeit" || next === undefined
        ? ""
        : `${best} cells to ${next} after ${clock(elapsed)}.`,
    reason:
      result.reason === "forfeit"
        ? quitters.includes(viewerId ?? "")
          ? "You were away too long, which forfeits a rated duel."
          : `${quitters.map((id) => world.species[id]!.name).join(" and ")} left the match.`
        : result.reason === "elimination"
          ? "Only one side was left alive."
          : "Most living cells when time ran out.",
    elapsed,
    brief,
    focusId,
    teams,
    rows,
    history: structuredClone(world.history) as HistorySample[],
    clades: structuredClone(world.clades) as Clade[],
    founder: { ...world.species[focusId]!.genome },
    mean: stats[focusId]!.count ? stats[focusId]!.genome : null,
    findings: brief
      ? []
      : findingsFor(
          world,
          focusId,
          observer.losses(world, focusId),
          focusId === viewerId,
        ),
  }
}
