import type { Box } from '@yaks/voxel/boxes'
import { topple } from '@yaks/voxel/three'
import { faceBand, wornDetails } from '@yaks/voxel/worn-detail'

export type Grip = { at: number; hung?: true; across?: true; out?: number }

/** Use the same hand space for the original look and the accent boxes. No
 * scaling or pose offset: recipe grip, aim, and strike reach stay separate. */
export function heldBoxes(
  look: readonly Box[],
  hold: Grip,
  family?: string,
  willow = false,
): Box[] {
  const source = willow ? [...look, ...wornDetails(look, family)] : look
  return source.map(([[x, y, z], [w, height, d], c, round = .02]) => {
    let held: Box = [
      [x, hold.hung ? hold.at - y - height : y - hold.at, z + (hold.out ?? 0)],
      [w, height, d],
      c,
      round,
    ]
    return hold.across ? topple(held) : held
  })
}

/** Trim on worn pieces follows the very same bone as the garment. */
export function trimmedArmor(
  boxes: Box[],
  region: 'head' | 'body' | 'feet',
  willow: boolean,
): Box[] {
  if (!willow || !boxes.length) return boxes
  let shell = boxes[0]
  if (region === 'body') {
    return [
      ...boxes,
      faceBand(shell, .66, .12, true),
      faceBand(shell, .27, .10, true),
      faceBand(shell, .79),
    ]
  }
  if (region === 'feet') {
    return [...boxes, faceBand(shell, .69, .2), faceBand(shell, .24, .14, true)]
  }
  return [...boxes, faceBand(shell, .25, .10), faceBand(shell, .56, .11, true)]
}

/** Keep the action's visual family across a refit. The renderer can take
 * the new geometry immediately without restarting its old action. */
export function strikeFamily(
  previous: string | undefined,
  current: string,
  progress: number,
  last: number,
): string | undefined {
  return progress < 0
    ? undefined
    : previous !== undefined && progress >= last
    ? previous
    : current
}
