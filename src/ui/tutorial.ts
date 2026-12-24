// Six things to do and a send-off, on a real match. Each step waits until the player has done it.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { Session } from "@/app/contracts"
import type { AbilityId, WorldSnapshot } from "@/core/types"
import { ABILITIES, DEFAULT_LOADOUT } from "@/gameplay/tuning"

import { PLAYER_ID, soloConfig } from "./challenges"
import type { Ui } from "./context"
import { PRESETS } from "./parts"
import { ABILITY_TEXT, keyName } from "./text"

interface Step {
  title: string
  text: (ui: Ui) => string
  /** Prepares the match, for example with the DNA an ability needs. */
  prepare?: (session: Session, world: WorldSnapshot) => void
  done: (world: WorldSnapshot, ui: Ui) => boolean
}

const touch = () =>
  typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches
const click = () => (touch() ? "Tap" : "Click")

const abilityKey = (ui: Ui, ability: AbilityId) =>
  touch()
    ? `Tap ${ABILITY_TEXT[ability].name}`
    : `Press ${keyName(
        ui.services.view.settings.keys[
          `ability${DEFAULT_LOADOUT.indexOf(ability) + 1}` as "ability1"
        ],
      )} for ${ABILITY_TEXT[ability].name}`

const used = (world: WorldSnapshot, ability: AbilityId) =>
  (world.gameplay.cooldowns[PLAYER_ID]?.[ability] ?? 0) >
  world.match.elapsedSeconds

/** Sandbox DNA, so nobody waits for a bill the tutorial created. */
const fund =
  (ability: AbilityId) => (session: Session, world: WorldSnapshot) => {
    if (world.species[PLAYER_ID]!.dna < ABILITIES[ability].dnaCost)
      session.send({ type: "SANDBOX_TOOL", tool: "dna" })
  }

export const STEPS: readonly Step[] = [
  {
    title: "Send some cells",
    text: () =>
      `Your cells are the group at the bottom of the dish. ${click()} the water near some food: the nearest cells swim there, the rest keep working. ${click()} again to call more.`,
    done: (world) =>
      world.pheromones.some(
        (p) => p.speciesId === PLAYER_ID && p.mode === "attract",
      ),
  },
  {
    title: "Let them eat",
    text: () =>
      "Cells find food by themselves. Every few meals earn one DNA, which pays for abilities. Collect 2 DNA.",
    done: (world) => world.species[PLAYER_ID]!.dna >= 2,
  },
  {
    title: "Look closer",
    text: () =>
      `Press the magnifier beside the minimap, then ${click().toLowerCase()} one of your cells. You see its genes, its ancestors and what it is doing.`,
    done: (_, ui) => ui.services.view.selectedId !== null,
  },
  {
    title: "Set a priority",
    text: (ui) =>
      `A priority changes what the whole colony lives for. ${touch() ? "Tap Harvest" : `Choose Harvest, or press ${keyName(ui.services.view.settings.keys.stanceNext)}`}.`,
    done: (world) => world.species[PLAYER_ID]!.stance !== "balanced",
  },
  {
    title: "Spend DNA",
    text: (ui) =>
      `We topped up your DNA. ${abilityKey(ui, "mitosis")}: every well-fed cell divides at once.`,
    prepare: fund("mitosis"),
    done: (world) => used(world, "mitosis"),
  },
  {
    title: "Steer evolution",
    text: (ui) =>
      `${abilityKey(ui, "directed-evolution")}, then pick a card. Newborns drift toward that mutation.`,
    prepare: fund("directed-evolution"),
    done: (world) => used(world, "directed-evolution"),
  },
]

export function startTutorial(ui: Ui) {
  const config = soloConfig(
    {
      seed: 90210,
      biome: "basin",
      rivals: 1,
      difficulty: "easy",
      durationSeconds: 900,
      sandbox: true,
      cast: ["survivor"],
    },
    PRESETS[0]!,
    ui.services.progress.profile.name,
  )
  ui.startLocal(config, {
    mode: "tutorial",
    ranked: false,
    title: "Tutorial",
    again: () => startTutorial(ui),
    exit: { page: "home" },
  })
}

export function createTutorial(ui: Ui) {
  const saved = ui.services.progress.profile.tutorialStep
  let step = saved < STEPS.length ? Math.max(0, saved) : 0
  let prepared = -1

  return {
    /** Runs a few times a second while the match plays. */
    check(session: Session, world: WorldSnapshot) {
      const current = STEPS[step]
      if (!current) return
      if (prepared !== step) {
        prepared = step
        current.prepare?.(session, world)
      }
      if (!current.done(world, ui)) return
      step++
      ui.services.progress.setTutorialStep(step)
      ui.sound.play("select")
      ui.announce(STEPS[step]?.title ?? "Tutorial finished")
    },
    view(alive: boolean, leave: () => void) {
      const current = STEPS[step]
      if (!alive && current)
        return html`<section class="tutorial" aria-label="Tutorial">
          <h2>Your colony died out</h2>
          <p>It happens to every species. Start again from this step.</p>
          <button
            type="button"
            class="primary"
            @click=${() => startTutorial(ui)}
          >
            Start again
          </button>
        </section>`
      return html`<section class="tutorial" aria-label="Tutorial">
        <ol class="progress" aria-label="Steps">
          ${STEPS.map(
            (s, i) =>
              html`<li
                class=${i < step ? "past" : i === step ? "now" : ""}
                aria-current=${i === step ? "step" : nothing}
              >
                <span class="sr-only">${s.title}</span>
              </li>`,
          )}
        </ol>
        ${
          current
            ? html`<h2>${current.title}</h2>
                <p>${current.text(ui)}</p>`
            : html`<h2>You are ready</h2>
                <p>
                  Most living cells when time runs out wins. Keep playing here
                  as long as you like, or start a real match.
                </p>
                <button type="button" class="primary" @click=${leave}>
                  Set up a match
                </button>`
        }
      </section>`
    },
    get finished() {
      return step >= STEPS.length
    },
  }
}
