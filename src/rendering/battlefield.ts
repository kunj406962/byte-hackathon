import type { GameConfig, Render } from "@inglorious/engine"
import { createRenderer } from "@inglorious/renderer-2d"
import { renderCircle } from "@inglorious/renderer-2d/shapes/circle.js"
import { v } from "@inglorious/utils/v.js"

import { readWorld } from "@/core/engine"
import type { Point, SpeciesId, WorldSnapshot } from "@/core/types"

const COLONY_COLORS = {
  player: "#5eead4",
  "rival-a": "#fb8b82",
  "rival-b": "#c4a1ff",
} satisfies Record<SpeciesId, string>
const CELL_RADIUS = 7
const NUCLEUS_RADIUS = 2
const NUTRIENT_RADIUS = 2.5
const NUTRIENT_COLOR = "#e8c478"

export function createBattlefield(canvas: HTMLCanvasElement): GameConfig[] {
  const render: Render = (_entity, ctx, api) =>
    renderBattlefield(readWorld(api.getEntities()), ctx)
  return [
    createRenderer(canvas),
    {
      types: { Battlefield: { render } },
      entities: { battlefield: { type: "Battlefield", position: v(0, 0, 0) } },
    },
  ]
}

export function renderBattlefield(
  world: WorldSnapshot,
  ctx: CanvasRenderingContext2D,
) {
  for (const { position } of world.nutrients) {
    drawCircle(ctx, position, NUTRIENT_RADIUS, NUTRIENT_COLOR, NUTRIENT_COLOR)
  }
  for (const { speciesId, position } of world.organisms) {
    const color = COLONY_COLORS[speciesId]
    drawCircle(ctx, position, CELL_RADIUS, color, "#152a38")
    drawCircle(ctx, position, NUCLEUS_RADIUS, color, color)
  }
}

function drawCircle(
  ctx: CanvasRenderingContext2D,
  { x, y }: Point,
  radius: number,
  color: string,
  backgroundColor: string,
) {
  renderCircle(
    {
      type: "PreviewCircle",
      offset: v(x, 0, y),
      radius,
      color,
      backgroundColor,
    },
    ctx,
  )
}
