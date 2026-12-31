import type { Box } from '@yaks/voxel/boxes'

export type WornFamily = string | undefined

/** Recolour the recipe's own material toward warm light without replacing its palette. */
export function rim(colour: number, mix = .35): number {
  let channel = (shift: number, target: number) => {
    let c = (colour >> shift) & 255
    return Math.round(c + (target - c) * mix)
  }
  return (channel(16, 255) << 16) | (channel(8, 224) << 8) | channel(0, 161)
}

/** One raised highlight across the broad face of a recipe solid. */
export function faceBand(box: Box, at = .72, rise = .13, back = false): Box {
  let [[x, y, z], [w, h, d], colour] = box
  let depth = Math.min(.014, d / 4)
  let tall = Math.min(.032, h * rise)
  return [
    [x + w * .09, y + h * at, back ? z - depth : z + d],
    [w * .82, tall, depth],
    rim(colour),
    .004,
  ]
}

/** Use a bounded subset of the actual recipe, not a substitute model, to
 * articulate the blade, head, limbs or front face at playing distance. */
export function wornDetails(look: readonly Box[], family: WornFamily): Box[] {
  let best: Box | undefined, score = -Infinity
  let runner: Box | undefined, other = -Infinity
  for (let box of look) {
    let [[, y], [w, h, d]] = box
    if (!(w > .008 && h > .008 && d > .008)) continue
    let s = w * h
    if (
      family === 'sword' || family === 'dagger' || family === 'bow' ||
      family === 'staff'
    ) {
      s = h * (y >= 0 ? 1 + Math.min(2, y) : 1)
    }
    if (s > score) {
      runner = best
      other = score
      best = box
      score = s
    } else if (s > other) {
      runner = box
      other = s
    }
  }
  if (!best) return []
  const [[x, y, z], [w, h, d], colour] = best
  const edge = (v: number, at: number, thick: number): Box => [
    [x + w * v, y + h * at, z - .006],
    [Math.min(.022, w * thick), h * (1 - at * 2), d + .012],
    rim(colour, .42),
    .003,
  ]
  switch (family) {
    case 'sword':
    case 'dagger':
      return [
        edge(.14, .05, .23),
        edge(.64, .05, .19),
        ...(runner && runner[1][0] > w ? [faceBand(runner)] : []),
      ]
    case 'staff':
      return [edge(.54, .09, .28), faceBand(best, .84)]
    case 'axe':
      return [edge(.14, .12, .22), faceBand(best, .8)]
    case 'hammer':
      return [faceBand(best, .18), faceBand(best, .75)]
    case 'bow':
      return [
        faceBand(best, .68),
        ...(runner ? [faceBand(runner, .25, .2, true)] : []),
      ]
    case 'shield':
      return [
        faceBand(best, .2),
        faceBand(best, .79),
        edge(.12, .16, .055),
        edge(.82, .16, .055),
      ]
    default:
      return [faceBand(best)]
  }
}
