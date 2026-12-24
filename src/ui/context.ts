// What a screen may use. Screens hold their own drafts and never talk to each other directly.
import type { TemplateResult } from "lit-html"

import type {
  AppServices,
  DrawPortrait,
  MatchRecord,
  ReplayFile,
  Settings,
} from "@/app/contracts"
import type { AbilityId, Genome, MatchConfig } from "@/core/types"

import type { Challenge } from "./challenges"
import type { Route } from "./routes"
import type { Sound } from "./sound"

/** A colony ready to play: what the lab edits and every mode brings to a match. */
export interface Strain {
  /** Saved strains only. */
  id?: string
  name: string
  genome: Genome
  loadout: AbilityId[]
}

export interface MatchInfo {
  mode: MatchRecord["mode"] | "tutorial" | "replay" | "ambient"
  ranked: boolean
  title: string
  challenge?: Challenge
  /** Starts the same match again; absent online, where the room decides. */
  again?: () => void
  /** Where leaving goes. */
  exit: Route
}

export interface Confirmation {
  title: string
  text: string
  confirm: string
  cancel?: string
  danger?: boolean
  action: () => void
  /** Runs when the player backs out. */
  dismissed?: () => void
}

export interface Ui {
  readonly services: AppServices
  readonly sound: Sound
  readonly strain: Strain
  useStrain(strain: Strain): void
  /** Draws again on the next frame. */
  refresh(): void
  go(route: Route, replace?: boolean): void
  startLocal(config: MatchConfig, info: MatchInfo): void
  openReplay(file: ReplayFile): void
  confirm(options: Confirmation): void
  changeSettings(patch: Partial<Settings>): void
  /** Says something once to screen readers. */
  announce(text: string): void
  /** Canvases redrawn every frame for idle motion. */
  readonly portraits: Map<HTMLCanvasElement, Parameters<DrawPortrait>[1]>
}

export interface Screen {
  title: string
  view(): TemplateResult
  /** Runs when the route becomes this screen. */
  enter?(): void
  leave?(): void
}
