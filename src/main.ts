import "./ui/styles.css"

import { Engine } from "@inglorious/engine/core/engine.js"

import { ARENA } from "./core/constants"
import { createSimulationConfig, readWorld } from "./core/engine"
import { dispatchPlayerAction } from "./gameplay/controls"
import { bindPlayerInput } from "./gameplay/input"
import { createBattlefield } from "./rendering/battlefield"
import { createHud } from "./ui/hud"
import { createSound } from "./ui/sound"

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")
const hud = document.querySelector<HTMLElement>("#hud")
if (!canvas || !hud) throw new Error("SWARM requires a canvas and HUD")

canvas.width = ARENA.width
canvas.height = ARENA.height

let paused = false
const renderHud = createHud(
  hud,
  (action) => {
    if (action.type === "RESET_MATCH") unbindInput.cancelTargeting()
    if (!paused) dispatchPlayerAction(engine, action)
  },
  {
    armToxicBloom: () => unbindInput.armToxicBloom(),
    setPaused(value) {
      paused = value
      if (paused) unbindInput.cancelTargeting()
      engine.notify(paused ? "pause" : "resume")
    },
    sound: createSound(),
  },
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
  getOfferChoiceIds: renderHud.offerChoiceIds,
  onPause: renderHud.togglePause,
  onTargetingChange: renderHud.setTargeting,
  dispatch: (action) => {
    if (!paused) dispatchPlayerAction(engine, action)
  },
})
import.meta.hot?.dispose(() => {
  unbindInput()
  engine.stop()
})
engine.start()
