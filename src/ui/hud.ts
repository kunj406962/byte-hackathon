// The in-match display as pure templates. It hugs the edges so the dish stays clear; match.ts owns
// the state and every action.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import type { Aim, Session } from "@/app/contracts"
import { arcOf } from "@/core/environment"
import type { SandboxTool } from "@/core/events"
import { ADAPTATIONS, phenotype } from "@/core/genetics"
import type {
  AbilityId,
  AdaptationId,
  Genome,
  Point,
  Population,
  SpeciesId,
  Stance,
  WorldSnapshot,
} from "@/core/types"
import { biomeOf } from "@/core/world"
import type { AbilityView, GameplayView } from "@/gameplay/view"

import type { MatchInfo, Ui } from "./context"
import { geneRows } from "./evolution"
import { icon } from "./icons"
import type { Ancestor, FeedItem, Observer } from "./observer"
import { lineColor, swatch } from "./parts"
import {
  ABILITY_TEXT,
  BEHAVIOR_TEXT,
  CAUSE_TEXT,
  clock,
  GENE_TEXT,
  geneShift,
  keyName,
  percent,
  plural,
  signed,
  STANCE_IDS,
  STANCE_TEXT,
} from "./text"

const SOLO_SPEEDS = [0.5, 1, 2, 4] as const
const FAST_SPEEDS = [0.25, 0.5, 1, 2, 4, 8] as const
const ENDING_SECONDS = 30

const speedPicker = (
  value: number,
  speeds: readonly number[],
  onChange: (speed: number) => void,
) => html`
  <label class="speed"
    ><span class="sr-only">Speed</span>
    <select
      @change=${(event: Event) =>
        onChange(Number((event.currentTarget as HTMLSelectElement).value))}
    >
      ${speeds.map(
        (speed) =>
          html`<option value=${speed} ?selected=${speed === value}>
            ${speed}x
          </option>`,
      )}
    </select></label
  >
`

/** One line under the clock: the biome at first, then what the match is about right now. */
function phaseLine(world: WorldSnapshot) {
  const next = world.hotspots.find((h) => h.surge)?.surge
  if (next) {
    const wait = next.opensAt - world.time
    return wait > 0
      ? `Surge in ${Math.ceil(wait)} s`
      : `Surge pays in ${Math.ceil(Math.max(0, next.closesAt - world.time))} s`
  }
  const { phase } = arcOf(world)
  if (phase === "growth") return biomeOf(world).name
  return phase === "contest" ? "Food is thinning" : "Food is scarce"
}

export function topBar(
  ui: Ui,
  options: {
    world: WorldSnapshot
    session: Session
    info: MatchInfo
    latencyMs: number | null
    drawer: boolean
    onPause: () => void
    onDrawer: () => void
    onLeave: () => void
  },
) {
  const { world, session, info } = options
  const { clock: time, mode } = session
  const { muted, keys } = ui.services.view.settings
  const left = world.config.durationSeconds - world.match.elapsedSeconds
  const replay = mode === "replay"
  const pause = time?.paused ? "Resume" : "Pause"
  const sound = muted ? "Turn sound on" : "Turn sound off"
  return html`
    <header class="hud-top">
      <div
        class="hud-clock ${left <= ENDING_SECONDS && !replay ? "ending" : ""}"
      >
        <strong role="timer" aria-label="Time left"
          >${clock(Math.ceil(left))}</strong
        >
        <span
          >${phaseLine(world)}${
            options.latencyMs === null
              ? ""
              : `, ${Math.round(options.latencyMs)} ms`
          }</span
        >
        ${
          info.challenge
            ? html`<span class="goal">${info.challenge.goal}</span>`
            : nothing
        }
      </div>
      <div class="hud-actions">
        ${
          time && !replay
            ? html`${speedPicker(
                  time.speed,
                  world.config.sandbox ? FAST_SPEEDS : SOLO_SPEEDS,
                  (speed) => {
                    time.setSpeed(speed)
                    ui.refresh()
                  },
                )}
                <button
                  type="button"
                  aria-pressed=${time.paused ? "true" : "false"}
                  aria-label=${pause}
                  title="${pause} (${keyName(keys.pause)})"
                  @click=${options.onPause}
                >
                  ${icon(time.paused ? "play" : "pause")}
                </button>`
            : nothing
        }
        <button
          type="button"
          aria-label=${sound}
          title=${sound}
          @click=${() => ui.changeSettings({ muted: !muted })}
        >
          ${icon(muted ? "muted" : "sound")}
        </button>
        <button
          type="button"
          class="with-label"
          aria-label="Evolution"
          aria-expanded=${options.drawer ? "true" : "false"}
          @click=${options.onDrawer}
        >
          ${icon("tree")}<span>Evolution</span>
        </button>
        <button
          type="button"
          class="with-label"
          aria-label="Leave match"
          @click=${options.onLeave}
        >
          ${icon("leave")}<span>Leave</span>
        </button>
      </div>
    </header>
  `
}

export function standings(
  ui: Ui,
  world: WorldSnapshot,
  population: Population,
  focusId: SpeciesId,
  viewerId: SpeciesId | null,
) {
  const colonies = world.config.colonies.map(({ id }) => world.species[id]!)
  let total = 0
  for (const count of Object.values(population)) total += count
  const teams = [...new Set(colonies.map(({ team }) => team))]
  const grouped = teams.length < colonies.length
  const myTeam = world.species[focusId]!.team
  const row = (c: (typeof colonies)[number]) => {
    const count = population[c.id] ?? 0
    const share = total ? count / total : 0
    return html`<li
      class="${c.id === focusId ? "mine" : ""} ${count ? "" : "gone"}"
      style="--c:${lineColor(ui, c.color)}"
    >
      <i class="swatch" aria-hidden="true"></i>
      <span class="who"
        ><span>${c.name}</span>${
          c.id === viewerId && c.name !== "You"
            ? html`<span class="tag">You</span>`
            : nothing
        }</span
      >
      <strong>${count}</strong>
      <span class="part">${count ? percent(share) : "out"}</span>
      <span class="bar" aria-hidden="true"
        ><i style="transform:scaleX(${share})"></i
      ></span>
    </li>`
  }
  const sum = (team: number) =>
    colonies.reduce(
      (n, c) => n + (c.team === team ? (population[c.id] ?? 0) : 0),
      0,
    )
  return html`
    <section
      class="standings"
      data-count=${colonies.length}
      aria-label="Living cells by colony"
    >
      ${
        grouped
          ? teams
              .sort((a, b) => Number(b === myTeam) - Number(a === myTeam))
              .map(
                (team) =>
                  html`<h2>
                      Team
                      ${team + 1}${team === myTeam && viewerId ? ", yours" : ""}
                      <strong>${sum(team)}</strong>
                    </h2>
                    <ol>
                      ${colonies.filter((c) => c.team === team).map(row)}
                    </ol>`,
              )
          : html`<ol>
              ${[
                ...colonies.filter((c) => c.id === focusId),
                ...colonies.filter((c) => c.id !== focusId),
              ].map(row)}
            </ol>`
      }
    </section>
  `
}

/** Why a button is unavailable, short enough to sit on it. */
export function abilityNote(ability: AbilityView, dna: number): string {
  switch (ability.reason) {
    case null:
      return `${ability.dnaCost} DNA`
    case "on-cooldown":
      return `${Math.ceil(ability.cooldownRemaining)} s`
    case "insufficient-dna":
      return `${ability.dnaCost - dna} short`
    case "offer-open":
      return "Pick a card"
    default:
      return "Not now"
  }
}

export interface DnaPop {
  id: number
  delta: number
  at: number
}

export function dock(
  ui: Ui,
  view: GameplayView,
  options: {
    aiming: Aim | null
    pops: readonly DnaPop[]
    onAbility: (slot: number) => void
    onHold: () => void
    onStance: (stance: Stance) => void
  },
) {
  const { keys } = ui.services.view.settings
  return html`
    <section class="dock" aria-label="Commands">
      <div class="dna">
        <strong>${view.dna}</strong><span>DNA</span>
        ${options.pops.map(
          (pop) =>
            html`<em
              class=${pop.delta > 0 ? "gain" : "spend"}
              aria-hidden="true"
              >${signed(pop.delta)}</em
            >`,
        )}
      </div>
      <div class="stances" role="group" aria-label="Colony priority">
        ${STANCE_IDS.map(
          (stance) =>
            html`<button
              type="button"
              data-stance=${stance}
              aria-pressed=${stance === view.stance ? "true" : "false"}
              aria-disabled=${
                view.stanceCooldown > 0 && stance !== view.stance
                  ? "true"
                  : "false"
              }
              title=${STANCE_TEXT[stance].blurb}
              @click=${() => options.onStance(stance)}
            >
              ${STANCE_TEXT[stance].name}
            </button>`,
        )}
        <button
          type="button"
          class="hold"
          data-signal="hold"
          aria-pressed=${options.aiming === "hold" ? "true" : "false"}
          aria-label="Hold ground"
          title="Send the nearest cells to guard a spot. They take 30% less harm there. (${keyName(keys.hold)})"
          @click=${options.onHold}
        >
          <kbd>${keyName(keys.hold)}</kbd> Hold
        </button>
      </div>
      <div class="abilities" role="group" aria-label="Abilities">
        ${view.abilities.map((ability, slot) => {
          const text = ABILITY_TEXT[ability.id]
          const aiming = options.aiming === ability.id
          const note = aiming ? "Pick a spot" : abilityNote(ability, view.dna)
          const sweep = ability.cooldownSeconds
            ? ability.cooldownRemaining / ability.cooldownSeconds
            : 0
          return html`<button
            type="button"
            class="ability"
            data-ability=${ability.id}
            aria-disabled=${ability.available ? "false" : "true"}
            aria-pressed=${aiming ? "true" : "false"}
            title="${text.blurb} Costs ${ability.dnaCost} DNA."
            @click=${() => options.onAbility(slot)}
          >
            <i
              class="sweep"
              aria-hidden="true"
              style="transform:scaleY(${sweep.toFixed(3)})"
            ></i>
            <kbd>${keyName(keys[`ability${slot + 1}` as "ability1"])}</kbd>
            ${icon(ability.id)}
            <span class="name">${text.name}</span>
            <span class="note">${note}</span>
          </button>`
        })}
      </div>
    </section>
  `
}

export function offerCards(
  offer: NonNullable<GameplayView["offer"]>,
  seconds: number,
  onChoose: (index: number) => void,
) {
  return html`
    <section class="offer" aria-labelledby="offer-title">
      <h2 id="offer-title">
        Pick a mutation <span>${Math.ceil(offer.secondsLeft)} s</span>
      </h2>
      <span class="offer-time" aria-hidden="true"
        ><i style="transform:scaleX(${offer.secondsLeft / seconds})"></i
      ></span>
      <ol>
        ${offer.choices.map((option, index) => {
          const [name] = option.label.split(":")
          const changes = Object.entries(option.delta) as [
            keyof Genome,
            number,
          ][]
          return html`<li>
            <button type="button" @click=${() => onChoose(index)}>
              <kbd>${index + 1}</kbd>
              <strong>${name}</strong>
              ${changes.map(
                ([gene, delta]) =>
                  html`<span class=${delta > 0 ? "up" : "down"}
                    >${signed(delta)} ${GENE_TEXT[gene].name}</span
                  >`,
              )}
            </button>
          </li>`
        })}
      </ol>
    </section>
  `
}

export const eventFeed = (items: readonly FeedItem[]) => html`
  <ol class="feed" aria-label="Events">
    ${items.map((item) => html`<li data-tone=${item.tone}>${item.text}</li>`)}
  </ol>
`

/** Newest first. Long lines keep both ends and sum up the middle. */
function lineageRows(line: readonly Ancestor[]) {
  const kept = 4
  const oldest = line.at(-1)
  const cut = line.length > kept + 2
  const row = (cell: Ancestor) => {
    const parent = line.find((c) => c.id === cell.parentId)
    return html`<li>
      <span
        >${cell.generation === 0 ? "Founder" : `Gen ${cell.generation}`}</span
      >
      <span
        >${
          parent
            ? geneShift(cell.genome, parent.genome) || "Exact copy"
            : cell.parentId
              ? "Earlier ancestors were not seen"
              : "The starting strain"
        }</span
      >
    </li>`
  }
  return html`<ol class="lineage" aria-label="Ancestors, newest first">
    ${(cut ? line.slice(0, kept) : line).map(row)}
    ${
      cut
        ? html`<li class="muted">
              <span></span
              ><span
                >${plural(line.length - kept - 1, "generation")} between</span
              >
            </li>
            ${row(oldest!)}`
        : nothing
    }
    ${
      oldest && line.length > 1 && !oldest.parentId
        ? html`<li class="sum">
            <span>In total</span
            ><span
              >${geneShift(line[0]!.genome, oldest.genome, 3) || "No change"}</span
            >
          </li>`
        : nothing
    }
  </ol>`
}

export function inspector(
  ui: Ui,
  world: WorldSnapshot,
  organismId: string,
  observer: Observer,
  onClose: () => void,
) {
  const o = world.organisms.find((cell) => cell.id === organismId)
  const close = html`<button
    type="button"
    class="quiet"
    aria-label="Close organism details"
    @click=${onClose}
  >
    ${icon("close")}
  </button>`
  if (!o) {
    const death = observer.deathOf(organismId)
    return html`<section class="inspector" aria-label="Organism">
      <header>
        <h2>This cell has died</h2>
        ${close}
      </header>
      <p>
        ${death ? `It died ${CAUSE_TEXT[death.cause]}.` : "It is no longer in the dish."}
      </p>
    </section>`
  }
  const species = world.species[o.speciesId]!
  const clade = world.clades[o.clade]
  const traits = phenotype(o.genome as Genome)
  const meter = (label: string, value: number, max: number) => html`
    <div>
      <dt>${label}</dt>
      <dd>
        <span class="bar" aria-hidden="true"
          ><i style="transform:scaleX(${Math.min(1, value / max)})"></i></span
        >${Math.round(value)} of ${Math.round(max)}
      </dd>
    </div>
  `
  return html`
    <section
      class="inspector"
      aria-label="Organism"
      style="--c:${lineColor(ui, species.color)}"
    >
      <header>
        <h2>
          ${swatch(ui, species.color)}
          ${
            clade && clade.parentId !== null
              ? `${clade.name} of ${species.name}`
              : species.name
          }
        </h2>
        ${close}
      </header>
      <p>
        ${BEHAVIOR_TEXT[o.behavior]}. Generation
        ${o.generation}${o.kills ? `, ${plural(o.kills, "kill")}` : ""}.
      </p>
      <dl class="meters">
        ${meter("Health", o.health, traits.maxHealth)}
        ${meter("Energy", o.energy, traits.maxEnergy)}
      </dl>
      ${geneRows(o.genome, species.genome, "Genes against the founders")}
      ${
        traits.adaptations.length
          ? html`<ul class="expressed">
              ${traits.adaptations.map(
                (id) =>
                  html`<li>
                    <strong>${ADAPTATIONS[id].name}</strong>
                    ${ADAPTATIONS[id].blurb}
                  </li>`,
              )}
            </ul>`
          : nothing
      }
      <h3>Lineage</h3>
      ${lineageRows(observer.lineage(o.id))}
    </section>
  `
}

export function minimap(
  ui: Ui,
  world: WorldSnapshot,
  options: {
    cursor: Point | null
    commands: boolean
    aiming: Aim | null
    inspecting: boolean
    onInspect: () => void
    onLook: (at: Point) => void
    onKey: (event: KeyboardEvent) => void
  },
) {
  const { battlefield } = ui.services
  const { width, height } = world.arena
  const look = (event: PointerEvent) => {
    if (event.type === "pointermove" && event.buttons === 0) return
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    options.onLook({
      x: ((event.clientX - box.left) / box.width) * width,
      // The arena's origin is at the bottom left.
      y: (1 - (event.clientY - box.top) / box.height) * height,
    })
  }
  const { cursor } = options
  const label = !options.commands
    ? "Minimap. Arrow keys move the view."
    : options.aiming
      ? `Minimap. Arrow keys move the target, Enter ${
          options.aiming === "hold"
            ? "sends cells to hold it"
            : `releases ${ABILITY_TEXT[options.aiming].name}`
        }.`
      : "Minimap. Arrow keys move a marker, Enter sends the nearest cells there, Backspace scatters cells around it."
  return html`
    <section class="map" aria-label="Map">
      <div
        class="minimap"
        role="application"
        tabindex="0"
        aria-label=${label}
        @pointerdown=${look}
        @pointermove=${look}
        @keydown=${options.onKey}
      >
        <canvas width="320" height="320"></canvas>
        ${
          cursor
            ? html`<i
                class="map-cursor"
                style="left:${(cursor.x / width) * 100}%;top:${(1 - cursor.y / height) * 100}%"
              ></i>`
            : nothing
        }
      </div>
      <div class="map-zoom" role="group" aria-label="View">
        <button
          type="button"
          class="inspect"
          aria-label="Read a cell"
          title="Read a cell (Alt+click)"
          aria-pressed=${options.inspecting ? "true" : "false"}
          @click=${options.onInspect}
        >
          ${icon("inspect")}
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          @click=${() => battlefield.zoom(1.4)}
        >
          ${icon("plus")}
        </button>
        <button
          type="button"
          aria-label="Zoom out"
          @click=${() => battlefield.zoom(1 / 1.4)}
        >
          ${icon("minus")}
        </button>
        <button
          type="button"
          aria-label="Show the whole dish"
          @click=${() => battlefield.recenter()}
        >
          ${icon("centre")}
        </button>
      </div>
    </section>
  `
}

const TOOLS: { id: SandboxTool; name: string; placed: boolean }[] = [
  { id: "food", name: "Food", placed: true },
  { id: "vent", name: "Eruption", placed: true },
  { id: "frost", name: "Frost", placed: true },
  { id: "toxin", name: "Poison", placed: true },
  { id: "famine", name: "Famine", placed: false },
  { id: "dna", name: "10 DNA for all", placed: false },
]

export const sandboxTools = (
  armed: SandboxTool | null,
  onTool: (tool: SandboxTool, placed: boolean) => void,
) => html`
  <section class="tools" aria-label="Sandbox tools">
    <h2>Tools</h2>
    <div>
      ${TOOLS.map(
        ({ id, name, placed }) =>
          html`<button
            type="button"
            data-tool=${id}
            aria-pressed=${placed ? (armed === id ? "true" : "false") : nothing}
            @click=${() => onTool(id, placed)}
          >
            ${name}
          </button>`,
      )}
    </div>
    <p class="hint">
      ${armed ? "Click the dish to place it. Click the tool again to stop." : "Pick a tool, then click the dish."}
    </p>
  </section>
`

/** For spectators and replays: whose numbers the panels show. */
export function followPicker(
  world: WorldSnapshot,
  followId: SpeciesId,
  onFollow: (id: SpeciesId) => void,
) {
  const followed = world.species[followId]!
  const counters = world.counters[followId]!
  return html`
    <section class="follow" aria-label="Followed colony">
      <label for="follow">Follow</label>
      <select
        id="follow"
        @change=${(event: Event) =>
          onFollow((event.currentTarget as HTMLSelectElement).value)}
      >
        ${world.config.colonies.map(
          ({ id }) =>
            html`<option value=${id} ?selected=${id === followId}>
              ${world.species[id]!.name}
            </option>`,
        )}
      </select>
      <p>
        ${STANCE_TEXT[followed.stance].name} stance,
        ${plural(counters.births, "birth")}, ${plural(counters.kills, "kill")},
        ${plural(counters.deaths, "death")}
      </p>
    </section>
  `
}

/** Recorded markers carry rule ids; players read names. */
function markerText(label: string) {
  const id = label.split(/[ :]+/).at(-1)!
  const name =
    ABILITY_TEXT[id as AbilityId]?.name ?? ADAPTATIONS[id as AdaptationId]?.name
  return name
    ? label.slice(0, -id.length) + name
    : label.charAt(0).toUpperCase() + label.slice(1)
}

export function timelineBar(
  ui: Ui,
  session: Session,
  tick: number,
  tickSeconds: number,
  onSeek: (tick: number) => void,
) {
  const { timeline, clock: time } = session
  if (!timeline || !time) return nothing
  const { durationTicks, markers } = timeline
  const at = (t: number) => clock(t * tickSeconds)
  return html`
    <section class="timeline" aria-label="Replay controls">
      <button
        type="button"
        class="primary"
        aria-label=${time.paused ? "Play" : "Pause"}
        @click=${() => {
          if (time.paused && tick >= durationTicks) onSeek(0)
          time.setPaused(!time.paused)
          ui.refresh()
        }}
      >
        ${icon(time.paused ? "play" : "pause")}
      </button>
      <span class="time">${at(tick)} of ${at(durationTicks)}</span>
      <div class="scrub">
        <input
          type="range"
          min="0"
          max=${durationTicks}
          step="30"
          aria-label="Position"
          aria-valuetext=${at(tick)}
          style="--fill:${durationTicks ? tick / durationTicks : 0}"
          .value=${String(tick)}
          @change=${(event: Event) =>
            onSeek(Number((event.currentTarget as HTMLInputElement).value))}
        />
        ${markers.map(
          (m) =>
            html`<i
              class="scrub-mark"
              data-kind=${m.kind}
              style="left:${(m.tick / (durationTicks || 1)) * 100}%"
            ></i>`,
        )}
      </div>
      ${speedPicker(time.speed, FAST_SPEEDS, (speed) => {
        time.setSpeed(speed)
        ui.refresh()
      })}
      <details class="events">
        <summary>${plural(markers.length, "event")}</summary>
        <ol>
          ${markers.map(
            (m) =>
              html`<li>
                <button type="button" @click=${() => onSeek(m.tick)}>
                  <span>${at(m.tick)}</span> ${markerText(m.label)}
                </button>
              </li>`,
          )}
        </ol>
      </details>
    </section>
  `
}
