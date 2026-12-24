import "./ui/styles.css"

import { Engine } from "@inglorious/engine/core/engine.js"

import type { BattlefieldView, Session } from "./app/contracts"
import { createLocalSession, type LocalSession } from "./app/local-session"
import { createReplaySession } from "./app/replay"
import { loadSettings } from "./app/settings"
import { bindPlayerInput } from "./gameplay/input"
import { createNetClient, type OnlineSession } from "./net/client"
import { createProgress } from "./progress/progress"
import { createBattlefield } from "./rendering/battlefield"
import { drawPortrait } from "./rendering/portrait"
import { createApp } from "./ui/app"

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")
const hud = document.querySelector<HTMLElement>("#hud")
if (!canvas || !hud) throw new Error("SWARM requires a canvas and HUD")

/** Where the match server lives. Without one the game is single-player and says so. */
const serverUrl: string | undefined =
  import.meta.env.VITE_SERVER_URL ||
  (import.meta.env.DEV ? `ws://${location.hostname}:8787/ws` : undefined)

const view: BattlefieldView = {
  session: null,
  settings: loadSettings(),
  selectedId: null,
  aiming: null,
}
const { configs, battlefield } = createBattlefield(canvas, view)
const app = createApp(hud, {
  net: serverUrl ? createNetClient(serverUrl) : null,
  progress: createProgress(),
  view,
  battlefield,
  portrait: drawPortrait,
  createLocal: createLocalSession,
  openReplay: createReplaySession,
  replayOf: (session: Session) =>
    "recording" in session
      ? (session as LocalSession | OnlineSession).recording()
      : null,
})

const engine = new Engine(...configs, {
  systems: [
    {
      update(_entities: unknown, seconds: number) {
        view.session?.advance?.(seconds)
        app.render()
      },
    },
  ],
})
await engine.init()
const unbindInput = bindPlayerInput({
  canvas,
  battlefield,
  view,
  getKeys: () => view.settings.keys,
  dispatch: (action) => view.session?.send(action),
  onAbility: app.onAbility,
  onOfferChoice: app.onOfferChoice,
  onStanceNext: app.onStanceNext,
  onHold: app.onHold,
  onPause: app.onPause,
  onSelect: app.onSelect,
  onAimEnd: app.onAimEnd,
})
import.meta.hot?.dispose(() => {
  unbindInput()
  engine.stop()
})
engine.start()
