// The end of a match: who won, why, what it earned and what to do next.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import { TUNING } from "@/core/constants"
import type { HistorySample } from "@/core/types"
import { ABILITY_IDS } from "@/gameplay/tuning"
import { ABILITY_LEVELS, ACHIEVEMENTS } from "@/progress/unlocks"

import type { MatchInfo, Ui } from "./context"
import { cladeTree, dnaChart, geneRows, populationChart } from "./evolution"
import { icon } from "./icons"
import { lineColor, swatch } from "./parts"
import type { Report } from "./report"
import { href } from "./routes"
import { ABILITY_TEXT, clock, ratingWords, signed } from "./text"

export interface ResultsState {
  report: Report
  info: MatchInfo
  challengeMet: boolean | null
  reward: {
    experience: number
    achievements: string[]
    levelUp: boolean
  } | null
  ratingChange: number | null
  ratingsKept: boolean
  replay: "none" | "ready" | "saving" | "saved" | "failed"
}

export interface ResultsActions {
  /** Null when there is nothing to play again. */
  again: { label: string; act: () => void } | null
  exitLabel: string
  exit: () => void
  watchReplay: () => void
  saveReplay: () => void
}

/** Population every half minute, for reading and for screen readers. */
function table(history: readonly HistorySample[], rows: Report["rows"]) {
  const every = Math.max(1, Math.round(30 / (history[1]?.time ?? 3)))
  const samples = history.filter(
    (_, i) => i % every === 0 || i === history.length - 1,
  )
  return html`
    <details class="numbers">
      <summary>Population as a table</summary>
      <div
        class="scroll"
        tabindex="0"
        role="region"
        aria-label="Population table"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Time</th>
              ${rows.map((row) => html`<th scope="col">${row.name}</th>`)}
            </tr>
          </thead>
          <tbody>
            ${samples.map(
              (s) =>
                html`<tr>
                  <th scope="row">${clock(s.time)}</th>
                  ${rows.map((row) => html`<td>${s.population[row.id] ?? 0}</td>`)}
                </tr>`,
            )}
          </tbody>
        </table>
      </div>
    </details>
  `
}

export function resultsView(ui: Ui, state: ResultsState, act: ResultsActions) {
  const { report, info, reward, replay } = state
  const { level } = ui.services.progress
  const words = ratingWords(state.ratingsKept)
  const opened = ABILITY_IDS.filter((id) => ABILITY_LEVELS[id] === level.value)
  const focus = report.rows.find((row) => row.id === report.focusId)!
  return html`
    <main class="results" data-outcome=${report.outcome}>
      <header class="verdict">
        <h1 tabindex="-1">${report.headline}</h1>
        <p>${report.reason} ${report.score}</p>
        ${
          state.challengeMet === null
            ? nothing
            : html`<p class="goal" data-met=${String(state.challengeMet)}>
                ${icon(state.challengeMet ? "check" : "close")}
                ${state.challengeMet ? "Challenge completed" : "Challenge missed"}:
                ${info.challenge?.goal}
              </p>`
        }
        <div class="verdict-actions">
          ${
            act.again
              ? html`<button
                  type="button"
                  class="primary"
                  @click=${act.again.act}
                >
                  ${act.again.label}
                </button>`
              : nothing
          }
          ${
            replay === "none"
              ? nothing
              : html`<button type="button" @click=${act.watchReplay}>
                    Watch replay
                  </button>
                  <button
                    type="button"
                    ?disabled=${replay === "saving" || replay === "saved"}
                    @click=${act.saveReplay}
                  >
                    ${
                      replay === "saved"
                        ? "Replay saved"
                        : replay === "saving"
                          ? "Saving"
                          : "Save replay"
                    }
                  </button>`
          }
          <button type="button" @click=${act.exit}>${act.exitLabel}</button>
        </div>
        ${
          replay === "failed"
            ? html`<p class="warning" role="alert">
                The replay could not be saved. Your browser may be out of space;
                delete old replays and try again.
              </p>`
            : nothing
        }
      </header>

      ${
        info.mode === "sandbox"
          ? html`<p class="reward muted">
              Sandbox matches earn no experience.
            </p>`
          : reward
            ? html`<section class="reward" aria-labelledby="reward-title">
                <h2 id="reward-title">
                  ${reward.levelUp ? `Level ${level.value} reached` : `Level ${level.value}`}
                </h2>
                <div class="level-bar" aria-hidden="true">
                  <i
                    style="transform:scaleX(${Math.min(1, level.into / (level.needed || 1))})"
                  ></i>
                </div>
                <p>
                  +${reward.experience} experience. ${level.into} of
                  ${level.needed} toward level ${level.value + 1}.
                </p>
                ${
                  state.ratingChange === null
                    ? nothing
                    : html`<p>
                        <strong
                          >${words.rating} ${signed(state.ratingChange)}</strong
                        >
                        <span class="muted">${words.note}</span>
                      </p>`
                }
                ${
                  reward.levelUp && opened.length
                    ? html`<p>
                        New for your loadout:
                        ${opened.map((id) => ABILITY_TEXT[id].name).join(", ")}.
                        Add it in the
                        <a href=${href({ page: "lab" })}>genome lab</a>.
                      </p>`
                    : nothing
                }
                ${
                  reward.achievements.length
                    ? html`<ul>
                        ${reward.achievements.map((id) => {
                          const feat = ACHIEVEMENTS.find((a) => a.id === id)
                          return html`<li>
                            ${icon("check")}
                            <strong>${feat?.name ?? id}</strong>
                            ${feat?.description}
                          </li>`
                        })}
                      </ul>`
                    : nothing
                }
              </section>`
            : nothing
      }

      <section class="table" aria-labelledby="standings-title">
        <h2 id="standings-title">Final standings</h2>
        <div
          class="scroll"
          tabindex="0"
          role="region"
          aria-label="Standings table"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Colony</th>
                <th scope="col">Alive</th>
                <th scope="col">Peak</th>
                <th scope="col">Births</th>
                <th scope="col">Kills</th>
                <th scope="col">Deaths</th>
                <th scope="col">Generation</th>
              </tr>
            </thead>
            <tbody>
              ${report.rows.map(
                (row) =>
                  html`<tr class=${row.mine ? "mine" : ""}>
                    <th scope="row">
                      ${swatch(ui, row.color)}${row.name}${
                        row.mine && row.name !== "You"
                          ? html` <span class="tag">You</span>`
                          : nothing
                      }${
                        report.teams
                          ? html` <span class="muted"
                              >Team ${row.team + 1}</span
                            >`
                          : nothing
                      }
                    </th>
                    <td>${row.population}</td>
                    <td>${row.peak}</td>
                    <td>${row.births}</td>
                    <td>${row.kills}</td>
                    <td>${row.deaths}</td>
                    <td>${row.population ? row.generation : "none left"}</td>
                  </tr>`,
              )}
            </tbody>
          </table>
        </div>
      </section>

      ${
        report.brief
          ? html`<p class="empty">
              The match lasted ${clock(report.elapsed)}, too short to say what
              would have decided it.
            </p>`
          : html`<section class="analysis" aria-labelledby="analysis-title">
                <h2 id="analysis-title">
                  ${focus.mine ? "What decided it" : `How ${focus.name} fared`}
                </h2>
                <dl>
                  ${report.findings.map(
                    (finding) =>
                      html`<div>
                        <dt>${finding.title}</dt>
                        <dd>${finding.text}</dd>
                      </div>`,
                  )}
                </dl>
              </section>

              <section class="graphs" aria-label="Graphs">
                ${populationChart(ui, report.history, report.rows, report.focusId)}
                ${dnaChart(ui, report.history, report.rows, report.focusId)}
                ${table(report.history, report.rows)}
              </section>

              <section class="lines" aria-labelledby="lines-title">
                <h2 id="lines-title">
                  ${focus.mine ? "Your branches" : `Branches of ${focus.name}`}
                </h2>
                ${cladeTree(
                  report.clades,
                  report.focusId,
                  report.elapsed / TUNING.tick,
                  lineColor(ui, focus.color),
                )}
              </section>
              <section class="lines" aria-labelledby="drift-title">
                <h2 id="drift-title">Survivors against the founders</h2>
                ${
                  report.mean
                    ? geneRows(report.mean, report.founder, "Average genome")
                    : html`<p class="empty">
                        Nobody survived to compare. Try more metabolism or
                        resilience.
                      </p>`
                }
              </section>`
      }
    </main>
  `
}
