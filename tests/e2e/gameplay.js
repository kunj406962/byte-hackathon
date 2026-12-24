// Run with Playwright CLI against pnpm dev. Reads the real app engine through
// a temporary observer installed on its prototype, then restores the prototype.
// prettier-ignore
async (page) => {
  const errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.clock.install()
  await page.reload()
  await page.getByRole("button", { name: "Enter the ecosystem" }).click()
  const start = page.getByRole("button", { name: /^start (preview|match)$/i })
  await start.waitFor()

  await page.evaluate(async () => {
    const { createSimulation, readWorld } = await import("/src/core/engine.ts")
    const prototype = createSimulation().constructor.prototype
    const update = prototype.update
    prototype.update = function (seconds) {
      update.call(this, seconds)
      window.readAcceptanceWorld = () => readWorld(this.getState())
      prototype.update = update
    }
  })
  const read = () => page.evaluate(() => structuredClone(window.readAcceptanceWorld()))
  const check = (condition, message) => { if (!condition) throw new Error(message) }

  await start.focus()
  await page.keyboard.press("Enter")
  await page.clock.runFor(64)
  let world = await read()
  check(world.match.phase === "running", "Start did not reach the authoritative match")
  check(world.gameplay, "P0: match initialization omitted world.gameplay")

  const spec = await page.evaluate(async () => {
    const { BLOODLUST, FEEDS_PER_DNA } = await import("/src/gameplay/tuning.ts")
    return { ...BLOODLUST, feedsPerDna: FEEDS_PER_DNA }
  })
  const earned = state => Math.floor(state.counters.player.feeds / spec.feedsPerDna)
  check(world.species.player.dna < spec.dnaCost, "Fixture must begin with unaffordable Bloodlust")
  const initialDna = world.species.player.dna
  const initialRewards = earned(world)
  await page.keyboard.press("q")
  await page.clock.runFor(64)
  world = await read()
  check(world.effects.every(effect => effect.kind !== "bloodlust" || effect.speciesId !== "player"),
    "Unaffordable Q applied a biological effect")
  check(world.species.player.dna === initialDna + earned(world) - initialRewards,
    "Unaffordable Q spent DNA or feed rewards were duplicated")

  for (let second = 0; second < 30 && world.species.player.dna < spec.dnaCost; second++) {
    await page.clock.runFor(1000)
    world = await read()
  }
  check(world.species.player.dna >= spec.dnaCost, "P0: feeding never earned enough DNA")
  check(world.species.player.dna === earned(world),
    "Feed DNA differs from the authoritative feed count")

  const before = world
  await page.keyboard.press("q")
  await page.clock.runFor(64)
  world = await read()
  const gained = earned(world) - earned(before)
  check(world.species.player.dna === before.species.player.dna + gained - spec.dnaCost,
    "Q must charge exactly one ability cost")
  const effects = world.effects.filter(effect => effect.kind === "bloodlust" && effect.speciesId === "player")
  check(effects.length === 1, "Q must create exactly one effect in the simulation's effects list")
  check(effects[0].strength > 0, "Bloodlust has no biological strength")

  const activated = world
  await page.keyboard.press("q")
  await page.clock.runFor(64)
  world = await read()
  check(world.species.player.dna === activated.species.player.dna +
    earned(world) - earned(activated),
    "Cooldown allowed a second debit")
  check(world.effects.filter(effect => effect.kind === "bloodlust" && effect.speciesId === "player").length === 1,
    "Cooldown allowed duplicate Bloodlust effects")

  await page.clock.runFor((spec.durationSeconds + 1) * 1000)
  world = await read()
  check(world.effects.every(effect => effect.kind !== "bloodlust" || effect.speciesId !== "player"),
    "Bloodlust persisted beyond its duration")

  // Spend DNA on evolution and mitosis before saving for a toxin cast.
  const { DIRECTED_EVOLUTION, MITOSIS, TOXIC_BLOOM } = await page.evaluate(async () => {
    const { DIRECTED_EVOLUTION, MITOSIS, TOXIC_BLOOM } = await import("/src/gameplay/tuning.ts")
    return { DIRECTED_EVOLUTION, MITOSIS, TOXIC_BLOOM }
  })
  const costs = DIRECTED_EVOLUTION.dnaCost + MITOSIS.dnaCost
  for (let i = 0; i < 120 && world.match.phase === "running" && world.species.player.dna < costs; i++) {
    await page.clock.runFor(1000)
    world = await read()
  }
  check(world.species.player.dna >= costs, "Natural feeding did not fund the ability journey")
  await page.keyboard.press("r")
  await page.clock.runFor(64)
  const choice = (await read()).gameplay.offers.player?.choices[0]
  check(choice, "R did not open evolution choices")
  await page.keyboard.press("1")
  await page.clock.runFor(64)
  let selected = await read()
  check(!selected.gameplay.offers.player && Object.entries(choice.delta).every(
    ([gene, delta]) => selected.gameplay.offspringModifier.player[gene] === delta),
    "First choice did not reach directed evolution")
  const canDivide = () => page.evaluate(async () => {
    const { phenotype } = await import("/src/core/genetics.ts")
    const { POPULATION_LIMIT, TUNING } = await import("/src/core/constants.ts")
    const state = window.readAcceptanceWorld()
    const colony = state.organisms.filter(o => o.speciesId === "player")
    return state.match.phase === "running" && state.organisms.length < POPULATION_LIMIT &&
      colony.length < TUNING.speciesLimit && colony.some(o =>
        o.energy >= phenotype(o.genome).maxEnergy * TUNING.mitosisMinShare)
  })
  for (let i = 0; i < 30 && !(await canDivide()); i++) await page.clock.runFor(1000)
  check(await canDivide(), "The colony never had eligible organisms for Mitosis")
  selected = await read()
  await page.keyboard.press("e")
  await page.clock.runFor(64)
  world = await read()
  const prior = new Set(selected.organisms.map(o => o.id))
  const children = world.organisms.filter(o => o.speciesId === "player" && !prior.has(o.id))
  check(children.length > 0 && world.counters.player.births > selected.counters.player.births,
    "Mitosis did not produce living offspring")
  const raisedGene = Object.keys(choice.delta).find(gene => choice.delta[gene] > 0)
  check(children.every(o => Object.values(o.genome).reduce((a,b) => a+b, 0) === 100) &&
    children.some(o => o.genome[raisedGene] > world.species.player.genome[raisedGene]),
    "Directed offspring did not express the selected shift with a 100-point genome")

  for (let i = 0; i < 50 && world.match.phase === "running" && world.species.player.dna < TOXIC_BLOOM.dnaCost; i++) {
    await page.clock.runFor(1000)
    world = await read()
  }
  check(world.species.player.dna >= TOXIC_BLOOM.dnaCost, "Natural feeding did not fund Toxic Bloom")
  const beforeBloom = world
  const rival = world.organisms.find(o => o.speciesId !== "player")
  check(rival, "No rival survived long enough for Toxic Bloom")
  const bounds = await page.locator("canvas").boundingBox()
  await page.mouse.move(bounds.x + rival.position.x / 800 * bounds.width,
    bounds.y + (1 - rival.position.y / 600) * bounds.height)
  await page.keyboard.press("t")
  await page.clock.runFor(250)
  world = await read()
  check(world.organisms.some(o => o.speciesId !== "player" && o.lastHarm === "toxin" &&
    o.health < (beforeBloom.organisms.find(before => before.id === o.id)?.health ?? 0)),
    "Toxic bloom did not damage a living rival")
  for (const id of ["rival-a", "rival-b"]) {
    check(Object.keys(world.gameplay.cooldowns[id]).length > 0, "Inactive rival: " + id)
  }

  await page.getByRole("button", { name: /^reset (preview|match)$/i }).click()
  await page.clock.runFor(64)
  world = await read()
  check(world.match.phase === "setup" && world.match.elapsedSeconds === 0, "Reset retained match time")
  check(Object.values(world.species).every(species => species.dna === 0), "Reset retained DNA")
  check(world.effects.length === 0 && world.pheromones.length === 0, "Reset retained active tactics")
  check(Object.values(world.gameplay.cooldowns).every(cooldowns => Object.keys(cooldowns).length === 0),
    "Reset retained cooldowns")
  check(Object.values(world.gameplay.offers).every(offer => offer === null), "Reset retained mutation offers")
  check(errors.length === 0, JSON.stringify(errors))
  return { feedRewards: "exact", abilityCharge: "exact", cooldown: "enforced", expiration: "cleared", reset: "fresh" }
}
