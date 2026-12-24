import type {
  AbilityId,
  DeathCause,
  Genome,
  MatchConfig,
  PheromoneMode,
  Point,
  SpeciesId,
  Stance,
} from "./types"

export const SWARM_ID = "swarm"
export const PLAYER_ACTION_EVENT = `#${SWARM_ID}:playerAction`

export type PlayerAction =
  /** The classic trio, or any valid `config`. */
  | { type: "START_MATCH"; genome: Genome; seed?: number }
  | { type: "START_MATCH"; config: MatchConfig }
  | { type: "RESET_MATCH" }
  | {
      type: "PLACE_PHEROMONE"
      speciesId: SpeciesId
      position: Point
      mode: PheromoneMode
      /** Where the group is picked up; without it the nearest cells answer. */
      from?: Point
    }
  | {
      type: "ACTIVATE_ABILITY"
      speciesId: SpeciesId
      abilityId: AbilityId
      position?: Point
    }
  | { type: "SELECT_MUTATION"; speciesId: SpeciesId; mutationId: string }
  | { type: "SET_STANCE"; speciesId: SpeciesId; stance: Stance }
  /** Match server only: the AI covers for a player who left, and hands back when they return. */
  | { type: "SET_CONTROLLER"; speciesId: SpeciesId; controller: "human" | "ai" }
  /** Sandbox matches only. */
  | { type: "SANDBOX_TOOL"; tool: SandboxTool; position?: Point }

export type SandboxTool = "food" | "vent" | "frost" | "toxin" | "famine" | "dna"

/** Commands that act inside a running match, in the order replays store them. */
export type TacticalAction = Exclude<
  PlayerAction,
  { type: "START_MATCH" | "RESET_MATCH" }
>

/** One accepted command and the tick it was applied after. */
export interface AppliedCommand {
  tick: number
  action: TacticalAction
}

export interface SimulationEvents {
  organismFeed: { organismId: string; speciesId: SpeciesId; nutrientId: string }
  organismBirth: { organismId: string; speciesId: SpeciesId; parentId: string }
  organismDeath: {
    organismId: string
    speciesId: SpeciesId
    cause: DeathCause
    killerId: string | null
    killerSpeciesId: SpeciesId | null
  }
}
