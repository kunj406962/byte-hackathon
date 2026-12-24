import { beforeEach, describe, expect, it } from "vitest"

import { type Camera, createCamera, MAX_ZOOM } from "@/rendering/camera"

let camera: Camera

beforeEach(() => {
  camera = createCamera()
  camera.resize(1000, 600)
  camera.setDish(500)
})

const settle = () => camera.step(0, true)

describe("camera", () => {
  it.each([
    [1440, 900],
    [390, 844],
    [3000, 500],
  ])("shows the whole dish, centred, in a %i by %i window", (width, height) => {
    camera.resize(width, height)
    for (const [x, y] of [
      [0, 500],
      [1000, 500],
      [500, 0],
      [500, 1000],
    ] as const) {
      const at = camera.toScreen(x, y)
      expect(at.x).toBeGreaterThanOrEqual(0)
      expect(at.x).toBeLessThanOrEqual(width)
      expect(at.y).toBeGreaterThanOrEqual(0)
      expect(at.y).toBeLessThanOrEqual(height)
    }
    expect(camera.toScreen(500, 500)).toEqual({ x: width / 2, y: height / 2 })
  })

  it("fits the dish between HUD bars and stays exact there", () => {
    camera.resize(1280, 800, { top: 40, bottom: 160 })
    const top = camera.toScreen(500, 1000).y
    const bottom = camera.toScreen(500, 0).y
    expect(top).toBeGreaterThanOrEqual(40)
    expect(bottom).toBeLessThanOrEqual(640)
    expect(camera.toScreen(500, 500)).toEqual({ x: 640, y: 340 })

    const before = camera.toWorld(700, 200)
    camera.zoomBy(3, 700, 200)
    settle()
    const after = camera.toWorld(700, 200)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it("never shrinks the dish away under a tall HUD on a short screen", () => {
    camera.resize(800, 400, { top: 200, bottom: 190 })
    expect(camera.scale * 1000).toBeGreaterThan(150)
  })

  it("turns the y axis over and converts back without loss", () => {
    camera.zoomBy(3, 700, 200)
    camera.step(0.05)
    const up = camera.toScreen(500, 600)
    expect(up.y).toBeLessThan(camera.toScreen(500, 500).y)
    const back = camera.toWorld(up.x, up.y)
    expect(back.x).toBeCloseTo(500)
    expect(back.y).toBeCloseTo(600)
  })

  it("keeps the point under the pointer still all through a zoom", () => {
    const before = camera.toWorld(620, 260)
    camera.zoomBy(2.5, 620, 260)
    for (let i = 0; i < 20; i++) {
      camera.step(1 / 60)
      const at = camera.toWorld(620, 260)
      expect(at.x).toBeCloseTo(before.x)
      expect(at.y).toBeCloseTo(before.y)
    }
    expect(camera.zoom).toBeGreaterThan(2)
  })

  it("eases toward its goal, or jumps when motion is reduced", () => {
    camera.zoomBy(4)
    camera.step(1 / 60)
    expect(camera.zoom).toBeGreaterThan(1)
    expect(camera.zoom).toBeLessThan(2)
    settle()
    expect(camera.zoom).toBeCloseTo(4)
  })

  it("limits zoom and never pans off the dish", () => {
    camera.zoomBy(100)
    settle()
    expect(camera.zoom).toBeCloseTo(MAX_ZOOM)
    camera.pan(-1e6, 1e6)
    expect(Math.hypot(camera.x - 500, camera.y - 500)).toBeLessThan(500)
    camera.zoomBy(0.0001)
    settle()
    expect(camera.zoom).toBeCloseTo(1)
    expect(camera.x).toBeCloseTo(500)
    expect(camera.y).toBeCloseTo(500)
  })

  it("drags the dish with the pointer, looks at a point, and comes back", () => {
    camera.zoomBy(3)
    settle()
    const under = camera.toWorld(400, 300)
    camera.pan(50, -30)
    const moved = camera.toWorld(450, 270)
    expect(moved.x).toBeCloseTo(under.x)
    expect(moved.y).toBeCloseTo(under.y)

    camera.lookAt(700, 400)
    settle()
    expect(camera.x).toBeCloseTo(700)
    expect(camera.y).toBeCloseTo(400)
    camera.recenter()
    settle()
    expect([camera.x, camera.y, camera.zoom]).toEqual([500, 500, 1])
  })
})
