// Dev only: every screen with the real simulation, battlefield, input, replays and progress, and a
// network client that the page script (window.harness) moves by hand. `?online` starts connected,
// `?nonet` runs as a build without a match server.
import "@/ui/styles.css"

import { Engine } from "@inglorious/engine/core/engine.js"

import type { BattlefieldView, NetState } from "@/app/contracts"
import { createLocalSession } from "@/app/local-session"
import { loadSettings } from "@/app/settings"
import { bindPlayerInput } from "@/gameplay/input"
import { createProgress } from "@/progress/progress"
import { createBattlefield } from "@/rendering/battlefield"
import { drawPortrait } from "@/rendering/portrait"
import { createApp } from "@/ui/app"
import { soloConfig } from "@/ui/challenges"
import { PRESETS } from "@/ui/parts"

import {
  fakeNet,
  fakeServices,
  OFFLINE,
  ONLINE,
  onlineSession,
  playOut,
  room,
} from "./fakes"

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!
const query = new URLSearchParams(location.search)
const view: BattlefieldView = {
  session: null,
  settings: loadSettings(),
  selectedId: null,
  aiming: null,
}
const { configs, battlefield } = createBattlefield(canvas, view)
const online = fakeNet(query.has("online") ? ONLINE : OFFLINE)
const app = createApp(
  document.querySelector("#hud")!,
  fakeServices({
    net: query.has("nonet") ? null : online.net,
    progress: createProgress(),
    view,
    battlefield,
    portrait: drawPortrait,
  }),
)

const cost: number[] = []
const engine = new Engine(...configs, {
  systems: [
    {
      update(_entities: unknown, seconds: number) {
        view.session?.advance?.(seconds)
        const before = performance.now()
        app.render()
        cost.push(performance.now() - before)
      },
    },
  ],
})
await engine.init()
bindPlayerInput({
  canvas,
  battlefield,
  view,
  getKeys: () => view.settings.keys,
  dispatch: (action) => view.session?.send(action),
  ...app,
})
engine.start()

/** A real local match dressed as an online one. */
function playOnline(viewer: string | null = "player", rivals = 3) {
  const config = soloConfig(
    {
      seed: 7,
      biome: "coral",
      rivals,
      difficulty: "normal",
      durationSeconds: 180,
    },
    PRESETS[1]!,
    "Ada",
  )
  const local = createLocalSession(config, viewer)
  const { session } = onlineSession(local, viewer)
  session.advance = (seconds) => local.advance!(seconds)
  online.play(session)
}

Object.assign(window, {
  harness: {
    online,
    view,
    app,
    room,
    playOnline,
    set: (state: Partial<NetState>) => online.set(state),
    /** Milliseconds spent in render() per frame since the last call. */
    cost() {
      const sorted = cost.splice(0).sort((a, b) => a - b)
      return {
        frames: sorted.length,
        median: sorted[sorted.length >> 1],
        p99: sorted[Math.floor(sorted.length * 0.99)],
        max: sorted.at(-1),
      }
    },
    /** Fast-forwards the match on screen by simulated seconds, or to its end. */
    skip(seconds = Infinity) {
      const { session } = view
      if (!session) return
      if (seconds === Infinity) return void playOut(session)
      for (let t = 0; t < seconds; t += 0.5) {
        session.advance!(0.5)
        app.render()
      }
    },
  },
})
