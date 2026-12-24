import type { BattlefieldView } from "@/app/contracts"
import { beginMatch } from "@/core/match"
import type { WorldState } from "@/core/types"
import { createMatchWorld } from "@/core/world"

type Call = { name: string; args: number[]; at: { x: number; y: number } }

/** A 2D context that accepts everything and notes where, in device pixels, each call lands. */
export function fakeContext() {
  const calls: Call[] = []
  let [a, d, e, f] = [1, 1, 0, 0]
  const paint = { addColorStop() {} }
  const known: Record<string, unknown> = {
    globalAlpha: 1,
    canvas: { width: 800, height: 600 },
    setTransform(...m: number[]) {
      ;[a, d, e, f] = [m[0]!, m[3]!, m[4]!, m[5]!]
    },
    createRadialGradient: () => paint,
    createLinearGradient: () => paint,
    createConicGradient: () => paint,
    createPattern: () => paint,
    measureText: () => ({ width: 10 }),
  }
  const ctx = new Proxy(known, {
    get: (target, name: string) =>
      name in target
        ? target[name]
        : (...args: number[]) => {
            const at = { x: a * args[0]! + e, y: d * args[1]! + f }
            calls.push({ name, args, at })
          },
    set: (target, name: string, value) => {
      target[name] = value
      return true
    },
  }) as unknown as CanvasRenderingContext2D
  return { calls, ctx }
}

export function matchWorld(colonies = 3): WorldState {
  const world = createMatchWorld({
    seed: 3,
    biome: "coral",
    durationSeconds: 180,
    colonies: Array.from({ length: colonies }, (_, i) => ({
      id: `c${i}`,
      name: `Colony ${i}`,
      controller: "human",
      genome: {
        aggression: 25,
        mobility: 25,
        metabolism: 25,
        reproduction: 25,
        resilience: 25,
        perception: 25,
        cooperation: 25,
        adaptability: 25,
      },
      team: i,
      color: i,
    })),
  } as Parameters<typeof createMatchWorld>[0])
  beginMatch(world)
  return world
}

export function viewOf(
  world: WorldState | null,
  viewerId: string | null = "c0",
) {
  const clock = { paused: false, speed: 1, setPaused() {}, setSpeed() {} }
  const view: BattlefieldView = {
    session: world && {
      mode: "local",
      viewerId,
      world: () => world,
      send() {},
      clock,
      dispose() {},
    },
    settings: {
      masterVolume: 1,
      effectsVolume: 1,
      interfaceVolume: 1,
      muted: false,
      palette: "standard",
      motion: "full",
      quality: "high",
      keys: {
        ability1: "1",
        ability2: "2",
        ability3: "3",
        ability4: "4",
        ability5: "5",
        stanceNext: "tab",
        hold: "g",
        pause: " ",
        zoomIn: "+",
        zoomOut: "-",
        recenter: "c",
      },
    },
    selectedId: null,
    aiming: null,
  }
  return { view, clock }
}
