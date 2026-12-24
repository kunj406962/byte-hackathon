// The real dish before the match: terrain, feeding grounds, poison and every colony's seat.
import { html } from "@inglorious/web"
import { nothing, svg } from "lit-html"

import { BIOMES } from "@/core/biomes"
import type { MatchConfig, WorldState } from "@/core/types"
import { createMatchWorld, spawnPoints } from "@/core/world"

import type { Ui } from "./context"
import { lineColor } from "./parts"
import { plural } from "./text"

type Terrain = Pick<WorldState, "arena" | "obstacles" | "hotspots" | "hazards">

/** Recent maps: screens redraw far more often than the choice of map changes. */
const cache = new Map<string, Terrain>()
const CACHED = 24

function terrain(config: MatchConfig): Terrain {
  const key = `${config.seed} ${config.biome} ${config.colonies.length}`
  let map = cache.get(key)
  if (!map) {
    const { arena, obstacles, hotspots, hazards } = createMatchWorld(config)
    map = { arena, obstacles, hotspots, hazards }
    if (cache.size >= CACHED) cache.delete(cache.keys().next().value!)
    cache.set(key, map)
  }
  return map
}

export function dishMap(ui: Ui, config: MatchConfig) {
  const { arena, obstacles, hotspots, hazards } = terrain(config)
  const { radius: r } = arena
  const flip = (y: number) => r * 2 - y
  const spawns = spawnPoints(config.colonies.length)
  const biome = BIOMES[config.biome]
  const parts = [
    `${config.colonies.length} colonies`,
    hotspots.length && plural(hotspots.length, "feeding ground"),
    obstacles.length && `${obstacles.length} obstacles`,
    hazards.length && `${hazards.length} poison pools`,
    biome.current.kind !== "none" && "a drifting current",
    biome.wildlife.stalkers > 0 && "wild predators",
    biome.wildlife.stalkers === 0 &&
      biome.wildlife.grazers > 0 &&
      "harmless grazers",
  ].filter((part) => typeof part === "string")
  return html`
    <figure class="dish-map">
      <svg
        viewBox="${-r * 0.06} ${-r * 0.06} ${r * 2.12} ${r * 2.12}"
        role="img"
        aria-label="Map of ${biome.name}: ${parts.join(", ")}"
      >
        <circle class="dish-rim" cx=${r} cy=${r} r=${r} />
        <path
          class="dish-ticks"
          d="M${r} ${-r * 0.05}V${r * 0.03}M${r} ${r * 1.97}V${r * 2.05}M${-r * 0.05} ${r}H${r * 0.03}M${r * 1.97} ${r}H${r * 2.05}"
        />
        ${hotspots.map(
          (h) =>
            svg`<circle class="dish-hotspot" cx=${h.position.x} cy=${flip(h.position.y)} r=${h.radius} />`,
        )}
        ${hazards.map(
          (h) =>
            svg`<circle class="dish-poison" cx=${h.position.x} cy=${flip(h.position.y)} r=${h.radius} />`,
        )}
        ${obstacles.map(
          (o) =>
            svg`<circle class="dish-rock" cx=${o.position.x} cy=${flip(o.position.y)} r=${o.radius} />`,
        )}
        ${
          biome.current.kind === "none"
            ? nothing
            : svg`<path class="dish-current" d="M${r * 0.42} ${r * 0.62}A${r * 0.7} ${r * 0.7} 0 0 1 ${r * 1.5} ${r * 0.52}m-26 -34l28 32l-42 10" />`
        }
        ${spawns.map((at, i) => {
          const color = lineColor(ui, config.colonies[i]!.color)
          return svg`<g style="--c:${color}">
            <circle class="dish-seat" cx=${at.x} cy=${flip(at.y)} r="34" />
            ${i === 0 ? svg`<circle class="dish-seat mine" cx=${at.x} cy=${flip(at.y)} r="52" />` : nothing}
          </g>`
        })}
      </svg>
      <figcaption>${parts.join(", ")}</figcaption>
    </figure>
  `
}
