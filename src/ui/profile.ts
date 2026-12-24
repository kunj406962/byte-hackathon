// What this player has done, counted from real matches only.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { MatchRecord } from "@/app/contracts"
import { BIOMES } from "@/core/biomes"
import { BASE_GENOME } from "@/core/constants"
import { ADAPTATIONS } from "@/core/genetics"
import type { AdaptationId } from "@/core/types"
import { MAX_NAME } from "@/net/protocol"
import { ACHIEVEMENTS, APPEARANCES } from "@/progress/unlocks"

import type { Screen, Ui } from "./context"
import { icon } from "./icons"
import { page, portrait } from "./parts"
import { href } from "./routes"
import {
  clock,
  GENE_TEXT,
  MODE_TEXT,
  plural,
  ratingWords,
  signed,
} from "./text"

const OUTCOME = { win: "Won", loss: "Lost", draw: "Drew" } as const

const modeName = (mode: MatchRecord["mode"]) =>
  mode === "solo"
    ? "Solo"
    : mode === "sandbox"
      ? "Sandbox"
      : MODE_TEXT[mode].name

function historyRow(record: MatchRecord, rating: string) {
  const mine = record.colonies.find((c) => c.id === record.viewerId)
  const best = Math.max(
    ...record.colonies
      .filter((c) => c.id !== record.viewerId)
      .map((c) => c.population),
  )
  return html`<li data-outcome=${record.outcome}>
    <strong>${OUTCOME[record.outcome]}</strong>
    <span>${mine?.population ?? 0} to ${best}</span>
    <span
      >${modeName(record.mode)}, ${BIOMES[record.biome].name},
      ${clock(record.durationSeconds)}</span
    >
    <span class="muted"
      >${plural(record.stats.births, "birth")},
      ${plural(record.stats.kills, "kill")}, peak ${record.stats.peak},
      generation
      ${record.stats.generation}${
        record.ratingChange === null
          ? ""
          : `, ${rating.toLowerCase()} ${signed(record.ratingChange)}`
      }</span
    >
    <time datetime=${record.playedAt}
      >${new Date(record.playedAt).toLocaleDateString()}</time
    >
    ${
      record.replayId
        ? html`<a href=${href({ page: "replay", id: record.replayId })}
            >Watch</a
          >`
        : nothing
    }
  </li>`
}

export function createProfile(ui: Ui): Screen {
  return {
    title: "Profile",
    view() {
      const { progress } = ui.services
      const { profile, level, history, unlocked } = progress
      const words = ratingWords(ui.services.net?.state.ratingsKept ?? false)
      const played = profile.wins + profile.losses + profile.draws
      return page(
        "profile",
        profile.name || "Your profile",
        html`
          <div class="profile">
            <section class="identity" aria-label="Level and record">
              <form
                @submit=${(event: SubmitEvent) => {
                  event.preventDefault()
                  const field = (
                    event.currentTarget as HTMLFormElement
                  ).elements.namedItem("name") as HTMLInputElement
                  progress.rename(field.value)
                  ui.announce("Name saved")
                }}
              >
                <label for="profile-name">Name</label>
                <div class="field-row">
                  <input
                    id="profile-name"
                    name="name"
                    maxlength=${MAX_NAME}
                    autocomplete="nickname"
                    placeholder="Pick a name"
                    .value=${profile.name}
                  />
                  <button type="submit">Save name</button>
                </div>
              </form>
              <h2>Level ${level.value}</h2>
              <div class="level-bar" aria-hidden="true">
                <i
                  style="transform:scaleX(${Math.min(1, level.into / (level.needed || 1))})"
                ></i>
              </div>
              <p class="muted">
                ${level.into} of ${level.needed} experience toward level
                ${level.value + 1}. Levels unlock abilities and looks, never
                strength.
              </p>
              ${
                played
                  ? html`<dl class="record">
                      <div>
                        <dt>Won</dt>
                        <dd>${profile.wins}</dd>
                      </div>
                      <div>
                        <dt>Lost</dt>
                        <dd>${profile.losses}</dd>
                      </div>
                      <div>
                        <dt>Drawn</dt>
                        <dd>${profile.draws}</dd>
                      </div>
                    </dl>`
                  : html`<p class="empty">
                      No finished matches yet.
                      <a href=${href({ page: "play" })}>Play your first one</a>
                      and it is counted here.
                    </p>`
              }
            </section>

            <section aria-labelledby="looks-title">
              <h2 id="looks-title">Appearance</h2>
              <ul class="looks">
                ${APPEARANCES.map(({ id, name, how }) => {
                  const open = unlocked.appearances.includes(id)
                  return html`<li>
                    <button
                      type="button"
                      aria-pressed=${profile.appearance === id ? "true" : "false"}
                      aria-disabled=${open ? "false" : "true"}
                      @click=${() => {
                        if (open) progress.setAppearance(id)
                        else ui.announce(how)
                      }}
                    >
                      ${portrait(ui, BASE_GENOME, 0, 72, `${name} look`, {
                        appearance: id,
                      })}
                      <strong>${name}</strong>
                      <span
                        >${
                          profile.appearance === id
                            ? "In use"
                            : open
                              ? "Use"
                              : html`${icon("lock")} ${how}`
                        }</span
                      >
                    </button>
                  </li>`
                })}
              </ul>
            </section>

            <section aria-labelledby="feats-title">
              <h2 id="feats-title">
                Achievements
                <span class="muted"
                  >${profile.achievements.length} of
                  ${ACHIEVEMENTS.length}</span
                >
              </h2>
              <ul class="feats">
                ${ACHIEVEMENTS.map(({ id, name, description }) => {
                  const earned = profile.achievements.includes(id)
                  return html`<li class=${earned ? "earned" : ""}>
                    <strong>${name}</strong>
                    <span class="state"
                      >${earned ? html`${icon("check")} Earned` : "Not yet"}</span
                    >
                    <span>${description}</span>
                  </li>`
                })}
              </ul>
            </section>

            <section aria-labelledby="found-title">
              <h2 id="found-title">
                Discoveries
                <span class="muted"
                  >${profile.discoveries.length} of
                  ${Object.keys(ADAPTATIONS).length}</span
                >
              </h2>
              <ul class="feats">
                ${(Object.keys(ADAPTATIONS) as AdaptationId[]).map((id) => {
                  const found = profile.discoveries.includes(id)
                  const { name, blurb, requires } = ADAPTATIONS[id]
                  return html`<li class=${found ? "earned" : ""}>
                    <strong>${name}</strong>
                    <span class="state"
                      >${found ? html`${icon("check")} Found` : "Not found"}</span
                    >
                    <span
                      >${
                        found
                          ? blurb
                          : `Evolve ${Object.entries(requires)
                              .map(
                                ([gene, points]) =>
                                  `${GENE_TEXT[gene as "mobility"].name.toLowerCase()} ${points}`,
                              )
                              .join(" and ")}.`
                      }</span
                    >
                  </li>`
                })}
              </ul>
            </section>

            <section class="wide" aria-labelledby="history-title">
              <h2 id="history-title">Match history</h2>
              ${
                history.length
                  ? html`<ol class="history">
                        ${history.map((record) => historyRow(record, words.rating))}
                      </ol>
                      ${
                        words.note &&
                        history.some((record) => record.ratingChange !== null)
                          ? html`<p class="hint">${words.note}</p>`
                          : nothing
                      }`
                  : html`<p class="empty">
                      Finished matches are listed here with their numbers.
                    </p>`
              }
            </section>
          </div>
        `,
      )
    },
  }
}
