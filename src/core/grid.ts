import type { Point } from "./types"

/** Uniform grid over item positions: linked lists in reusable typed arrays, rebuilt each tick. */
export class Grid {
  private readonly head: Int32Array
  private next = new Int32Array(512)
  private readonly columns: number
  private readonly cell: number

  constructor(size: number, cell: number) {
    this.cell = cell
    this.columns = Math.ceil(size / cell) + 1
    this.head = new Int32Array(this.columns * this.columns)
  }

  private at(value: number) {
    return Math.min(this.columns - 1, Math.max(0, (value / this.cell) | 0))
  }

  rebuild(items: readonly { position: Point }[]) {
    if (this.next.length < items.length)
      this.next = new Int32Array(items.length * 2)
    this.head.fill(-1)
    // Backwards, so every cell lists its items in array order.
    for (let i = items.length - 1; i >= 0; i--) {
      const { x, y } = items[i]!.position
      const slot = this.at(y) * this.columns + this.at(x)
      this.next[i] = this.head[slot]!
      this.head[slot] = i
    }
  }

  /** Visits the index of every item in cells touching the square around (x, y); callers check distance. */
  near(x: number, y: number, radius: number, visit: (index: number) => void) {
    const x1 = this.at(x + radius)
    const y1 = this.at(y + radius)
    for (let row = this.at(y - radius); row <= y1; row++)
      for (let column = this.at(x - radius); column <= x1; column++)
        for (
          let i = this.head[row * this.columns + column]!;
          i >= 0;
          i = this.next[i]!
        )
          visit(i)
  }
}
