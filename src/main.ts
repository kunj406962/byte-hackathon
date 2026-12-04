import "./ui/styles.css"

import { Engine } from "@inglorious/engine/core/engine.js"

import { ARENA } from "./core/constants"
import { createSimulationConfig, readWorld } from "./core/engine"
import { dispatchPlayerAction } from "./gameplay/controls"
import { bindPlayerInput } from "./gameplay/input"
import { createBattlefield } from "./rendering/battlefield"
import { createHud } from "./ui/hud"

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")
const hud = document.querySelector<HTMLElement>("#hud")
if (!canvas || !hud) throw new Error("SWARM requires a canvas and HUD")

canvas.width = ARENA.width
canvas.height = ARENA.height

const renderHud = createHud(hud, (action) =>
  dispatchPlayerAction(engine, action),
)
const engine = new Engine(
  ...createBattlefield(canvas),
  createSimulationConfig(),
  {
    systems: [{ update: (entities) => renderHud(readWorld(entities)) }],
  },
)

await engine.init()
const unbindInput = bindPlayerInput({
  canvas,
  getOfferChoiceIds: () =>
    readWorld(engine.getState()).gameplay.offers.player?.choices.map(
      ({ id }) => id,
    ) ?? [],
  dispatch: (action) => dispatchPlayerAction(engine, action),
})
import.meta.hot?.dispose(() => {
  unbindInput()
  engine.stop()
})
engine.start()
