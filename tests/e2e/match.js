// Playwright CLI run-code loads this function with the current page.
// prettier-ignore
async (page) => {
  const errors = []
  const requests = new Set()
  page.on("pageerror", (error) => errors.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("request", (request) => {
    if (request.url().startsWith("http")) requests.add(request.url())
  })

  const url = new URL(page.url())
  await page.clock.install()
  await page.reload()
  await page.getByRole("button", { name: "Enter the ecosystem" }).click()
  const start = page.getByRole("button", { name: /^Start (preview|match)$/i })
  const reset = page.getByRole("button", { name: /^Reset (preview|match)$/i })
  const timer = page.getByRole("timer")
  const liveResult = page.locator(".result")
  const colonies = page.getByRole("list", { name: "Living organisms" })
  const readPopulation = () => colonies.getByRole("listitem").allTextContents()
  const initial = await readPopulation()
  if (
    initial.length !== 3 ||
    initial.some((text) => !/\b25$/.test(text.trim()))
  ) {
    throw new Error(`Expected three starting colonies of 25, got ${initial}`)
  }

  await start.focus()
  await page.keyboard.press("Enter")
  await reset.waitFor()
  await page.clock.runFor(1_200)
  if ((await timer.innerText()) !== "2:59")
    throw new Error("The countdown did not start")

  // Run animation frames so fixed-step simulation receives regular deltas.
  await page.clock.runFor(180_000)
  await liveResult.filter({ hasText: /wins|draw|extinct/i }).waitFor()
  const finalPopulation = await readPopulation()
  const counts = finalPopulation.map((text) => {
    const [, name, count] = text.trim().match(/^(.*?)\s+(\d+)$/) ?? []
    return { name, count: Number(count) }
  })
  const most = Math.max(...counts.map(({ count }) => count))
  const leaders = counts.filter(({ count }) => count === most)
  const expected =
    most === 0
      ? "All species extinct"
      : leaders.length === 1
        ? `${leaders[0].name} wins`
        : "Draw"
  const result = await liveResult.innerText()
  if (result !== expected)
    throw new Error(`Expected "${expected}", got "${result}"`)

  const replay = page.getByRole("button", { name: "Play again" })
  await (await replay.count() ? replay : reset).click()
  await start.waitFor()
  if (
    (await timer.innerText()) !== "3:00" ||
    ((await liveResult.count()) && (await liveResult.innerText()) !== "")
  ) {
    throw new Error("Reset retained the previous timer or result")
  }
  if (JSON.stringify(await readPopulation()) !== JSON.stringify(initial)) {
    throw new Error("Reset did not restore all three starting populations")
  }
  await start.click()
  await reset.waitFor()
  await page.clock.runFor(1_200)
  if ((await timer.innerText()) !== "2:59")
    throw new Error("The second match did not advance")

  await page.clock.runFor(180_000)
  await liveResult.filter({ hasText: /wins|draw|extinct/i }).waitFor()
  if (
    (await liveResult.innerText()) !== result ||
    JSON.stringify(await readPopulation()) !== JSON.stringify(finalPopulation)
  ) {
    throw new Error("The same seed and controls produced a different second match")
  }

  await page.setViewportSize({ width: 390, height: 844 })
  const canvas = page.getByRole("img", { name: /microscopic arena/i })
  const bounds = await canvas.boundingBox()
  if (
    !bounds ||
    bounds.width > 390 ||
    Math.abs(bounds.width / bounds.height - 4 / 3) > 0.01
  ) {
    throw new Error("The Canvas is clipped or distorted on a narrow screen")
  }
  const draws = await canvas.evaluate((element) => {
    const pixels = element
      .getContext("2d")
      .getImageData(0, 0, element.width, element.height).data
    const colors = new Set()
    for (let i = 0; i < pixels.length; i += 4) {
      colors.add((pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2])
      if (colors.size > 8) return true
    }
    return false
  })
  if (!draws) throw new Error("The Canvas did not draw a populated frame")
  const external = [...requests].filter(
    (request) => new URL(request).origin !== url.origin,
  )
  if (errors.length || external.length)
    throw new Error(JSON.stringify({ errors, external }))
  return {
    result,
    counts,
    secondMatch: "same deterministic result",
    canvas: "390px proportional",
    errors,
  }
}
