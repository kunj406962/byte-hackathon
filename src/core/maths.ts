// Trigonometry built only from operations every JavaScript engine must round identically. Math.sin
// and friends differ in the last digit between Node, Chrome, Safari and Firefox, and one digit is
// enough for a replay to end differently. Polynomials and constants are fdlibm's.

const HALF_PI_HIGH = 1.5707963267341256
const HALF_PI_LOW = 6.077100506506192e-11

/** For |x| up to a quarter turn. */
function sine(x: number) {
  const z = x * x
  const p =
    -1.984126982985795e-4 +
    z *
      (2.7557313707070068e-6 +
        z * (-2.5050760253406863e-8 + z * 1.58969099521155e-10))
  return x + x * z * (-0.16666666666666632 + z * (0.00833333333332249 + z * p))
}

function cosine(x: number) {
  const z = x * x
  const p =
    2.480158728947673e-5 +
    z *
      (-2.7557314351390663e-7 +
        z * (2.087572321298175e-9 + z * -1.1359647557788195e-11))
  return (
    1 -
    z / 2 +
    z * z * (0.0416666666666666 + z * (-0.001388888888887411 + z * p))
  )
}

/** `quarter` 0 is sine, 1 cosine. Precise for the angles a match uses (up to about 100,000). */
function turn(x: number, quarter: number) {
  const n = Math.round(x / (Math.PI / 2))
  const r = x - n * HALF_PI_HIGH - n * HALF_PI_LOW
  const q = (((n + quarter) % 4) + 4) % 4
  const value = q % 2 ? cosine(r) : sine(r)
  return q > 1 ? -value : value
}

export const sin = (x: number) => turn(x, 0)
export const cos = (x: number) => turn(x, 1)

const ATAN = [
  0.3333333333333293, -0.19999999999876483, 0.14285714272503466,
  -0.11111110405462356, 0.09090887133436507, -0.0769187620504483,
  0.06661073137387531, -0.058335701337905735, 0.049768779946159324,
  -0.036531572744216916, 0.016285820115365782,
]

/** For t from 0 to 1. */
function atan(t: number) {
  let base = 0
  if (t >= 0.6875) {
    base = Math.PI / 4
    t = (t - 1) / (t + 1)
  } else if (t >= 0.4375) {
    base = 0.4636476090008061
    t = (2 * t - 1) / (2 + t)
  }
  const z = t * t
  return base + (t - t * z * ATAN.reduceRight((sum, a) => a + z * sum, 0))
}

export function atan2(y: number, x: number) {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  if (ax === 0 && ay === 0) return 0
  const a = ay > ax ? Math.PI / 2 - atan(ax / ay) : atan(ay / ax)
  const b = x < 0 ? Math.PI - a : a
  return y < 0 ? -b : b
}

export const hypot = (x: number, y: number) => Math.sqrt(x * x + y * y)
