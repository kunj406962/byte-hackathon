import { vi } from "vitest"

import type { AppServices } from "@/app/contracts"
import { createApp } from "@/ui/app"

import { fakeServices } from "./fakes"

// jsdom has the element but not its methods.
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true
  },
  close(this: HTMLDialogElement) {
    this.open = false
  },
})
window.scrollTo = () => {}
window.matchMedia ??= () => ({ matches: false }) as MediaQueryList
// Reports once, which is what a browser does for an element that keeps its size.
window.ResizeObserver ??= class {
  constructor(private report: () => void) {}
  observe() {
    this.report()
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver

let clock = 0

/** The whole app on a page, drawn by hand. Each draw is a quarter of a second later. */
export function mount(patch: Partial<AppServices> = {}, hash = "#/") {
  vi.spyOn(performance, "now").mockImplementation(() => clock)
  document.body.innerHTML = `<div id="hud"></div>`
  history.replaceState(null, "", hash)
  const services = fakeServices(patch)
  const root = document.querySelector<HTMLElement>("#hud")!
  const app = createApp(root, services)
  const draw = () => {
    clock += 250
    app.render()
  }
  draw()
  const find = <E extends HTMLElement = HTMLElement>(selector: string) => {
    const found = root.querySelector<E>(selector)
    if (!found) throw new Error(`Nothing matches ${selector}`)
    return found
  }
  const button = (name: string) => {
    const found = [
      ...root.querySelectorAll<HTMLButtonElement>("button, a"),
    ].find(
      (el) =>
        (el.getAttribute("aria-label") ?? el.textContent!)
          .replace(/\s+/g, " ")
          .trim() === name,
    )
    if (!found) throw new Error(`No button "${name}"`)
    return found
  }
  return {
    services,
    root,
    app,
    draw,
    find,
    button,
    press(name: string) {
      button(name).click()
      draw()
    },
    text: () => root.textContent!.replace(/\s+/g, " "),
    type(selector: string, value: string, event = "input") {
      const field = find<HTMLInputElement>(selector)
      field.value = value
      field.dispatchEvent(new Event(event, { bubbles: true }))
      draw()
    },
    async go(next: string) {
      const heard = new Promise((done) =>
        window.addEventListener("hashchange", done, { once: true }),
      )
      location.hash = next
      await heard
      draw()
    },
  }
}
