// How a colony has changed: its family tree, its average genome and its numbers over time.
import { html } from "@inglorious/web"
import { nothing } from "lit-html"

import { GENE_MAX, GENES, TUNING } from "@/core/constants"
import type {
  Clade,
  Genome,
  HistorySample,
  SpeciesId,
  WorldSnapshot,
} from "@/core/types"
import { speciesStats } from "@/core/world"

import { lineChart } from "./charts"
import type { Ui } from "./context"
import { lineColor } from "./parts"
import { clock, GENE_TEXT, geneShift, plural, signed } from "./text"

/** Each gene against a reference genome, which is ticked on the bar. */
export const geneRows = (
  genome: Readonly<Genome>,
  reference: Readonly<Genome>,
  label: string,
) => html`
  <ul class="gene-rows" aria-label=${label}>
    ${GENES.map((gene) => {
      const delta = Math.round(genome[gene] - reference[gene])
      return html`<li>
        <span>${GENE_TEXT[gene].name}</span>
        <span class="gene-track" aria-hidden="true"
          ><i
            style="transform:scaleX(${Math.min(1, genome[gene] / GENE_MAX)})"
          ></i
          ><b style="left:${(reference[gene] / GENE_MAX) * 100}%"></b
        ></span>
        <strong>${Math.round(genome[gene])}</strong>
        <em class=${delta > 0 ? "up" : delta < 0 ? "down" : ""}
          >${delta === 0 ? "" : signed(delta)}</em
        >
      </li>`
    })}
  </ul>
`

/** Depth-first rows, so every branch sits under the one it came from. */
export function treeRows(clades: readonly Clade[], id: SpeciesId) {
  const mine = clades.filter((clade) => clade.speciesId === id)
  const rows: { clade: Clade; depth: number }[] = []
  const add = (parentId: number | null, depth: number) => {
    for (const clade of mine)
      if (clade.parentId === parentId) {
        rows.push({ clade, depth })
        add(clade.id, depth + 1)
      }
  }
  add(null, 0)
  return rows
}

export function cladeTree(
  clades: readonly Clade[],
  id: SpeciesId,
  tick: number,
  color: string,
) {
  const rows = treeRows(clades, id)
  const now = Math.max(1, tick)
  const largest = Math.max(1, ...rows.map(({ clade }) => clade.peak))
  return html`
    <ol class="tree" style="--c:${color}">
      ${rows.map(({ clade, depth }) => {
        const parent = clades.find((c) => c.id === clade.parentId)
        const born = (clade.bornTick / now) * 100
        return html`<li
          class=${clade.alive ? "" : "gone"}
          style="--depth:${Math.min(depth, 5)}"
        >
          <span class="tree-name"
            ><strong>${clade.name}</strong> ${
              clade.alive
                ? plural(clade.alive, "cell")
                : html`<span class="muted">died out</span>`
            }<small
              >${
                parent
                  ? `${clock(clade.bornTick * TUNING.tick)}  ${geneShift(clade.founder, parent.founder)}`
                  : "The strain you started with"
              }</small
            ></span
          >
          <span class="tree-line" title="Peak ${clade.peak}" aria-hidden="true"
            ><i
              style="left:${born}%;height:${2 + (clade.peak / largest) * 8}px"
            ></i
          ></span>
        </li>`
      })}
    </ol>
  `
}

export const populationChart = (
  ui: Ui,
  history: readonly HistorySample[],
  colonies: readonly { id: SpeciesId; name: string; color: number }[],
  focusId: SpeciesId | null,
) =>
  lineChart({
    title: "Population",
    unit: "living cells",
    times: history.map((s) => s.time),
    series: colonies.map(({ id, name, color }) => ({
      name,
      color: lineColor(ui, color),
      strong: id === focusId,
      values: history.map((s) => s.population[id] ?? 0),
    })),
  })

export const dnaChart = (
  ui: Ui,
  history: readonly HistorySample[],
  colonies: readonly { id: SpeciesId; name: string; color: number }[],
  focusId: SpeciesId | null,
) =>
  lineChart({
    title: "DNA in reserve",
    unit: "points",
    times: history.map((s) => s.time),
    series: colonies.map(({ id, name, color }) => ({
      name,
      color: lineColor(ui, color),
      strong: id === focusId,
      values: history.map((s) => s.dna[id] ?? 0),
    })),
  })

/** The in-match panel. */
export function evolutionPanel(
  ui: Ui,
  world: WorldSnapshot,
  id: SpeciesId,
  options: { onClose: () => void; onPick: (id: SpeciesId) => void },
) {
  const species = world.species[id]!
  const stats = speciesStats(world)[id]!
  const colonies = world.config.colonies.map((c) => world.species[c.id]!)
  const history = world.history as readonly HistorySample[]
  const clades = world.clades as readonly Clade[]
  // Online, reserves stay secret until the match ends.
  const showDna = ui.services.view.session?.mode !== "online"
  return html`
    <aside class="drawer" aria-labelledby="evolution-title">
      <header>
        <h2 id="evolution-title" tabindex="-1">Evolution</h2>
        <label
          ><span class="sr-only">Colony</span>
          <select
            @change=${(event: Event) =>
              options.onPick((event.currentTarget as HTMLSelectElement).value)}
          >
            ${colonies.map(
              (c) =>
                html`<option value=${c.id} ?selected=${c.id === id}>
                  ${c.name}
                </option>`,
            )}
          </select></label
        >
        <button type="button" class="quiet" @click=${options.onClose}>
          Close
        </button>
      </header>
      <section>
        <h3>Branches</h3>
        ${cladeTree(clades, id, world.tick, lineColor(ui, species.color))}
      </section>
      <section>
        <h3>Average genome against the founders</h3>
        ${
          stats.count
            ? geneRows(stats.genome, species.genome, "Average genome")
            : html`<p class="empty">No living cells.</p>`
        }
        <p class="muted">Deepest generation: ${stats.maxGeneration}</p>
      </section>
      <section>${populationChart(ui, history, colonies, id)}</section>
      ${
        showDna
          ? html`<section>${dnaChart(ui, history, [species], id)}</section>`
          : nothing
      }
    </aside>
  `
}
