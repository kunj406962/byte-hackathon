// What the app uses and jsdom does not have.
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
  constructor(private report: (entries: unknown[]) => void) {}
  observe({ clientWidth: width, clientHeight: height }: Element) {
    this.report([{ contentRect: { width, height } }])
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver
