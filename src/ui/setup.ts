// Solo setup: a free match, the sandbox and the authored challenges.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import { BIOME_IDS, BIOMES } from "@/core/biomes"
import { DIFFICULTIES } from "@/core/config"
import { MAX_COLONIES } from "@/core/constants"
import { DIFFICULTY, PERSONALITY_PROFILES } from "@/gameplay/tuning"

import {
  type Challenge,
  CHALLENGES,
  type MatchOptions,
  soloConfig,
} from "./challenges"
import type { Screen, Ui } from "./context"
import { icon } from "./icons"
import { dishMap } from "./map"
import { choice, page, strainPicker, swatch } from "./parts"
import { href } from "./routes"
import { clock, DIFFICULTY_TEXT } from "./text"

export const randomSeed = () => Math.floor(Math.random() * 0xffff_ffff)
export const DURATIONS = [120, 180, 300, 600] as const

const DIFFICULTY_HINT = {
  easy: "Rivals think slowly and miss chances.",
  normal: "Rivals plan and rarely miss.",
  hard: "Rivals think fast and never miss. They get no extra DNA.",
} satisfies Record<keyof typeof DIFFICULTY, string>

/** Three ways to play alone share these tabs. */
const tabs = (current: "play" | "sandbox" | "challenges") => html`
  <nav class="tabs" aria-label="Solo modes">
    ${(
      [
        ["play", "Match"],
        ["challenges", "Challenges"],
        ["sandbox", "Sandbox"],
      ] as const
    ).map(
      ([target, label]) =>
        html`<a
          href=${href({ page: target })}
          aria-current=${target === current ? "page" : nothing}
          >${label}</a
        >`,
    )}
  </nav>
`

const stepper = (options: {
  id: string
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) => html`
  <div class="stepper" role="group" aria-labelledby=${options.id}>
    <span id=${options.id}>${options.label}</span>
    <button
      type="button"
      aria-label="Fewer"
      ?disabled=${options.value <= options.min}
      @click=${() => options.onChange(options.value - 1)}
    >
      ${icon("minus")}
    </button>
    <output aria-live="polite">${options.value}</output>
    <button
      type="button"
      aria-label="More"
      ?disabled=${options.value >= options.max}
      @click=${() => options.onChange(options.value + 1)}
    >
      ${icon("plus")}
    </button>
  </div>
`

export function createSetup(ui: Ui, sandbox: boolean): Screen {
  let options: MatchOptions = {
    seed: randomSeed(),
    biome: "basin",
    rivals: 2,
    difficulty: "normal",
    durationSeconds: sandbox ? 600 : 180,
    ...(sandbox && { sandbox: true }),
  }
  const set = (patch: Partial<MatchOptions>) => {
    options = { ...options, ...patch }
    ui.refresh()
  }
  const config = () =>
    soloConfig(options, ui.strain, ui.services.progress.profile.name)
  const start = () => {
    // The map on screen is the one that is played; the next match gets a new one.
    ui.startLocal(config(), {
      mode: sandbox ? "sandbox" : "solo",
      ranked: false,
      title: BIOMES[options.biome].name,
      again: start,
      exit: { page: sandbox ? "sandbox" : "play" },
    })
    options = { ...options, seed: randomSeed() }
  }

  return {
    title: sandbox ? "Sandbox" : "Solo match",
    view() {
      const current = config()
      const rivals = current.colonies.slice(1)
      return page(
        sandbox ? "sandbox" : "play",
        sandbox ? "Sandbox" : "Solo match",
        html`
          ${tabs(sandbox ? "sandbox" : "play")}
          <form
            class="setup"
            @submit=${(event: Event) => {
              event.preventDefault()
              start()
            }}
          >
            <div class="setup-form">
              <fieldset class="biomes">
                <legend>Biome</legend>
                ${BIOME_IDS.map((id) => {
                  const biome = BIOMES[id]
                  return html`<label>
                    <input
                      type="radio"
                      name="biome"
                      value=${id}
                      .checked=${options.biome === id}
                      @change=${() => set({ biome: id })}
                    />
                    <span
                      ><strong>${biome.name}</strong><span>${biome.blurb}</span
                      ><em>${biome.pressure}</em></span
                    >
                  </label>`
                })}
              </fieldset>
            </div>
            <div class="setup-side">
              ${dishMap(ui, current)}
              ${stepper({
                id: "rivals-label",
                label: "AI rivals",
                value: options.rivals,
                min: 1,
                max: MAX_COLONIES - 1,
                onChange: (rivals) => set({ rivals }),
              })}
              <ul class="cast">
                ${rivals.map(
                  (r) =>
                    html`<li>
                      ${swatch(ui, r.color)}<strong>${r.name}</strong>
                      <span>${PERSONALITY_PROFILES[r.personality!].blurb}</span>
                    </li>`,
                )}
              </ul>
              ${choice({
                name: "difficulty",
                legend: "Difficulty",
                value: options.difficulty,
                options: DIFFICULTIES.map((value) => ({
                  value,
                  label: DIFFICULTY_TEXT[value],
                })),
                onChange: (difficulty) => set({ difficulty }),
              })}
              <p class="hint">${DIFFICULTY_HINT[options.difficulty]}</p>
              ${choice({
                name: "duration",
                legend: "Length",
                value: options.durationSeconds,
                options: DURATIONS.map((value) => ({
                  value,
                  label: `${value / 60} min`,
                })),
                onChange: (durationSeconds) => set({ durationSeconds }),
              })}
              ${strainPicker(ui)}
              <div class="setup-go">
                <button type="submit" class="primary">
                  ${sandbox ? "Open the sandbox" : "Start match"}
                </button>
              </div>
            </div>
          </form>
        `,
        sandbox
          ? "Feed, freeze, poison or starve the dish and watch what evolves. Runs up to 8 times normal speed."
          : "Most living cells when time runs out wins. So does being the last colony alive.",
      )
    },
  }
}

export function createChallenges(ui: Ui): Screen {
  const start = (challenge: Challenge) => {
    ui.startLocal(
      soloConfig(
        challenge.options,
        ui.strain,
        ui.services.progress.profile.name,
      ),
      {
        mode: "solo",
        ranked: false,
        title: challenge.name,
        challenge,
        again: () => start(challenge),
        exit: { page: "challenges" },
      },
    )
  }
  return {
    title: "Challenges",
    view: () => {
      const done = ui.services.progress.profile.challenges
      return page(
        "challenges",
        "Challenges",
        html`
          ${tabs("challenges")} ${strainPicker(ui)}
          <ol class="challenges">
            ${CHALLENGES.map(
              (challenge) =>
                html`<li>
                  ${dishMap(
                    ui,
                    soloConfig(challenge.options, ui.strain, "You"),
                  )}
                  <div>
                    <h2>
                      ${challenge.name}
                      ${
                        done[challenge.id]
                          ? html`<span class="done"
                              >${icon("check")} Completed</span
                            >`
                          : nothing
                      }
                    </h2>
                    <p>${challenge.brief}</p>
                    <p class="goal">${challenge.goal}</p>
                    <p class="muted">
                      ${BIOMES[challenge.options.biome].name},
                      ${DIFFICULTY_TEXT[challenge.options.difficulty].toLowerCase()}
                      rivals, ${clock(challenge.options.durationSeconds)}
                    </p>
                    <button type="button" @click=${() => start(challenge)}>
                      Play ${challenge.name}
                    </button>
                  </div>
                </li>`,
            )}
          </ol>
        `,
        "Same map, same rivals, every time. Bring any strain you like.",
      )
    },
  }
}
