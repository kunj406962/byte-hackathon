import { callsTo, createContext } from "@inglorious/renderer-2d/test/canvas.js"
import { beforeEach, describe, expect, it } from "vitest"

import { ARENA } from "@/core/constants"
import type { WorldState } from "@/core/types"
import { createWorld } from "@/core/world"
import { createBattlefieldRenderer } from "@/rendering/battlefield"
import { burst, createFx, PARTICLE_CAPACITY, stepFx } from "@/rendering/fx"

let world: WorldState
let render: ReturnType<typeof createBattlefieldRenderer>

beforeEach(() => {
  world = createWorld(3)
  render = createBattlefieldRenderer()
})

/** Renders with the engine's transform for an entity at the origin: (x, H - y). */
function draw() {
  const { calls, ctx, at } = createContext()
  ctx.translate(0, ARENA.height)
  render(world, ctx as unknown as CanvasRenderingContext2D)
  const arcs = callsTo(calls, "arc").map(([, x, y]) =>
    at([x as number, y as number]),
  )
  return { calls, arcs }
}

const tick = (n: number, time = n / 30) => {
  world.tick = n
  world.time = time
}

describe("battlefield", () => {
  it("draws every organism and nutrient centred where the arena puts it", () => {
    const { arcs } = draw()
    for (const { position } of [...world.organisms, ...world.nutrients]) {
      const hit = arcs.some(
        ([x, y]) =>
          Math.abs(x - position.x) < 1e-6 &&
          Math.abs(y - (ARENA.height - position.y)) < 1e-6,
      )
      expect(hit, `${position.x},${position.y}`).toBe(true)
    }
  })

  it("spawns each update's event visuals once, however many frames show it", () => {
    const eater = world.organisms[0]!
    draw()
    tick(1)
    world.events = [
      {
        type: "feed",
        organismId: eater.id,
        speciesId: eater.speciesId,
        nutrientId: world.nutrients[0]!.id,
      },
    ]
    draw()
    const afterFirst = render.fx.particles.count
    expect(afterFirst).toBeGreaterThan(0)
    draw()
    draw()
    expect(render.fx.particles.count).toBe(afterFirst)
  })

  it("marks deaths and births, and freezes effects while time stands still", () => {
    const [victim, parent] = world.organisms
    draw()
    tick(1)
    world.events = [
      {
        type: "death",
        organismId: victim!.id,
        speciesId: victim!.speciesId,
        cause: "combat",
        killerId: null,
        killerSpeciesId: null,
      },
      {
        type: "birth",
        organismId: parent!.id,
        speciesId: parent!.speciesId,
        parentId: parent!.id,
      },
    ]
    world.organisms = world.organisms.slice(1)
    draw()
    const { particles, rings } = render.fx
    const count = particles.count
    expect(count).toBeGreaterThan(10)
    expect(rings.some((r) => r.kind === "birth")).toBe(true)
    const life = particles.life[0]
    draw() // same tick and time: paused
    expect(particles.life[0]).toBe(life)
  })

  it("forgets the previous match when a new one starts", () => {
    tick(50)
    world.events = [
      {
        type: "feed",
        organismId: world.organisms[0]!.id,
        speciesId: "player",
        nutrientId: "n",
      },
    ]
    draw()
    expect(render.fx.particles.count).toBeGreaterThan(0)
    world = createWorld(3)
    draw()
    expect(render.fx.particles.count).toBe(0)
  })
})

describe("particle pool", () => {
  it("never exceeds capacity and empties as particles expire", () => {
    const fx = createFx()
    for (let i = 0; i < 200; i++) burst(fx, i, i, 20, "#fff", 10, 0.5, 2)
    expect(fx.particles.count).toBe(PARTICLE_CAPACITY)
    stepFx(fx, 0.25)
    expect(fx.particles.count).toBeLessThanOrEqual(PARTICLE_CAPACITY)
    stepFx(fx, 1)
    expect(fx.particles.count).toBe(0)
  })
})
