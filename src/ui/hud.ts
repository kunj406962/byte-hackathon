import { html } from "@inglorious/web"
import { render } from "lit-html"

import { BASE_GENOME, MATCH_SECONDS, SPECIES_IDS } from "@/core/constants"
import type { PlayerAction } from "@/core/events"
import type { WorldSnapshot } from "@/core/types"
import { countPopulation } from "@/core/world"

const SECONDS_PER_MINUTE = 60

export function createHud(
  root: HTMLElement,
  dispatch: (action: PlayerAction) => void,
) {
  const start = () => dispatch({ type: "START_MATCH", genome: BASE_GENOME })
  const reset = () => dispatch({ type: "RESET_MATCH" })

  return (world: WorldSnapshot) => {
    const { match, species } = world
    const seconds = Math.ceil(MATCH_SECONDS - match.elapsedSeconds)
    const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
    const timer = `${minutes}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`
    const population = countPopulation(world)
    const isSetup = match.phase === "setup"
    let result = ""
    if (match.phase === "finished") {
      const [winner, runnerUp] = match.result.winnerIds
      if (runnerUp) result = "Draw"
      else if (winner) result = `${species[winner].name} wins`
      else result = "All species extinct"
    }

    render(
      html`
        <section class="readout" aria-label="Match information">
          <span role="timer" aria-label="Time remaining">${timer}</span>
          <ul class="populations" aria-label="Living organisms">
            ${SPECIES_IDS.map((id) => html`<li data-species=${id}>${species[id].name} <strong>${population[id]}</strong></li>`)}
          </ul>
          <button type="button" @click=${isSetup ? start : reset}>
            ${isSetup ? "Start preview" : "Reset preview"}
          </button>
        </section>
        <p class="result" aria-live="polite">${result}</p>
      `,
      root,
    )
  }
}
