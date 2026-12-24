// The genome laboratory: eight genes on a fixed budget, what they do, and the abilities to bring.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import {
  BASE_GENOME,
  GENE_MAX,
  GENES,
  GENOME_BUDGET,
  NEUTRAL_GENE,
} from "@/core/constants"
import { ADAPTATIONS, isGenome, phenotype, type Traits } from "@/core/genetics"
import type { AbilityId, AdaptationId, Gene, Genome } from "@/core/types"
import { ABILITIES, ABILITY_IDS, LOADOUT_SIZE } from "@/gameplay/tuning"
import { ABILITY_LEVELS } from "@/progress/unlocks"

import type { Screen, Strain, Ui } from "./context"
import { icon } from "./icons"
import { allowedLoadout, page, portrait, PRESETS, sameGenome } from "./parts"
import { href } from "./routes"
import { ABILITY_TEXT, GENE_TEXT, keyName, plural } from "./text"

const NEW_NAME = "New strain"
const MAX_NAME = 24
/** An adaptation this few points away counts as near. */
const NEAR = 12

export type Drafts = Record<Gene, string>

export const draftsOf = (genome: Readonly<Genome>) =>
  Object.fromEntries(
    GENES.map((gene) => [gene, String(genome[gene])]),
  ) as Drafts

/** Text stays as typed, so a half-finished number is visible instead of becoming NaN. */
const parse = (text: string) => (/^\d+$/.test(text) ? Number(text) : NaN)
export const genomeOf = (drafts: Drafts) =>
  Object.fromEntries(
    GENES.map((gene) => [gene, parse(drafts[gene])]),
  ) as unknown as Genome

export function budgetText(genome: Readonly<Genome>): {
  text: string
  state: "ok" | "left" | "over" | "invalid"
} {
  const high = GENES.find((gene) => genome[gene] > GENE_MAX)
  const total = GENES.reduce((sum, gene) => sum + genome[gene], 0)
  if (Number.isNaN(total))
    return {
      state: "invalid",
      text: `Enter whole numbers from 0 to ${GENE_MAX}.`,
    }
  if (high)
    return {
      state: "invalid",
      text: `${GENE_TEXT[high].name} stops at ${GENE_MAX} points.`,
    }
  if (total > GENOME_BUDGET)
    return {
      state: "over",
      text: `${plural(total - GENOME_BUDGET, "point")} over. Lower a gene to use this strain.`,
    }
  if (total < GENOME_BUDGET)
    return {
      state: "left",
      text: `${plural(GENOME_BUDGET - total, "point")} left. Spend them all to use this strain.`,
    }
  return { state: "ok", text: "Every point is spent." }
}

/** Spreads the missing or surplus points evenly, one at a time, within each gene's limits. */
export function evenOut(genome: Readonly<Genome>): Genome {
  const out = { ...genome }
  for (const gene of GENES)
    out[gene] = Math.min(GENE_MAX, Math.max(0, Math.round(out[gene]) || 0))
  let gap = GENOME_BUDGET - GENES.reduce((sum, gene) => sum + out[gene], 0)
  while (gap !== 0)
    for (const gene of GENES) {
      const step = Math.sign(gap)
      if (gap === 0 || out[gene] + step < 0 || out[gene] + step > GENE_MAX)
        continue
      out[gene] += step
      gap -= step
    }
  return out
}

/** How close a genome is to an adaptation, in missing points. */
export function adaptationState(genome: Readonly<Genome>, id: AdaptationId) {
  const needs = (
    Object.entries(ADAPTATIONS[id].requires) as [Gene, number][]
  ).map(([gene, points]) => ({
    gene,
    points,
    missing: Math.max(0, points - (genome[gene] || 0)),
  }))
  const missing = needs.reduce((sum, need) => sum + need.missing, 0)
  const state =
    missing === 0 ? "expressed" : missing <= NEAR ? "near" : "locked"
  return { needs, missing, state } as const
}

/** Trait, unit, and the words for less and more of it than a balanced strain. */
const TRAITS: {
  name: string
  value: (t: Traits) => number
  show: (value: number) => string
  less: string
  more: string
}[] = [
  {
    name: "Speed",
    value: (t) => t.maxSpeed,
    show: (v) => `${Math.round(v)}`,
    less: "slower",
    more: "faster",
  },
  {
    name: "Health",
    value: (t) => t.maxHealth,
    show: (v) => `${Math.round(v)}`,
    less: "frailer",
    more: "tougher",
  },
  {
    name: "Damage a hit",
    value: (t) => t.damage,
    show: (v) => v.toFixed(1),
    less: "weaker",
    more: "stronger",
  },
  {
    name: "Energy store",
    value: (t) => t.maxEnergy,
    show: (v) => `${Math.round(v)}`,
    less: "smaller",
    more: "larger",
  },
  {
    name: "Upkeep a second",
    value: (t) => t.basalBurn,
    show: (v) => v.toFixed(2),
    less: "cheaper",
    more: "hungrier",
  },
  {
    name: "Divides every",
    value: (t) => t.reproCooldown,
    show: (v) => `${v.toFixed(1)} s`,
    less: "sooner",
    more: "later",
  },
  {
    name: "Sight",
    value: (t) => t.range,
    show: (v) => `${Math.round(v)}`,
    less: "shorter",
    more: "further",
  },
  {
    name: "Mutation rate",
    value: (t) => t.mutationRate,
    show: (v) => `${v.toFixed(2)}x`,
    less: "steadier",
    more: "wilder",
  },
]

/** Traits that are zero for a balanced strain read better as a sentence. */
function extras(t: Traits) {
  const lines: string[] = []
  const harm = Math.round(Math.abs(t.resist) * 100)
  if (harm)
    lines.push(
      `Takes ${harm}% ${t.resist > 0 ? "less" : "more"} harm from poison, heat and cold.`,
    )
  if (t.acclimate)
    lines.push(
      `Gets used to harsh water: up to ${Math.round(t.acclimate * 100)}% less harm with age.`,
    )
  if (t.pack)
    lines.push(`Hits up to ${Math.round(t.pack * 100)}% harder in a group.`)
  if (t.share)
    lines.push(
      `Gives ${t.share.toFixed(1)} energy a second to a hungry neighbour.`,
    )
  if (t.decoyImmune) lines.push("Ignores decoys.")
  return lines
}

export function createLab(ui: Ui): Screen {
  let seen: Strain | null = null
  let drafts = draftsOf(BASE_GENOME)
  let loadout: AbilityId[] = []
  let name = NEW_NAME
  let id: string | undefined
  let message = ""

  /** Follows the strain in use when another screen, or the list here, changed it. */
  const sync = () => {
    if (seen === ui.strain) return
    seen = ui.strain
    drafts = draftsOf(seen.genome)
    loadout = [...seen.loadout]
    name = seen.name
    id = seen.id
  }

  /** Valid designs are in use at once; an unfinished one leaves the last valid strain in place. */
  const changed = () => {
    const genome = genomeOf(drafts)
    if (
      !id &&
      PRESETS.some((p) => p.name === name && !sameGenome(p.genome, genome))
    )
      name = NEW_NAME
    if (isGenome(genome)) {
      seen = {
        ...(id && { id }),
        name: name.trim() || NEW_NAME,
        genome,
        loadout: [...loadout],
      }
      ui.useStrain(seen)
    }
    ui.refresh()
  }
  const edit = (gene: Gene, value: string) => {
    drafts = { ...drafts, [gene]: value }
    message = ""
    changed()
  }
  const toggle = (ability: AbilityId) => {
    if (!ui.services.progress.unlocked.abilities.includes(ability)) {
      message = `${ABILITY_TEXT[ability].name} unlocks at level ${ABILITY_LEVELS[ability]}.`
      ui.sound.play("denied")
    } else if (loadout.includes(ability)) {
      if (loadout.length === 1) message = "Bring at least one ability."
      else {
        loadout = loadout.filter((a) => a !== ability)
        message = `${ABILITY_TEXT[ability].name} removed.`
      }
    } else if (loadout.length >= LOADOUT_SIZE) {
      message = `All ${LOADOUT_SIZE} slots are full. Remove an ability first.`
      ui.sound.play("denied")
    } else {
      loadout = [...loadout, ability]
      message = `${ABILITY_TEXT[ability].name} is in slot ${loadout.length}.`
    }
    changed()
  }
  const save = (asNew: boolean) => {
    const genome = genomeOf(drafts)
    if (!isGenome(genome)) return
    const { progress } = ui.services
    const known = new Set(progress.profile.strains.map((s) => s.id))
    const strain = {
      name: name.trim().slice(0, MAX_NAME) || NEW_NAME,
      genome,
      loadout: [...loadout],
    }
    progress.saveStrain({ ...strain, ...(id && !asNew && { id }) })
    if (!id || asNew)
      id = progress.profile.strains.find((s) => !known.has(s.id))?.id
    name = strain.name
    message = `${strain.name} is saved.`
    changed()
  }
  const remove = () => {
    const doomed = id
    if (!doomed) return
    ui.confirm({
      title: `Delete ${name}?`,
      text: "The saved strain is removed. Matches you already played stay in your history.",
      confirm: "Delete strain",
      danger: true,
      action: () => {
        ui.services.progress.deleteStrain(doomed)
        id = undefined
        message = `${name} is deleted.`
        changed()
      },
    })
  }

  const geneRow = (gene: Gene) => {
    const value = parse(drafts[gene])
    const { name: label, blurb } = GENE_TEXT[gene]
    return html`<li class="gene">
      <label for="gene-${gene}">${label}</label>
      <input
        id="gene-${gene}"
        type="range"
        min="0"
        max=${GENE_MAX}
        step="1"
        aria-describedby="blurb-${gene}"
        style="--fill:${Math.min(1, (value || 0) / GENE_MAX)};--neutral:${NEUTRAL_GENE / GENE_MAX}"
        .value=${String(value || 0)}
        @input=${(event: Event) =>
          edit(gene, (event.currentTarget as HTMLInputElement).value)}
      />
      <input
        class="points"
        name=${gene}
        type="number"
        inputmode="numeric"
        min="0"
        max=${GENE_MAX}
        step="1"
        required
        aria-label="${label} points"
        .value=${drafts[gene]}
        @input=${(event: Event) =>
          edit(gene, (event.currentTarget as HTMLInputElement).value)}
      />
      <small id="blurb-${gene}">${blurb}</small>
    </li>`
  }

  const adaptationRow = (key: AdaptationId, genome: Genome) => {
    const { needs, missing, state } = adaptationState(genome, key)
    const { name: label, blurb } = ADAPTATIONS[key]
    return html`<li class="adaptation" data-state=${state}>
      <strong>${label}</strong>
      <span class="state"
        >${
          state === "expressed"
            ? html`${icon("check")} Expressed`
            : state === "near"
              ? `${plural(missing, "point")} away`
              : "Not yet"
        }</span
      >
      <p>${blurb}</p>
      <p class="needs">
        ${needs.map(
          ({ gene, points, missing: short }) =>
            html`<span class=${short ? "short" : "met"}
              >${GENE_TEXT[gene].name}
              ${points}${short ? ` (${points - short} now)` : ""}</span
            >`,
        )}
      </p>
    </li>`
  }

  const abilityRow = (ability: AbilityId) => {
    const text = ABILITY_TEXT[ability]
    const { dnaCost, cooldownSeconds, targeted } = ABILITIES[ability]
    const locked = !ui.services.progress.unlocked.abilities.includes(ability)
    const chosen = loadout.includes(ability)
    return html`<li>
      <button
        type="button"
        class="ability-card"
        data-ability=${ability}
        aria-pressed=${chosen ? "true" : "false"}
        aria-disabled=${locked ? "true" : "false"}
        @click=${() => toggle(ability)}
      >
        <span class="ability-icon">${icon(locked ? "lock" : ability)}</span>
        <span class="ability-title"
          ><strong>${text.name}</strong
          ><span
            >${dnaCost} DNA, ${cooldownSeconds} s
            recharge${targeted ? ", needs a target" : ""}</span
          ></span
        >
        <span class="ability-state"
          >${locked ? "Locked" : chosen ? `Slot ${loadout.indexOf(ability) + 1}` : "Add"}</span
        >
        <span class="ability-blurb">${text.blurb}</span>
        <span class="ability-counter"><b>Beaten by</b> ${text.counter}</span>
        ${
          locked
            ? html`<span class="ability-lock"
                >Unlocks at level ${ABILITY_LEVELS[ability]}</span
              >`
            : nothing
        }
      </button>
    </li>`
  }

  return {
    title: "Genome lab",
    enter: () => {
      message = ""
    },
    view() {
      sync()
      const genome = genomeOf(drafts)
      const valid = isGenome(genome)
      const shown = valid ? genome : (seen?.genome ?? BASE_GENOME)
      const budget = budgetText(genome)
      const total = GENES.reduce((sum, gene) => sum + (genome[gene] || 0), 0)
      const traits = phenotype(shown)
      const base = phenotype(BASE_GENOME)
      const { profile } = ui.services.progress
      const { keys } = ui.services.view.settings
      const load = (strain: Strain) => {
        message = ""
        ui.useStrain({
          ...(strain.id && { id: strain.id }),
          name: strain.name,
          genome: { ...strain.genome },
          loadout: allowedLoadout(
            strain.loadout,
            ui.services.progress.unlocked.abilities,
          ),
        })
      }
      const inRoom = ui.services.net?.state.room
      const order: Record<string, number> = { expressed: 0, near: 1, locked: 2 }
      const adaptations = (Object.keys(ADAPTATIONS) as AdaptationId[]).sort(
        (a, b) =>
          order[adaptationState(shown, a).state]! -
          order[adaptationState(shown, b).state]!,
      )
      return page(
        "lab",
        "Genome lab",
        html`
          <div class="strain-list" role="group" aria-label="Load a strain">
            ${profile.strains.map(
              (s) =>
                html`<button
                  type="button"
                  aria-pressed=${s.id === id ? "true" : "false"}
                  @click=${() => load(s)}
                >
                  ${s.name}
                </button>`,
            )}
            ${PRESETS.map(
              (p) =>
                html`<button
                  type="button"
                  class="preset"
                  title=${p.note}
                  aria-pressed=${
                    !id && p.name === name && sameGenome(p.genome, genome)
                      ? "true"
                      : "false"
                  }
                  @click=${() => load(p)}
                >
                  ${p.name}
                </button>`,
            )}
          </div>

          <div class="lab">
            <section class="lab-genes" aria-labelledby="genes-title">
              <h2 id="genes-title">Genes</h2>
              <div class="budget" data-state=${budget.state}>
                <div class="budget-ruler" aria-hidden="true">
                  <i
                    style="transform:scaleX(${Math.min(1, total / GENOME_BUDGET)})"
                  ></i>
                </div>
                <p role="status">
                  <strong>${total}</strong> of ${GENOME_BUDGET}. ${budget.text}
                </p>
                ${
                  budget.state === "ok"
                    ? nothing
                    : html`<button
                        type="button"
                        class="quiet"
                        @click=${() => {
                          drafts = draftsOf(evenOut(genome))
                          changed()
                        }}
                      >
                        Even out
                      </button>`
                }
              </div>
              <ul class="genes">
                ${GENES.map(geneRow)}
              </ul>
            </section>

            <section class="lab-body" aria-labelledby="organism-title">
              <h2 id="organism-title">Organism</h2>
              <div class="stage">
                ${portrait(ui, shown, 0, 240, `Live view of ${name}`, {
                  alive: true,
                  appearance: profile.appearance,
                })}
              </div>
              <dl class="traits" aria-label="Traits against a balanced strain">
                ${TRAITS.map((trait) => {
                  const value = trait.value(traits)
                  const change = Math.round(
                    (value / trait.value(base) - 1) * 100,
                  )
                  return html`<div>
                    <dt>${trait.name}</dt>
                    <dd>
                      <strong>${trait.show(value)}</strong>
                      <span
                        >${
                          change === 0
                            ? "average"
                            : `${Math.abs(change)}% ${change > 0 ? trait.more : trait.less}`
                        }</span
                      >
                    </dd>
                  </div>`
                })}
              </dl>
              ${
                extras(traits).length
                  ? html`<ul class="extras">
                      ${extras(traits).map((line) => html`<li>${line}</li>`)}
                    </ul>`
                  : nothing
              }
            </section>

            <section class="lab-traits" aria-labelledby="adaptations-title">
              <h2 id="adaptations-title">Adaptations</h2>
              <p class="muted">
                Two high genes grow one. Start with it, or let offspring evolve
                into it.
              </p>
              <ul class="adaptations">
                ${adaptations.map((key) => adaptationRow(key, shown))}
              </ul>
            </section>
          </div>

          <section class="lab-abilities" aria-labelledby="abilities-title">
            <h2 id="abilities-title">Abilities</h2>
            <p class="muted">
              Pick
              ${LOADOUT_SIZE}.${
                ABILITY_IDS.some(
                  (a) => !ui.services.progress.unlocked.abilities.includes(a),
                )
                  ? ` You are level ${ui.services.progress.level.value}. Finished matches earn experience, and levels unlock the rest.`
                  : ""
              }
            </p>
            <ol class="slots" aria-label="Chosen abilities">
              ${Array.from({ length: LOADOUT_SIZE }, (_, slot) => {
                const ability = loadout[slot]
                const key = keyName(keys[`ability${slot + 1}` as "ability1"])
                return html`<li class=${ability ? "" : "empty"}>
                  <kbd>${key}</kbd>
                  ${
                    ability
                      ? html`${icon(ability)}<span
                            >${ABILITY_TEXT[ability].name}</span
                          >
                          <button
                            type="button"
                            class="quiet"
                            aria-label="Remove ${ABILITY_TEXT[ability].name}"
                            @click=${() => toggle(ability)}
                          >
                            ${icon("close")}
                          </button>`
                      : html`<span>Empty</span>`
                  }
                </li>`
              })}
            </ol>
            <p class="hint" role="status">${message}</p>
            <ul class="ability-cards">
              ${ABILITY_IDS.map(abilityRow)}
            </ul>
          </section>

          <form
            class="save-bar"
            @submit=${(event: Event) => {
              event.preventDefault()
              save(false)
            }}
          >
            <label for="strain-name">Strain name</label>
            <input
              id="strain-name"
              maxlength=${MAX_NAME}
              autocomplete="off"
              .value=${name}
              @input=${(event: Event) => {
                name = (event.currentTarget as HTMLInputElement).value
                changed()
              }}
            />
            <button type="submit" ?disabled=${!valid}>
              ${id ? "Save changes" : "Save strain"}
            </button>
            ${
              id
                ? html`<button
                      type="button"
                      ?disabled=${!valid}
                      @click=${() => save(true)}
                    >
                      Save as new
                    </button>
                    <button type="button" class="danger" @click=${remove}>
                      Delete
                    </button>`
                : nothing
            }
            <a
              class="button primary"
              aria-disabled=${valid ? "false" : "true"}
              href=${valid ? href(inRoom ? { page: "room", code: inRoom.code } : { page: "play" }) : nothing}
              >${inRoom ? "Back to the room" : "Play with this strain"}</a
            >
          </form>
        `,
        "Every strain has the same 200 points. Strength in one place is weakness in another.",
      )
    },
  }
}
