import { beforeEach, describe, expect, it, vi } from "vitest"

import { SPECIES_PRESETS } from "@/core/genetics"
import type { WorldState } from "@/core/types"
import {
  createBattlefield,
  createBattlefieldRenderer,
} from "@/rendering/battlefield"
import { createCamera } from "@/rendering/camera"
import {
  burst,
  createFx,
  mark,
  MARK_CAPACITY,
  PARTICLE_CAPACITY,
  stepFx,
} from "@/rendering/fx"
import { APPEARANCES } from "@/rendering/morphology"
import { drawPortrait } from "@/rendering/portrait"

import { fakeContext, matchWorld, viewOf } from "./canvas"

let world: WorldState
let view: ReturnType<typeof viewOf>["view"]
let clock: ReturnType<typeof viewOf>["clock"]
let render: ReturnType<typeof createBattlefieldRenderer>
let camera: ReturnType<typeof createCamera>
let now: number

beforeEach(() => {
  world = matchWorld()
  ;({ view, clock } = viewOf(world))
  render = createBattlefieldRenderer()
  camera = createCamera()
  camera.resize(800, 600)
  now = 0
})

function draw(dpr = 1) {
  const { calls, ctx } = fakeContext()
  now += 1 / 60
  render(ctx, view, camera, { dpr, now })
  return calls
}

const feed = (organism = world.organisms[0]!) => ({
  type: "feed" as const,
  organismId: organism.id,
  speciesId: organism.speciesId,
  nutrientId: "n",
})

describe("battlefield", () => {
  it.each([1, 2])(
    "draws every cell where the camera puts it at DPR %i",
    (dpr) => {
      draw(dpr)
      camera.zoomBy(1.3, 500, 200)
      camera.step(0, true)
      const arcs = draw(dpr).filter((c) => c.name === "arc")
      for (const { position } of world.organisms) {
        const { x, y } = camera.toScreen(position.x, position.y)
        if (x < 0 || x > 800 || y < 0 || y > 600) continue
        const hit = arcs.some(
          ({ at }) =>
            Math.abs(at.x - x * dpr) < 0.01 && Math.abs(at.y - y * dpr) < 0.01,
        )
        expect(hit, `${position.x},${position.y}`).toBe(true)
      }
    },
  )

  it("never changes the world it draws", () => {
    world.events = [feed()]
    const before = structuredClone(world)
    draw()
    draw()
    expect(world).toEqual(before)
  })

  it("shows each event once, however many frames see it", () => {
    draw()
    world.tick++
    world.events = [feed()]
    draw()
    const once = render.fx.particles.count
    expect(once).toBeGreaterThan(0)
    draw()
    // A world that mutates in place may keep old events beside new ones.
    world.events = [...world.events, feed(world.organisms[1])]
    draw()
    expect(render.fx.particles.count).toBe(once * 2)
  })

  it("marks births and combat deaths, and holds them while paused", () => {
    const [victim, parent, child] = world.organisms
    draw()
    world.tick++
    world.events = [
      {
        type: "death",
        organismId: victim!.id,
        speciesId: victim!.speciesId,
        cause: "combat",
        killerId: parent!.id,
        killerSpeciesId: parent!.speciesId,
      },
      {
        type: "birth",
        organismId: child!.id,
        speciesId: child!.speciesId,
        parentId: parent!.id,
      },
    ]
    world.organisms = world.organisms.slice(1)
    draw()
    const { particles, marks } = render.fx
    expect(particles.count).toBeGreaterThan(10)
    expect(marks.map((m) => m.kind)).toEqual(["tether", "birth"])
    clock.paused = true
    const [life, age] = [particles.life[0], marks[1]!.age]
    draw()
    expect([particles.life[0], marks[1]!.age]).toEqual([life, age])
  })

  it("forgets the last match when the seed changes or time runs backwards", () => {
    const show = () => {
      world.tick += 5
      world.events = [feed()]
      draw()
      expect(render.fx.particles.count).toBeGreaterThan(0)
      world.events = []
    }
    show()
    world.tick -= 3
    draw()
    expect(render.fx.particles.count).toBe(0)
    show()
    world.seed++
    draw()
    expect(render.fx.particles.count).toBe(0)
  })

  it("keeps meaning but drops loose particles when motion is reduced", () => {
    view.settings.motion = "reduced"
    draw()
    world.tick++
    const [parent, child] = world.organisms
    world.events = [
      feed(),
      {
        type: "birth",
        organismId: child!.id,
        speciesId: child!.speciesId,
        parentId: parent!.id,
      },
    ]
    draw()
    expect(render.fx.particles.count).toBe(0)
    expect(render.fx.marks).toHaveLength(1)
  })

  it("draws a quiet dish without a session, and opens a new match on all of it", () => {
    camera.zoomBy(4)
    camera.step(0, true)
    view.session = null
    expect(draw().length).toBeGreaterThan(0)
    camera.step(0, true)
    expect(camera.zoom).toBe(1)
  })
})

describe("battlefield handle", () => {
  it("maps client pixels to the dish and picks the nearest organism", () => {
    const canvas = document.createElement("canvas")
    Object.defineProperties(canvas, {
      clientWidth: { value: 800 },
      clientHeight: { value: 600 },
    })
    vi.spyOn(canvas, "getContext").mockReturnValue(null)
    canvas.getBoundingClientRect = () => new DOMRect(100, 50, 800, 600)
    const { configs, battlefield } = createBattlefield(canvas, view)
    const type = configs[1]!.types!.Battlefield as {
      render: (entity: unknown, ctx: CanvasRenderingContext2D) => void
    }
    type.render({}, fakeContext().ctx)

    const { radius } = world.arena
    const centre = battlefield.toWorld(500, 350)!
    expect(centre.x).toBeCloseTo(radius)
    expect(centre.y).toBeCloseTo(radius)
    expect(battlefield.toWorld(101, 51)).toBeNull()

    const { id, position } = world.organisms[0]!
    expect(battlefield.pick(position.x + 0.1, position.y)).toBe(id)
    world.organisms = []
    expect(battlefield.pick(position.x, position.y)).toBeNull()
  })
})

describe("portrait", () => {
  it.each([...APPEARANCES, "unheard-of"])("draws %s", (appearance) => {
    const { calls, ctx } = fakeContext()
    const canvas = document.createElement("canvas")
    vi.spyOn(canvas, "getContext").mockReturnValue(ctx as never)
    for (const genome of Object.values(SPECIES_PRESETS))
      drawPortrait(canvas, {
        genome,
        color: 1,
        palette: "standard",
        appearance,
      })
    expect(calls.length).toBeGreaterThan(0)
  })
})

describe("effect pools", () => {
  it("stay within capacity and empty as effects expire", () => {
    const fx = createFx()
    for (let i = 0; i < 400; i++) {
      burst(fx, i, i, 20, "#fff", 10, 0.5, 2)
      mark(fx, "birth", { x: i, y: i }, "#fff", 0.5, 8)
    }
    expect(fx.particles.count).toBe(PARTICLE_CAPACITY)
    expect(fx.marks).toHaveLength(MARK_CAPACITY)
    // The newest marks win.
    expect(fx.marks.at(-1)!.at.x).toBe(399)
    stepFx(fx, 1)
    expect(fx.particles.count).toBe(0)
    expect(fx.marks).toHaveLength(0)
  })
})
