// Playwright CLI run-code loads this function against the production preview.
// prettier-ignore
async (page) => {
  await page.clock.install()
  const goal = { x: 430 / 800, y: 1 - 165 / 600 }
  async function sample(button) {
    await page.reload()
    await page.getByRole("button", { name: "Enter the ecosystem" }).click()
    const start = page.getByRole("button", { name: /^start (preview|match)$/i })
    await start.waitFor({ timeout: 5000 })
    await start.focus()
    await page.keyboard.press("Enter")
    await page.clock.runFor(160)
    const arena = page.getByRole("img", { name: /microscopic arena/i })
    const bounds = await arena.boundingBox()
    if (!bounds) throw new Error("Arena is missing")
    if (button) {
      await page.mouse.click(bounds.x + bounds.width * goal.x, bounds.y + bounds.height * goal.y, { button })
    }
    await page.clock.runFor(1000)
    // Measure the distance of player-colored pixels from the same arena target in each replay.
    return await arena.evaluate((canvas, goal) => {
      const color = getComputedStyle(document.querySelector('[data-species="player"]')).color
      const [r, g, b] = color.match(/\d+/g).map(Number)
      const { width, height } = canvas
      const pixels = canvas.getContext("2d").getImageData(0, 0, width, height).data
      let distance = 0
      let count = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] !== r || pixels[i + 1] !== g || pixels[i + 2] !== b) continue
        const pixel = i / 4
        const dx = pixel % width - goal.x * width
        const dy = Math.floor(pixel / width) - goal.y * height
        distance += Math.hypot(dx, dy)
        count++
      }
      if (!count) throw new Error("No player-colored organisms were drawn")
      return (distance / count) * (800 / width)
    }, goal)
  }
  const neutral = await sample()
  const attract = await sample("left")
  const repel = await sample("right")
  if (!(attract < neutral - 1 && repel > neutral + 1)) {
    throw new Error(JSON.stringify({ neutral, attract, repel }))
  }
  return { neutral, attract, repel }
}
