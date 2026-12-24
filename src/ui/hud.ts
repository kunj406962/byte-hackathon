import { html } from "@inglorious/web"
import { nothing, render } from "lit-html"

import {
  BASE_GENOME,
  GENES,
  GENOME_BUDGET,
  MATCH_SECONDS,
  SPECIES_IDS,
} from "@/core/constants"
import { isGenome } from "@/core/engine"
import type { PlayerAction } from "@/core/events"
import { phenotype, SPECIES_PRESETS } from "@/core/genetics"
import type {
  AbilityId,
  Gene,
  Genome,
  SpeciesId,
  WorldSnapshot,
  WorldState,
} from "@/core/types"
import { countPopulation } from "@/core/world"
import { evolutionTarget, getGameplayView } from "@/gameplay"

import type { Sound } from "./sound"

const SECONDS_PER_MINUTE = 60
const DNA_POP_MS = 1100
// Gameplay's read helpers never write; they are typed for the mutable world they also serve.
const readable = (world: WorldSnapshot) => world as unknown as WorldState

const GENE_INFO: Record<Gene, { label: string; blurb: string }> = {
  aggression: {
    label: "Aggression",
    blurb: "Harder hits and tougher membranes, but a hungrier body.",
  },
  mobility: {
    label: "Mobility",
    blurb: "Faster swimming to reach food and flee, at an energy cost.",
  },
  metabolism: {
    label: "Metabolism",
    blurb: "Larger energy reserves and cheaper upkeep for long matches.",
  },
  reproduction: {
    label: "Reproduction",
    blurb: "Divides sooner and more often; offspring are born frail.",
  },
}

const PRESETS: { id: string; label: string; note: string; genome: Genome }[] = [
  {
    id: "balanced",
    label: "Balanced",
    note: "Even spread",
    genome: BASE_GENOME,
  },
  {
    id: "predator",
    label: "Predator",
    note: "Hunts rivals",
    genome: SPECIES_PRESETS.predator,
  },
  {
    id: "colonizer",
    label: "Colonizer",
    note: "Outbreeds",
    genome: SPECIES_PRESETS.colonizer,
  },
  {
    id: "survivor",
    label: "Survivor",
    note: "Outlasts",
    genome: SPECIES_PRESETS.survivor,
  },
]

const ABILITY_INFO: Record<
  AbilityId,
  { label: string; key: string; blurb: string }
> = {
  bloodlust: {
    label: "Bloodlust",
    key: "Q",
    blurb: "Frenzy: more damage and speed",
  },
  "directed-evolution": {
    label: "Evolve",
    key: "R",
    blurb: "Pick a mutation for offspring",
  },
  mitosis: { label: "Mitosis", key: "E", blurb: "Every well-fed cell divides" },
  "toxic-bloom": {
    label: "Toxic Bloom",
    key: "T",
    blurb: "Poison cloud that spares you",
  },
}

const REASONS: Record<string, string> = {
  "on-cooldown": "Recharging",
  "insufficient-dna": "Needs more DNA",
  "offer-open": "Choose a mutation",
  "not-running": "Match not running",
}

export interface HudOptions {
  /** Pause or resume the engine; omitted in tests. */
  setPaused?: (paused: boolean) => void
  /** Puts the arena into Toxic Bloom targeting mode. */
  armToxicBloom?: () => void
  sound?: Sound
}

export function createHud(
  root: HTMLElement,
  dispatch: (action: PlayerAction) => void,
  { setPaused, armToxicBloom, sound }: HudOptions = {},
) {
  // Editor text is kept as typed, so invalid input stays visible instead of turning into NaN.
  let drafts = draftsOf(BASE_GENOME)
  // The landing page shows once per visit; "Enter the ecosystem" opens the genome editor.
  let landing = true
  let showControls = false
  let paused = false
  let targeting = false
  let lastWorld: WorldSnapshot | null = null
  let lastTick = -1
  let announced = false
  // Floating +N / -N beside the DNA counter whenever the authoritative value changes.
  let lastDna: number | null = null
  let dnaPops: { id: number; delta: number; at: number }[] = []
  let popId = 0

  const genome = (): Genome =>
    Object.fromEntries(
      GENES.map((gene) => [gene, parseDraft(drafts[gene])]),
    ) as unknown as Genome
  const rerender = () => lastWorld && renderHud(lastWorld)
  const start = (event: SubmitEvent) => {
    event.preventDefault()
    const chosen = genome()
    if (isGenome(chosen)) dispatch({ type: "START_MATCH", genome: chosen })
  }
  const reset = () => {
    if (paused) togglePause()
    dispatch({ type: "RESET_MATCH" })
  }
  const togglePause = () => {
    if (lastWorld?.match.phase !== "running" && !paused) return
    paused = !paused
    setPaused?.(paused)
    rerender()
  }
  const useAbility = (id: AbilityId) => {
    if (id === "toxic-bloom") armToxicBloom?.()
    else
      dispatch({ type: "ACTIVATE_ABILITY", speciesId: "player", abilityId: id })
    sound?.play("ability")
  }

  const renderHud = (world: WorldSnapshot) => {
    lastWorld = world
    const { match, species } = world
    const isSetup = match.phase === "setup"
    if (!isSetup) drafts = draftsOf(BASE_GENOME)
    if (isSetup) {
      announced = false
      lastDna = null
      dnaPops = []
    }
    if (world.tick !== lastTick) {
      lastTick = world.tick
      sound?.events(world.events)
    }
    const population = countPopulation(world)
    const total = Math.max(
      1,
      population.player + population["rival-a"] + population["rival-b"],
    )

    render(
      html`
        <header class="topbar">
          <div class="brand" aria-hidden="true">SWARM</div>
          <span class="timer" role="timer" aria-label="Time remaining"
            >${clock(match.elapsedSeconds)}</span
          >
          <ul class="populations" aria-label="Living organisms">
            ${SPECIES_IDS.map(
              (id) =>
                html`<li data-species=${id}>
                  <span class="dot" aria-hidden="true"></span
                  >${species[id].name}
                  <strong>${population[id]}</strong>
                </li>`,
            )}
          </ul>
          <div class="share" aria-hidden="true">
            ${SPECIES_IDS.map(
              (id) =>
                html`<span
                  data-species=${id}
                  style="flex-grow:${population[id] / total}"
                ></span>`,
            )}
          </div>
          ${
            isSetup
              ? nothing
              : html`<div class="topbar-actions">
                  <button type="button" class="ghost" @click=${reset}>
                    Reset match
                  </button>
                  ${
                    match.phase === "running"
                      ? html`<button
                          type="button"
                          class="ghost"
                          aria-pressed=${paused}
                          @click=${togglePause}
                        >
                          ${paused ? "Resume" : "Pause"}
                        </button>`
                      : nothing
                  }
                  ${
                    sound
                      ? html`<button
                          type="button"
                          class="ghost icon"
                          aria-pressed=${!sound.muted}
                          aria-label=${sound.muted ? "Unmute sound" : "Mute sound"}
                          @click=${() => {
                            sound.toggle()
                            rerender()
                          }}
                        >
                          ${sound.muted ? "♪̸" : "♪"}
                        </button>`
                      : nothing
                  }
                </div>`
          }
        </header>
        ${isSetup ? (landing ? renderLanding() : renderMenu()) : nothing}
        ${match.phase === "running" ? renderPlay(world) : nothing}
        ${
          paused && match.phase === "running"
            ? html`<section
                class="overlay pause"
                role="dialog"
                aria-label="Paused"
              >
                <h2>Paused</h2>
                <p>The swarm waits. Press P or Escape to continue.</p>
                <button type="button" class="primary" @click=${togglePause}>
                  Resume
                </button>
              </section>`
            : nothing
        }
        ${match.phase === "finished" ? renderResults(world) : nothing}
      `,
      root,
    )
  }

  const enter = () => {
    landing = false
    rerender()
  }
  const toggleControls = () => {
    showControls = !showControls
    rerender()
  }

  const renderLanding = () => html`
    <section class="landing" aria-label="SWARM">
      <div class="landing-life" aria-hidden="true">
        ${CELLS.map(
          ([x, y, size, hue, delay]) =>
            html`<span
              class="cell cell-${hue}"
              style="left:${x}%;top:${y}%;--size:${size}px;--delay:${delay}s"
            ></span>`,
        )}
      </div>
      <nav class="landing-nav">
        <span class="brand">SWARM</span>
        <span class="nav-meta">Three-minute matches · Single player</span>
      </nav>
      <div class="landing-hero">
        <p class="eyebrow">Real-time evolutionary strategy</p>
        <h1 class="landing-title">SWARM</h1>
        <p class="landing-tagline">Outlive. Adapt. Evolve.</p>
        <p class="landing-copy">
          Command an evolving species in a microscopic battle for survival.
          Shape your genetics, manipulate the ecosystem, and out-evolve your
          rivals.
        </p>
        <div class="landing-ctas">
          <button type="button" class="cta" @click=${enter}>
            Enter the ecosystem
          </button>
          <button
            type="button"
            class="cta-ghost"
            aria-expanded=${showControls ? "true" : "false"}
            @click=${toggleControls}
          >
            How to play
          </button>
        </div>
        ${
          showControls
            ? html`<ul class="landing-controls">
                <li><kbd>Left click</kbd> attract your colony</li>
                <li><kbd>Right click</kbd> repel it</li>
                <li>
                  <kbd>Q</kbd> Bloodlust · <kbd>R</kbd> Evolve ·
                  <kbd>E</kbd> Mitosis · <kbd>T</kbd> Toxic Bloom
                </li>
                <li>
                  Feed to earn DNA. Most cells at 3:00, or the last colony
                  alive, wins.
                </li>
              </ul>`
            : nothing
        }
        <ul class="landing-features">
          <li><span class="dot dot-player"></span>Autonomous organisms</li>
          <li><span class="dot dot-coral"></span>Real-time evolution</li>
          <li><span class="dot dot-violet"></span>Three competing species</li>
        </ul>
      </div>
      <footer class="landing-foot">
        <a
          href="https://github.com/kunj406962/byte-hackathon"
          target="_blank"
          rel="noreferrer"
          >Source on GitHub</a
        >
        <span>Built with Inglorious Forge</span>
      </footer>
    </section>
  `

  const renderMenu = () => {
    const current = genome()
    const valid = isGenome(current)
    const traits = valid ? phenotype(current) : null
    return html`
      <section class="menu" aria-label="Main menu">
        <form class="genome-form" @submit=${start}>
          <div class="menu-head">
            <div>
              <h1>SWARM</h1>
              <p class="tagline">
                Engineer a microbe. Outlast two rival colonies for three
                minutes.
              </p>
            </div>
            <button type="submit" class="primary" ?disabled=${!valid}>
              Start match
            </button>
          </div>
          <fieldset class="presets">
            <legend>Strain presets</legend>
            ${PRESETS.map(
              (preset) =>
                html`<button
                  type="button"
                  class="preset"
                  aria-pressed=${sameGenome(current, preset.genome)}
                  @click=${() => {
                    drafts = draftsOf(preset.genome)
                    rerender()
                  }}
                >
                  <strong>${preset.label}</strong><span>${preset.note}</span>
                </button>`,
            )}
          </fieldset>
          <fieldset class="genes">
            <legend>Starting genome</legend>
            ${GENES.map(
              (gene) => html`
                <label class="gene" data-gene=${gene}>
                  <span class="gene-name">${GENE_INFO[gene].label}</span>
                  <input
                    name=${gene}
                    type="number"
                    min="0"
                    max=${GENOME_BUDGET}
                    step="1"
                    required
                    .value=${drafts[gene]}
                    @input=${(event: Event) => {
                      const input = event.currentTarget as HTMLInputElement
                      drafts = { ...drafts, [gene]: input.value }
                      rerender()
                    }}
                  />
                  <span class="gene-bar" aria-hidden="true"
                    ><span
                      style="width:${Math.min(100, parseDraft(drafts[gene]) || 0)}%"
                    ></span
                  ></span>
                  <span class="gene-blurb">${GENE_INFO[gene].blurb}</span>
                </label>
              `,
            )}
          </fieldset>
          <p class="budget" role="status">${describeBudget(current)}</p>
          ${
            traits
              ? html`<dl class="traits" aria-label="Resulting traits">
                  <div>
                    <dt>Speed</dt>
                    <dd>${Math.round(traits.maxSpeed)}</dd>
                  </div>
                  <div>
                    <dt>Health</dt>
                    <dd>${Math.round(traits.maxHealth)}</dd>
                  </div>
                  <div>
                    <dt>Damage</dt>
                    <dd>${traits.damage.toFixed(1)}</dd>
                  </div>
                  <div>
                    <dt>Energy store</dt>
                    <dd>${Math.round(traits.maxEnergy)}</dd>
                  </div>
                  <div>
                    <dt>Upkeep / s</dt>
                    <dd>${traits.basalBurn.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt>Division every</dt>
                    <dd>${traits.reproCooldown.toFixed(1)} s</dd>
                  </div>
                </dl>`
              : nothing
          }
          <details class="howto">
            <summary>How to play</summary>
            <ul>
              <li>
                <kbd>Left click</kbd> attracts your colony;
                <kbd>Right click</kbd> repels it.
              </li>
              <li>
                Cells earn <strong>DNA</strong> by feeding. Spend it on
                abilities: <kbd>Q</kbd> Bloodlust, <kbd>R</kbd> Evolve (then
                <kbd>1</kbd>–<kbd>3</kbd>), <kbd>E</kbd> Mitosis,
                <kbd>T</kbd> Toxic Bloom at the cursor.
              </li>
              <li>Evolve steers every newborn toward your chosen mutation.</li>
              <li>
                Most cells after 3:00 wins, or be the last colony alive.
                <kbd>P</kbd> pauses.
              </li>
            </ul>
          </details>
        </form>
      </section>
    `
  }

  const renderPlay = (world: WorldSnapshot) => {
    const view = getGameplayView(readable(world), "player")
    const now = performance.now()
    if (lastDna !== null && view.dna !== lastDna)
      dnaPops = [
        ...dnaPops,
        { id: popId++, delta: view.dna - lastDna, at: now },
      ]
    lastDna = view.dna
    dnaPops = dnaPops.filter((pop) => now - pop.at < DNA_POP_MS)
    const mine = world.organisms.filter((o) => o.speciesId === "player")
    const maxGeneration = mine.reduce((m, o) => Math.max(m, o.generation), 0)
    const startGenome = world.species.player.genome
    const target = evolutionTarget(readable(world), "player")
    const counters = world.counters.player
    const mean = meanGenome(mine.map((o) => o.genome))
    return html`
      <aside class="stats" aria-label="Your colony">
        <h2>Your strain</h2>
        <dl class="counters">
          <div>
            <dt>Generation</dt>
            <dd>${maxGeneration}</dd>
          </div>
          <div>
            <dt>Births</dt>
            <dd>${counters.births}</dd>
          </div>
          <div>
            <dt>Kills</dt>
            <dd>${counters.kills}</dd>
          </div>
          <div>
            <dt>Deaths</dt>
            <dd>${counters.deaths}</dd>
          </div>
        </dl>
        <ul class="drift" aria-label="Average genome">
          ${GENES.map((gene) => {
            const value = mean ? mean[gene] : 0
            const delta = value - startGenome[gene]
            return html`<li data-gene=${gene}>
              <span>${GENE_INFO[gene].label}</span>
              <span class="gene-bar"
                ><span style="width:${value}%"></span>${
                  target
                    ? html`<i
                        class="target"
                        style="left:${target[gene]}%"
                        title="Evolution target"
                      ></i>`
                    : nothing
                }</span
              >
              <strong>${value.toFixed(0)}</strong>
              <em class=${delta > 0.5 ? "up" : delta < -0.5 ? "down" : ""}
                >${Math.abs(delta) < 0.5 ? "·" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)}`}</em
              >
            </li>`
          })}
        </ul>
      </aside>
      <section class="dock" aria-label="Abilities">
        <div class="dna" aria-label="DNA">
          <span>DNA</span><strong>${view.dna}</strong>
          ${dnaPops.map(
            (pop) =>
              html`<em
                class=${pop.delta > 0 ? "dna-pop gain" : "dna-pop spend"}
                aria-hidden="true"
                >${pop.delta > 0 ? "+" : "−"}${Math.abs(pop.delta)}</em
              >`,
          )}
        </div>
        <div class="abilities">
          ${view.abilities.map((ability) => {
            const info = ABILITY_INFO[ability.id]
            const progress = ability.cooldownSeconds
              ? 1 - ability.cooldownRemaining / ability.cooldownSeconds
              : 1
            const active =
              (ability.id === "bloodlust" && view.bloodlustSecondsLeft > 0) ||
              (ability.id === "toxic-bloom" && targeting)
            return html`<button
              type="button"
              class="ability"
              data-ability=${ability.id}
              ?disabled=${!ability.available}
              aria-pressed=${active}
              title=${ability.reason ? (REASONS[ability.reason] ?? ability.reason) : info.blurb}
              style="--progress:${progress}"
              @click=${() => useAbility(ability.id)}
            >
              <kbd>${info.key}</kbd>
              <span class="ability-name">${info.label}</span>
              <span class="ability-meta"
                >${
                  ability.cooldownRemaining > 0
                    ? `${Math.ceil(ability.cooldownRemaining)}s`
                    : `${ability.dnaCost} DNA`
                }</span
              >
            </button>`
          })}
        </div>
        ${
          view.bloodlustSecondsLeft > 0
            ? html`<p class="status-chip lust">
                Bloodlust ${Math.ceil(view.bloodlustSecondsLeft)}s
              </p>`
            : nothing
        }
        ${
          targeting
            ? html`<p class="status-chip">
                Click the arena to release Toxic Bloom · Esc cancels
              </p>`
            : nothing
        }
      </section>
      ${
        view.offer
          ? html`<section
              class="offer"
              role="dialog"
              aria-label="Choose a mutation"
            >
              <h2>
                Directed evolution
                <span>${Math.ceil(view.offer.secondsLeft)}s</span>
              </h2>
              <div class="choices">
                ${view.offer.choices.map(
                  (choice, index) =>
                    html`<button
                      type="button"
                      class="choice"
                      @click=${() =>
                        dispatch({
                          type: "SELECT_MUTATION",
                          speciesId: "player",
                          mutationId: choice.id,
                        })}
                    >
                      <kbd>${index + 1}</kbd>
                      <strong>${choice.label.split(":")[0]}</strong>
                      <span>${choice.label.split(":")[1]?.trim()}</span>
                    </button>`,
                )}
              </div>
            </section>`
          : nothing
      }
    `
  }

  const renderResults = (world: WorldSnapshot) => {
    if (world.match.phase !== "finished") return nothing
    const { result } = world.match
    const [winner, runnerUp] = result.winnerIds
    const headline = runnerUp
      ? "Draw"
      : winner
        ? `${world.species[winner].name} wins`
        : "All species extinct"
    if (!announced) {
      announced = true
      if (winner === "player" && !runnerUp) sound?.play("victory")
    }
    const generation = (id: SpeciesId) =>
      world.organisms
        .filter((o) => o.speciesId === id)
        .reduce((m, o) => Math.max(m, o.generation), 0)
    return html`<section
      class="overlay results"
      role="dialog"
      aria-label="Match results"
    >
      <p class="result" aria-live="polite" data-winner=${winner ?? "none"}>
        ${headline}
      </p>
      <p class="subtitle">
        ${result.reason === "elimination" ? "Last colony standing" : "Most cells when time ran out"}
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Colony</th>
            <th scope="col">Alive</th>
            <th scope="col">Births</th>
            <th scope="col">Kills</th>
            <th scope="col">Deaths</th>
            <th scope="col">Top gen</th>
          </tr>
        </thead>
        <tbody>
          ${SPECIES_IDS.map((id) => {
            const c = world.counters[id]
            return html`<tr data-species=${id}>
              <th scope="row">
                <span class="dot"></span>${world.species[id].name}
              </th>
              <td>${result.population[id]}</td>
              <td>${c.births}</td>
              <td>${c.kills}</td>
              <td>${c.deaths}</td>
              <td>${generation(id)}</td>
            </tr>`
          })}
        </tbody>
      </table>
      <button type="button" class="primary" @click=${reset}>Play again</button>
    </section>`
  }

  return Object.assign(renderHud, {
    togglePause,
    setTargeting(value: boolean) {
      targeting = value
      rerender()
    },
    /** Choice ids of the open evolution offer, for number keys. */
    offerChoiceIds: () =>
      lastWorld
        ? (getGameplayView(readable(lastWorld), "player").offer?.choices.map(
            (c) => c.id,
          ) ?? [])
        : [],
  })
}

// Decorative background microbes: [left %, top %, size px, colour, animation delay s].
const CELLS: [number, number, number, string, number][] = [
  [8, 18, 46, "player", 0],
  [16, 72, 28, "player", -3],
  [26, 40, 18, "violet", -6],
  [72, 14, 34, "coral", -2],
  [86, 62, 52, "violet", -5],
  [64, 80, 24, "coral", -8],
  [92, 30, 20, "player", -4],
  [40, 88, 30, "violet", -1],
  [54, 10, 16, "player", -7],
  [4, 50, 22, "coral", -9],
  [78, 44, 14, "player", -2.5],
  [34, 12, 26, "coral", -4.5],
]

function draftsOf(genome: Readonly<Genome>): Record<Gene, string> {
  return Object.fromEntries(
    GENES.map((gene) => [gene, String(genome[gene])]),
  ) as Record<Gene, string>
}

function parseDraft(text: string) {
  return /^\d+$/.test(text) ? Number(text) : NaN
}

function sameGenome(a: Genome, b: Genome) {
  return GENES.every((gene) => a[gene] === b[gene])
}

function meanGenome(genomes: readonly Genome[]): Genome | null {
  if (genomes.length === 0) return null
  const mean = { aggression: 0, mobility: 0, metabolism: 0, reproduction: 0 }
  for (const genome of genomes)
    for (const gene of GENES) mean[gene] += genome[gene] / genomes.length
  return mean
}

function clock(elapsedSeconds: number) {
  const seconds = Math.max(0, Math.ceil(MATCH_SECONDS - elapsedSeconds))
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`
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
