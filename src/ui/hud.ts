import { html } from "@inglorious/web"
import { render } from "lit-html"

import {
  BASE_GENOME,
  GENES,
  GENOME_BUDGET,
  MATCH_SECONDS,
  SPECIES_IDS,
} from "@/core/constants"
import { isGenome } from "@/core/engine"
import type { PlayerAction } from "@/core/events"
import type { Genome, WorldSnapshot } from "@/core/types"
import { countPopulation } from "@/core/world"

const SECONDS_PER_MINUTE = 60
const GENE_LABELS = {
  aggression: "Aggression",
  mobility: "Mobility",
  metabolism: "Metabolism",
  reproduction: "Reproduction",
} satisfies Record<keyof Genome, string>

export function createHud(
  root: HTMLElement,
  dispatch: (action: PlayerAction) => void,
) {
  let genome = BASE_GENOME
  const start = (event: SubmitEvent) => {
    event.preventDefault()
    if (isGenome(genome)) dispatch({ type: "START_MATCH", genome })
  }
  const reset = () => dispatch({ type: "RESET_MATCH" })

  const renderHud = (world: WorldSnapshot) => {
    const { match, species } = world
    const seconds = Math.ceil(MATCH_SECONDS - match.elapsedSeconds)
    const minutes = Math.floor(seconds / SECONDS_PER_MINUTE)
    const timer = `${minutes}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`
    const population = countPopulation(world)
    const isSetup = match.phase === "setup"
    if (!isSetup) genome = BASE_GENOME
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
          ${
            isSetup
              ? ""
              : html`<button type="button" @click=${reset}>Reset match</button>`
          }
        </section>
        ${
          isSetup
            ? html`
                <form class="genome-form" @submit=${start}>
                  <fieldset>
                    <legend>Starting genome</legend>
                    <div class="genome-fields">
                      ${GENES.map(
                        (gene) => html`
                          <label>
                            ${GENE_LABELS[gene]}
                            <input
                              name=${gene}
                              type="number"
                              min="0"
                              max=${GENOME_BUDGET}
                              step="1"
                              required
                              .defaultValue=${String(BASE_GENOME[gene])}
                              @input=${(event: Event) => {
                                const input =
                                  event.currentTarget as HTMLInputElement
                                genome = {
                                  ...genome,
                                  [gene]: input.validity.valid
                                    ? input.valueAsNumber
                                    : NaN,
                                }
                                renderHud(world)
                              }}
                            />
                          </label>
                        `,
                      )}
                    </div>
                  </fieldset>
                  <div class="genome-actions">
                    <p role="status">${describeBudget(genome)}</p>
                    <button type="submit" ?disabled=${!isGenome(genome)}>
                      Start Match
                    </button>
                  </div>
                </form>
              `
            : ""
        }
        <p class="result" aria-live="polite">${result}</p>
      `,
      root,
    )
  }

  return renderHud
}

function describeBudget(genome: Readonly<Genome>) {
  const allocated = GENES.reduce((sum, gene) => sum + genome[gene], 0)
  const remaining = GENOME_BUDGET - allocated
  if (Number.isNaN(remaining))
    return `Enter whole numbers from 0 to ${GENOME_BUDGET}.`
  if (remaining < 0)
    return `${Math.abs(remaining)} over the ${GENOME_BUDGET}-point budget.`
  return `${remaining} of ${GENOME_BUDGET} points left to allocate.`
}
