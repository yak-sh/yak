/**
 * Colors through matrices, and the CSS filter functions as matrices.
 *
 * A **matrix** is an affine color transform: three rows, one for each output
 * channel, each `[red, green, blue, offset]` over the input's channels in
 * 0–1. Two matrices compose into one, so a filter of several steps costs a
 * shader one multiply a pixel.
 *
 * A **step** is one CSS filter function (`sepia(.2)`, `hue-rotate(12deg)`),
 * with the matrix the Filter Effects specification gives it. A filter's steps
 * are written as a CSS `filter` value, so a page's existing filter strings read
 * as they are. They compose without clamping between steps, where a browser
 * clamps after each; the two differ only where a step pushes a channel past
 * white or black before the next.
 * @module
 */

/** An affine color transform: rows of `[red, green, blue, offset]` giving
 * the output's red, green and blue. */
export type Matrix = number[]

/** One CSS filter function and its amount: a fraction for the amounts
 * (`50%` is `0.5`), degrees for `hue-rotate`. */
export type Step = { fn: Fn; amount: number }

/** The transform that changes nothing. */
export let identity: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]

let clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n))
let rgb = [0, 1, 2]

/// chain(identity, identity) -> identity
/// chain(matrix('brightness(2)'), matrix('brightness(.5)')) -> identity
/** `a` then `b`, as one matrix. (A module exporting `then` would be awaited
 * as a promise, so the name is `chain`.) */
export let chain = (a: Matrix, b: Matrix): Matrix =>
  rgb.flatMap((r) =>
    [0, 1, 2, 3].map((c) =>
      rgb.reduce((sum, k) => sum + b[r * 4 + k] * a[k * 4 + c], 0) +
      (c == 3 ? b[r * 4 + 3] : 0)
    )
  )

/// apply(matrix('grayscale(1)'), [1, 0, 0]).map((c) => +c.toFixed(4))
///   -> [0.2126, 0.2126, 0.2126]
/** A color's red, green and blue in 0–1 through a matrix, clamped to 0–1. */
export let apply = (m: Matrix, [r, g, b]: number[]): number[] =>
  rgb.map((i) =>
    clamp(m[i * 4] * r + m[i * 4 + 1] * g + m[i * 4 + 2] * b + m[i * 4 + 3])
  )

// The identity moved `t` of the way to `target`; past 1 it goes beyond.
let toward = (target: Matrix, t: number): Matrix =>
  identity.map((n, i) => n + t * (target[i] - n))

// Each output channel the same weighted sum of the input's.
let weighs = (w: number[]): Matrix => rgb.flatMap(() => [...w, 0])
let linear = (slope: number, offset: number): Matrix =>
  rgb.flatMap((r) => rgb.map((c) => c == r ? slope : 0).concat(offset))

let GRAY = weighs([0.2126, 0.7152, 0.0722])
let LUMA = weighs([0.213, 0.715, 0.072])
let SEPIA = [
  [0.393, 0.769, 0.189, 0],
  [0.349, 0.686, 0.168, 0],
  [0.272, 0.534, 0.131, 0],
].flat()

// A hue rotation keeps luma: the cosine leaves the color, the sine turns it.
let TURN = [
  [-0.213, -0.715, 0.928, 0],
  [0.143, 0.140, -0.283, 0],
  [-0.787, 0.715, 0.072, 0],
].flat()
let hue = (deg: number): Matrix => {
  let a = deg * Math.PI / 180
  return toward(LUMA, 1 - Math.cos(a)).map((n, i) => n + Math.sin(a) * TURN[i])
}

/** A CSS filter function's name. */
export type Fn =
  | 'grayscale'
  | 'sepia'
  | 'saturate'
  | 'hue-rotate'
  | 'brightness'
  | 'contrast'
  | 'invert'

/** A CSS filter function: its matrix for an amount, and the amount at which
 * it changes nothing. */
export type Primitive = { neutral: number; matrix: (amount: number) => Matrix }

/** The CSS filter functions a step can be. */
export let functions: Record<Fn, Primitive> = {
  grayscale: { neutral: 0, matrix: (a: number) => toward(GRAY, clamp(a)) },
  sepia: { neutral: 0, matrix: (a: number) => toward(SEPIA, clamp(a)) },
  saturate: {
    neutral: 1,
    matrix: (a: number) => toward(LUMA, 1 - Math.max(0, a)),
  },
  'hue-rotate': { neutral: 0, matrix: hue },
  brightness: { neutral: 1, matrix: (a: number) => linear(Math.max(0, a), 0) },
  contrast: {
    neutral: 1,
    matrix: (a: number) => linear(Math.max(0, a), 0.5 - 0.5 * Math.max(0, a)),
  },
  invert: {
    neutral: 0,
    matrix: (a: number) => linear(1 - 2 * clamp(a), clamp(a)),
  },
}

// One function: a name, an amount and its unit. The vocabulary's pattern for
// photo_filter.steps (vocab.json) accepts the same text.
let STEP =
  /\s*([a-z-]+)\(\s*(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*\)\s*/y
let DEGREES: Record<string, number> = {
  '': 1,
  deg: 1,
  rad: 180 / Math.PI,
  turn: 360,
  grad: 0.9,
}

let step = (fn: string, n: number, unit: string): Step => {
  if (!Object.hasOwn(functions, fn)) {
    throw new RangeError(`${fn}() is not a color filter function`)
  }
  let angle = fn == 'hue-rotate'
  if (angle ? !Object.hasOwn(DEGREES, unit) : unit && unit != '%') {
    throw new RangeError(`${fn}() takes no ${unit}`)
  }
  let amount = angle ? n * DEGREES[unit] : unit ? n / 100 : n
  return { fn: fn as Fn, amount }
}

/// steps('sepia(20%) hue-rotate(.5turn)')
///   -> [{ fn: 'sepia', amount: 0.2 }, { fn: 'hue-rotate', amount: 180 }]
/// steps('none') -> []
/// steps('blur(2px)') throws 'blur() is not a color filter function'
/** A CSS `filter` value's functions, in order. `none` and an empty value have
 * none. Refuses what isn't a color function: `blur()`, `url()`, a typo. */
export let steps = (css: string): Step[] => {
  if (/^\s*(none)?\s*$/.test(css)) return []
  let found: Step[] = []
  STEP.lastIndex = 0
  while (STEP.lastIndex < css.length) {
    let at = STEP.lastIndex
    let m = STEP.exec(css)
    if (!m) throw new RangeError(`Can't read "${css.slice(at)}" as a filter`)
    found.push(step(m[1], Number(m[2]), m[3]))
  }
  return found
}

/// matrix('sepia(1) contrast(1.2)', 0) -> identity
/** One matrix for a filter's steps, each moved `strength` of the way from
 * changing nothing to its amount: 0 is the photo as it is, 1 the whole filter. */
export let matrix = (css: string | Step[], strength = 1): Matrix =>
  (typeof css == 'string' ? steps(css) : css).reduce((m, { fn, amount }) => {
    let { neutral, matrix } = functions[fn]
    return chain(m, matrix(neutral + (amount - neutral) * strength))
  }, identity)
