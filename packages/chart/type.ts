// Words on a canvas: Inter's outlines for the characters a chart writes
// (./inter.json), filled like any other shape, so a chart reads the same
// wherever it is drawn and needs no font installed.

import inter from './inter.json' with { type: 'json' }
import type { Canvas, Colour, Contour } from './raster.ts'

/** The two weights a chart is set in. */
export type Weight = 'medium' | 'semibold'

type Glyph = { advance: number; contours: Contour[] }

let EM: number = inter.em

// A quadratic curve is drawn as this many straight pieces.
let PIECES = 5

let outlined = (path: string): Contour[] => {
  let out: Contour[] = [], at: Contour = []
  for (let [, op, rest] of path.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    let n = rest.trim() ? rest.trim().split(' ').map(Number) : []
    if (op == 'M') {
      if (at.length) out.push(at)
      at = [n[0], n[1]]
    } else if (op == 'L') at.push(n[0], n[1])
    else if (op == 'Q') {
      let x0 = at[at.length - 2], y0 = at[at.length - 1]
      for (let i = 1; i <= PIECES; i++) {
        let t = i / PIECES, u = 1 - t
        at.push(
          u * u * x0 + 2 * u * t * n[0] + t * t * n[2],
          u * u * y0 + 2 * u * t * n[1] + t * t * n[3],
        )
      }
    }
  }
  if (at.length) out.push(at)
  return out
}

let cut = new Map<string, Glyph>()
let glyph = (ch: string, weight: Weight): Glyph => {
  let key = weight + ch, got = cut.get(key)
  if (got) return got
  let set = inter[weight] as unknown as Record<string, [number, string]>
  let [advance, path] = set[ch] ?? set['?']
  let made = { advance, contours: outlined(path) }
  cut.set(key, made)
  return made
}

/// Math.round(width('12', 10)) -> 10
/// width('', 10) -> 0
/** How wide `text` sets at `size`. */
export let width = (
  text: string,
  size: number,
  weight: Weight = 'medium',
): number =>
  [...text].reduce((w, ch) => w + glyph(ch, weight).advance, 0) * size / EM

/** How a line of words is set. */
export type Setting = {
  size: number
  colour: Colour
  weight?: Weight
  /** Which end of the words `x` names; the left where absent. */
  align?: 'left' | 'middle' | 'right'
  alpha?: number
}

/** Write `text` with its baseline at `y`. */
export let write = (
  on: Canvas,
  text: string,
  x: number,
  y: number,
  { size, colour, weight = 'medium', align = 'left', alpha = 1 }: Setting,
): void => {
  let k = size / EM
  let w = width(text, size, weight)
  let left = align == 'right' ? x - w : align == 'middle' ? x - w / 2 : x
  for (let ch of text) {
    let g = glyph(ch, weight)
    if (g.contours.length) {
      on.fill(
        g.contours.map((c) => c.map((v, i) => (i % 2 ? y : left) + v * k)),
        colour,
        alpha,
      )
    }
    left += g.advance * k
  }
}
