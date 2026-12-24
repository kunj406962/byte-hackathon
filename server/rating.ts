export const START_RATING = 1000
const K = 32
const SCALE = 400

/** Elo for a duel. Zero-sum, so ratings cannot inflate. */
export function duelChange(mine: number, theirs: number, score: 0 | 0.5 | 1) {
  const expected = 1 / (1 + 10 ** ((theirs - mine) / SCALE))
  return Math.round(K * (score - expected))
}

/** How far apart two duellists may be, widening the longer the first has waited. */
export const ratingWindow = (waitedSeconds: number) => 100 + waitedSeconds * 15
