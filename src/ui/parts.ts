// Small pieces used by several screens.
import { html } from "@inglorious/web"
import { ref } from "@inglorious/web/directives/ref"
import { nothing, type TemplateResult } from "lit-html"

import { BASE_GENOME, GENES } from "@/core/constants"
import { SPECIES_PRESETS } from "@/core/genetics"
import type { AbilityId, Genome } from "@/core/types"
import { DEFAULT_LOADOUT } from "@/gameplay/tuning"
import { colonyColor } from "@/rendering/palette"

import type { Strain, Ui } from "./context"
import { icon } from "./icons"
import { href, type Page, type Route } from "./routes"

export const PRESETS: (Strain & { note: string })[] = (
  [
    ["Balanced", "No strengths, no gaps", BASE_GENOME],
    ["Predator", "Hunts rivals, starves in peace", SPECIES_PRESETS.predator],
    ["Colonizer", "Outbreeds everyone", SPECIES_PRESETS.colonizer],
    ["Survivor", "Wastes nothing, outlasts", SPECIES_PRESETS.survivor],
    ["Bastion", "Tough and close-knit", SPECIES_PRESETS.bastion],
    ["Scout", "Fast eyes, thin skin", SPECIES_PRESETS.scout],
    ["Symbiont", "Feeds its own", SPECIES_PRESETS.symbiont],
    ["Shifter", "Mutates into an answer", SPECIES_PRESETS.shifter],
  ] as const
).map(([name, note, genome]) => ({
  name,
  note,
  genome,
  loadout: [...DEFAULT_LOADOUT],
}))

export const sameGenome = (a: Readonly<Genome>, b: Readonly<Genome>) =>
  GENES.every((gene) => a[gene] === b[gene])

/** Brings only what the player has unlocked, so a preset never smuggles in a locked ability. */
export function allowedLoadout(
  loadout: readonly AbilityId[],
  unlocked: readonly AbilityId[],
) {
  const allowed = loadout.filter((id) => unlocked.includes(id))
  return allowed.length ? allowed : unlocked.slice(0, 1)
}

const NAV: [Page, string][] = [
  ["play", "Play"],
  ["online", "Multiplayer"],
  ["lab", "Genome lab"],
  ["profile", "Profile"],
  ["replays", "Replays"],
  ["settings", "Settings"],
  ["help", "How to play"],
]
const SOLO: Page[] = ["play", "sandbox", "challenges"]

/** The frame around every menu screen. */
export const page = (
  current: Page,
  title: string,
  body: TemplateResult,
  lead: TemplateResult | string | typeof nothing = nothing,
) => html`
  <div class="page" data-page=${current}>
    <header class="masthead">
      <a
        class="mark"
        href=${href({ page: "home" })}
        aria-label="SWARM main menu"
        ><span class="mark-back">${icon("back")}</span>SWARM</a
      >
      <nav aria-label="Main">
        ${NAV.map(
          ([target, label]) =>
            html`<a
              href=${href({ page: target } as Route)}
              aria-current=${
                target === current ||
                (target === "play" && SOLO.includes(current)) ||
                (target === "online" && current === "room")
                  ? "page"
                  : nothing
              }
              >${label}</a
            >`,
        )}
      </nav>
    </header>
    <main class="page-body">
      <div class="page-head">
        <h1 tabindex="-1">${title}</h1>
        ${lead === nothing ? nothing : html`<p class="lead">${lead}</p>`}
      </div>
      ${body}
    </main>
  </div>
`

/** A labelled row of mutually exclusive choices, built on radio inputs for free keyboard support. */
export const choice = <T extends string | number>(options: {
  name: string
  legend: string
  value: T
  options: readonly { value: T; label: string; hint?: string }[]
  onChange: (value: T) => void
  disabled?: boolean
}) => html`
  <fieldset class="choice" ?disabled=${options.disabled ?? false}>
    <legend>${options.legend}</legend>
    <div class="choice-row">
      ${options.options.map(
        (option) =>
          html`<label title=${option.hint ?? nothing}
            ><input
              type="radio"
              name=${options.name}
              value=${option.value}
              .checked=${option.value === options.value}
              @change=${() => options.onChange(option.value)}
            /><span>${option.label}</span></label
          >`,
      )}
    </div>
  </fieldset>
`

/** A living organism with this genome, drawn by the battlefield's own code. */
export const portrait = (
  ui: Ui,
  genome: Genome,
  color: number,
  size: number,
  label: string,
  { alive = false, appearance }: { alive?: boolean; appearance?: string } = {},
) => {
  const { settings } = ui.services.view
  const scale = Math.min(2, globalThis.devicePixelRatio || 1)
  return html`<canvas
    class="portrait"
    role="img"
    aria-label=${label}
    width=${size * scale}
    height=${size * scale}
    style="width:${size}px;height:${size}px"
    ${ref((element) => {
      if (!(element instanceof HTMLCanvasElement)) return
      const options = {
        genome,
        color,
        palette: settings.palette,
        ...(appearance && { appearance }),
      }
      ui.services.portrait(element, options)
      if (alive) ui.portraits.set(element, options)
    })}
  ></canvas>`
}

/** Colour chip for a colony. The name always stands beside it. */
export const swatch = (ui: Ui, color: number) =>
  html`<i
    class="swatch"
    aria-hidden="true"
    style="--c:${colonyColor(color, ui.services.view.settings.palette).line}"
  ></i>`

export const lineColor = (ui: Ui, color: number) =>
  colonyColor(color, ui.services.view.settings.palette).line

/** Presets, saved strains and the current unsaved design in one native list. */
export function strainPicker(ui: Ui, id = "strain") {
  const { profile, unlocked } = ui.services.progress
  const { strain } = ui
  const preset = PRESETS.findIndex(
    (p) => p.name === strain.name && sameGenome(p.genome, strain.genome),
  )
  const saved = profile.strains.find((s) => s.id === strain.id)
  const value = saved
    ? `saved:${saved.id}`
    : preset >= 0
      ? `preset:${preset}`
      : "current"
  return html`
    <div class="strain-picker">
      ${portrait(ui, strain.genome, 0, 84, `${strain.name} organism`)}
      <div>
        <label for=${id}>Strain</label>
        <select
          id=${id}
          .value=${value}
          @change=${(event: Event) => {
            const [kind, key] = (
              event.currentTarget as HTMLSelectElement
            ).value.split(/:(.*)/)
            const next: Strain | undefined =
              kind === "saved"
                ? profile.strains.find((s) => s.id === key)
                : PRESETS[Number(key)]
            if (next)
              ui.useStrain({
                ...(kind === "saved" && { id: key! }),
                name: next.name,
                genome: { ...next.genome },
                loadout: allowedLoadout(next.loadout, unlocked.abilities),
              })
          }}
        >
          ${
            value === "current"
              ? html`<option value="current" selected>
                  ${strain.name} (not saved)
                </option>`
              : nothing
          }
          ${
            profile.strains.length
              ? html`<optgroup label="Your strains">
                  ${profile.strains.map(
                    (s) =>
                      html`<option
                        value="saved:${s.id}"
                        ?selected=${value === `saved:${s.id}`}
                      >
                        ${s.name}
                      </option>`,
                  )}
                </optgroup>`
              : nothing
          }
          <optgroup label="Presets">
            ${PRESETS.map(
              (p, index) =>
                html`<option
                  value="preset:${index}"
                  ?selected=${value === `preset:${index}`}
                >
                  ${p.name}: ${p.note.toLowerCase()}
                </option>`,
            )}
          </optgroup>
        </select>
        <a href=${href({ page: "lab" })}>Edit genes and abilities</a>
      </div>
    </div>
  `
}
