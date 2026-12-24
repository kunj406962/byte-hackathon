// @vitest-environment node
import {
  type AddressInfo,
  connect,
  createServer,
  type Server,
  type Socket,
} from "node:net"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { NetClient } from "../../src/app/contracts"
import {
  join,
  online,
  see,
  serve,
  shutDown,
  startMatch,
  until,
  url,
} from "./live"

/** A bad connection: delays, jitters, stalls or cuts everything between client and server. */
class BadLink {
  private readonly pairs = new Set<Socket>()
  private stalledUntil = 0
  private server!: Server
  url = ""
  constructor(
    private readonly delayMs: number,
    private readonly jitterMs: number,
  ) {}

  async open(target: string) {
    this.server = createServer((near) => {
      const far = connect(Number(new URL(target).port), "127.0.0.1")
      this.pairs.add(near).add(far)
      this.pipe(near, far)
      this.pipe(far, near)
    })
    await new Promise<void>((done) => this.server.listen(0, "127.0.0.1", done))
    this.url = `ws://127.0.0.1:${(this.server.address() as AddressInfo).port}/ws`
  }

  private pipe(from: Socket, to: Socket) {
    let last = 0
    from.on("data", (data) => {
      // In order, like TCP: a late packet holds back the ones behind it.
      last = Math.max(
        last,
        this.stalledUntil,
        performance.now() + this.delayMs + Math.random() * this.jitterMs,
      )
      setTimeout(
        () => !to.destroyed && to.write(data),
        last - performance.now(),
      )
    })
    from.on("close", () => to.destroy())
    from.on("error", () => to.destroy())
  }

  stall(ms: number) {
    this.stalledUntil = performance.now() + ms
  }
  cut() {
    for (const socket of this.pairs) socket.destroy()
    this.pairs.clear()
  }
  close() {
    this.cut()
    this.server.close()
  }
}

/** Plays at 60 fps and reports how the shown match clock moved. */
async function watch(client: NetClient, ms: number) {
  const steps: number[] = []
  const began = performance.now()
  let time = see(client).time
  const first = time
  while (performance.now() - began < ms) {
    await new Promise((done) => setTimeout(done, 16))
    const next = see(client).time
    steps.push(next - time)
    time = next
  }
  return {
    backwards: steps.filter((step) => step < 0).length,
    frozenShare: steps.filter((step) => step === 0).length / steps.length,
    biggestJump: Math.max(...steps),
    speed: (time - first) / ((performance.now() - began) / 1000),
  }
}

let link: BadLink
beforeEach(() => {
  process.env.LOG_LEVEL = "silent"
})
afterEach(async () => {
  link.close()
  await shutDown()
})

const mark = (client: NetClient, x: number) =>
  client.session!.send({
    type: "PLACE_PHEROMONE",
    speciesId: client.session!.viewerId!,
    position: { x, y: 400 },
    mode: "attract",
  })

describe("bad connections", () => {
  it.each([40, 120])(
    "plays smoothly with 150 ms round trips and %i ms jitter",
    async (jitter) => {
      await serve()
      link = new BadLink(75, jitter)
      await link.open(url)
      const ann = join("Ann", { at: link.url })
      const ben = join("Ben")
      await Promise.all([online(ann), online(ben)])
      await startMatch(ann, ben)
      await watch(ann, 1000)

      const seen = await watch(ann, 3000)
      expect(seen.backwards).toBe(0)
      expect(seen.frozenShare).toBeLessThan(0.02)
      expect(seen.biggestJump).toBeLessThan(0.1)
      expect(seen.speed).toBeGreaterThan(0.95)
      expect(seen.speed).toBeLessThan(1.05)

      // The player sees their own marker at once, without waiting for the round trip.
      mark(ann, 380)
      expect(see(ann).pheromones).toHaveLength(1)
      await until(() => see(ben).pheromones.length === 1)
      await until(() => !see(ann).pheromones[0]!.id.startsWith("ghost"))
      expect(see(ann).pheromones).toHaveLength(1)
    },
  )

  it("catches up after a stall and resumes after a cut", async () => {
    await serve()
    link = new BadLink(40, 20)
    await link.open(url)
    const ann = join("Ann", { at: link.url })
    const ben = join("Ben")
    await Promise.all([online(ann), online(ben)])
    await startMatch(ann, ben)

    link.stall(2000)
    await watch(ann, 2600)
    const after = await watch(ann, 1000)
    expect(after.backwards).toBe(0)
    expect(Math.abs(see(ann).tick - see(ben).tick)).toBeLessThan(20)

    const colony = ann.session!.viewerId
    link.cut()
    await until(() => ann.state.status === "reconnecting")
    // The dish stays on screen meanwhile.
    expect(ann.session).not.toBeNull()
    const cutAt = performance.now()
    await until(
      () => ann.state.status === "online" && ann.session?.viewerId === colony,
    )
    const tick = see(ann).tick
    await until(() => see(ann).tick > tick + 5)
    expect(performance.now() - cutAt).toBeLessThan(3000)
    mark(ann, 420)
    await until(() => see(ben).pheromones.length === 1)
  })
})
