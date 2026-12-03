import type {
  AbilityId,
  DeathCause,
  Genome,
  PheromoneMode,
  Point,
  SpeciesId,
} from "./types"

export const SWARM_ID = "swarm"
export const PLAYER_ACTION_EVENT = `#${SWARM_ID}:playerAction`

export type PlayerAction =
  | { type: "START_MATCH"; genome: Genome; seed?: number }
  | { type: "RESET_MATCH" }
  | {
      type: "PLACE_PHEROMONE"
      speciesId: SpeciesId
      position: Point
      mode: PheromoneMode
    }
  | {
      type: "ACTIVATE_ABILITY"
      speciesId: SpeciesId
      abilityId: AbilityId
      position?: Point
    }
  | { type: "SELECT_MUTATION"; speciesId: SpeciesId; mutationId: string }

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
