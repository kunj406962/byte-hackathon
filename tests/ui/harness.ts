// Dev only: every screen with real local matches, replays and progress, a plain canvas instead of
// the renderer, and a network client the page script (window.harness) moves by hand.
import "@/ui/styles.css"

import type { Battlefield, BattlefieldView, NetState } from "@/app/contracts"
import { createLocalSession, type LocalSession } from "@/app/local-session"
import { loadSettings } from "@/app/settings"
import type { Point } from "@/core/types"
import { createProgress } from "@/progress/progress"
import { colonyColor } from "@/rendering/palette"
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
const context = canvas.getContext("2d")!
const view: BattlefieldView = {
  session: null,
  settings: loadSettings(),
  selectedId: null,
  aiming: null,
}

const camera = { zoom: 1, x: 0, y: 0 }
const scale = () => {
  const arena = view.session?.world().arena
  return arena
    ? (Math.min(innerWidth, innerHeight * 0.9) / arena.width) * camera.zoom
    : 1
}
const project = ({ x, y }: Point): [number, number] => {
  const { width, height } = view.session!.world().arena
  return [
    innerWidth / 2 + (x - width / 2 - camera.x) * scale(),
    innerHeight * 0.46 - (y - height / 2 - camera.y) * scale(),
  ]
}

const battlefield: Battlefield = {
  toWorld(clientX, clientY) {
    if (!view.session) return null
    const { width, height, radius } = view.session.world().arena
    const x = (clientX - innerWidth / 2) / scale() + width / 2 + camera.x
    const y = (innerHeight * 0.46 - clientY) / scale() + height / 2 + camera.y
    return Math.hypot(x - radius, y - radius) <= radius ? { x, y } : null
  },
  recenter: () => void Object.assign(camera, { zoom: 1, x: 0, y: 0 }),
  zoom: (factor) =>
    void (camera.zoom = Math.min(6, Math.max(0.6, camera.zoom * factor))),
  pan(dx, dy) {
    camera.x -= dx / scale()
    camera.y += dy / scale()
  },
  lookAt(x, y) {
    const { width, height } = view.session!.world().arena
    Object.assign(camera, { x: x - width / 2, y: y - height / 2 })
    camera.zoom = Math.max(camera.zoom, 2)
  },
  pick(x, y) {
    const near = view.session
      ?.world()
      .organisms.map((o) => ({
        id: o.id,
        d: Math.hypot(o.position.x - x, o.position.y - y),
      }))
      .sort((a, b) => a.d - b.d)[0]
    return near && near.d < 16 ? near.id : null
  },
  drawMinimap(map) {
    if (!view.session) return
    const world = view.session.world()
    const c = map.getContext("2d")!
    const k = map.width / world.arena.width
    c.clearRect(0, 0, map.width, map.height)
    for (const o of world.organisms) {
      c.fillStyle = color(world.species[o.speciesId]!.color)
      c.fillRect(
        o.position.x * k - 2,
        (world.arena.height - o.position.y) * k - 2,
        5,
        5,
      )
    }
  },
}

const color = (index: number) => colonyColor(index, view.settings.palette).line

function drawDish() {
  const ratio = devicePixelRatio
  if (canvas.width !== innerWidth * ratio) canvas.width = innerWidth * ratio
  if (canvas.height !== innerHeight * ratio) canvas.height = innerHeight * ratio
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, innerWidth, innerHeight)
  if (!view.session) return
  const world = view.session.world()
  const k = scale()
  const disc = (at: Point, radius: number, fill: string, line?: string) => {
    context.beginPath()
    context.arc(...project(at), Math.max(0.5, radius * k), 0, Math.PI * 2)
    context.fillStyle = fill
    context.fill()
    if (!line) return
    context.strokeStyle = line
    context.stroke()
  }
  const { radius } = world.arena
  disc({ x: radius, y: radius }, radius, "#0a1a1f", "#335")
  for (const f of world.nutrients) disc(f.position, 2, "#8fb8a8")
  for (const o of world.organisms) {
    const c = color(world.species[o.speciesId]!.color)
    disc(o.position, 6, `${c}55`, c)
    if (o.id === view.selectedId) disc(o.position, 12, "transparent", "#fff")
  }
}

const online = fakeNet(
  new URLSearchParams(location.search).has("online") ? ONLINE : OFFLINE,
)
const app = createApp(
  document.querySelector("#hud")!,
  fakeServices({
    net: new URLSearchParams(location.search).has("nonet") ? null : online.net,
    progress: createProgress(),
    view,
    battlefield,
    portrait(target, { genome, color: index, time = 0 }) {
      const c = target.getContext("2d")!
      const size = target.width
      const r = size * (0.22 + genome.resilience / 500)
      c.clearRect(0, 0, size, size)
      c.fillStyle = `${color(index)}44`
      c.strokeStyle = color(index)
      c.lineWidth = size / 60
      c.beginPath()
      c.arc(size / 2, size / 2, r + Math.sin(time * 2) * 2, 0, Math.PI * 2)
      c.fill()
      c.stroke()
    },
  }),
)

const aim = (event: MouseEvent) => {
  const at = battlefield.toWorld(event.clientX, event.clientY)
  const id = view.session?.viewerId
  if (!at) return
  if (view.aiming && id) {
    view.session!.send({
      type: "ACTIVATE_ABILITY",
      speciesId: id,
      abilityId: view.aiming,
      position: at,
    })
    return app.onAimEnd()
  }
  const picked = event.button === 0 ? battlefield.pick(at.x, at.y) : null
  if (picked) return app.onSelect(picked)
  if (id)
    view.session!.send({
      type: "PLACE_PHEROMONE",
      speciesId: id,
      position: at,
      mode: event.button === 2 ? "repel" : "attract",
    })
}
canvas.addEventListener("click", aim)
canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault()
  aim(event)
})
addEventListener("keydown", ({ key, target }) => {
  if (target instanceof HTMLInputElement) return
  const { keys } = view.settings
  for (const slot of [0, 1, 2, 3, 4])
    if (key === keys[`ability${slot + 1}` as "ability1"]) app.onAbility(slot)
  if (key === keys.pause) app.onPause()
  if (key === keys.stanceNext) app.onStanceNext()
  if (/^[1-3]$/.test(key)) app.onOfferChoice(Number(key) - 1)
})

let last = performance.now()
const cost: number[] = []
function frame(now: number) {
  view.session?.advance?.(Math.min(0.1, (now - last) / 1000))
  last = now
  const before = performance.now()
  app.render()
  cost.push(performance.now() - before)
  drawDish()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)

/** A real local match dressed as an online one. */
function playOnline(viewer: string | null = "player") {
  const config = soloConfig(
    {
      seed: 7,
      biome: "coral",
      rivals: 3,
      difficulty: "normal",
      durationSeconds: 180,
    },
    PRESETS[1]!,
    "Ada",
  )
  const local: LocalSession = createLocalSession(config, viewer)
  const { session } = onlineSession(local, viewer)
  session.advance = (seconds) => local.advance!(seconds)
  online.play(session)
  return local
}

Object.assign(window, {
  harness: {
    online,
    view,
    app,
    ONLINE,
    room,
    playOnline,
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
    set: (state: Partial<NetState>) => online.set(state),
  },
})
