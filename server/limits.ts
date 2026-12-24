/** Token bucket: `rate` per second with bursts up to `burst`. */
export class Bucket {
  private tokens: number
  private at = performance.now()

  constructor(
    private readonly rate: number,
    private readonly burst: number,
  ) {
    this.tokens = burst
  }

  take(cost = 1): boolean {
    const now = performance.now()
    this.tokens = Math.min(
      this.burst,
      this.tokens + ((now - this.at) / 1000) * this.rate,
    )
    this.at = now
    if (this.tokens < cost) return false
    this.tokens -= cost
    return true
  }
}
