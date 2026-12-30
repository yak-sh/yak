// Fine-look details are generated once per raised shape, not per placement.
import { stream } from '@yaks/game'
import * as bits from '@yaks/voxel/bits'
import type { Vec } from '@yaks/voxel/mesh'
import type { CutOpening, Dress, Raised } from './kit.ts'
import { paint, turnOf } from './kit.ts'

type Roll = ReturnType<typeof stream>
type Pieces = {
  portal?: (
    wide: number,
    tall: number,
    timber: number,
    stone: number,
  ) => bits.Bit[]
  casement?: (
    wide: number,
    tall: number,
    timber: number,
    trim: number,
    r: Roll,
  ) => bits.Bit[]
}
// Namespace lookup tolerates staggered toolkit rollouts. The release test
// requires both functions; until then plain voxel shutters stay visible.
const pieces: Pieces = bits as Pieces
export const fineCasements = () => typeof pieces.casement === 'function'
export type Palette = { tiles: number[]; leaves: number[] }
export const willowPalette: Palette = {
  tiles: [0x2a8f86, 0x237a78, 0x35a090, 0x1f6c70],
  leaves: [0x4c7a22, 0x92ac22, 0x778c10, 0xbacc30],
}

const openingSeed = ({ at, side, storey }: CutOpening, seed: number) =>
  seed ^ Math.imul(Math.round(at[0] * 4), 73856093) ^
  Math.imul(Math.round(at[2] * 4), 19349663) ^ (storey * 17 + turnOf(side))

export const willowBits = (
  raised: Raised,
  dress: Dress,
  seed: number,
  phone: boolean,
) => {
  const roof = bits.shingles(
    raised.roofing,
    raised.size,
    raised.at,
    () => true,
    {
      hexes: willowPalette.tiles,
      moss: willowPalette.leaves,
      leafy: phone ? 0.028 : 0.07,
      r: stream(seed),
    },
  )
  const walls: bits.Bit[] = []
  for (const opening of raised.openings) {
    const { at, kind, side, wide, tall } = opening
    const salt = openingSeed(opening, seed)
    const stone = paint(
      dress.stone,
      Math.floor(at[0] / raised.size),
      0,
      Math.floor(at[2] / raised.size),
      seed,
    )
    const detail = kind === 'door'
      ? pieces.portal?.(wide, tall, dress.timber, stone)
      : pieces.casement?.(wide, tall, dress.timber, dress.trim, stream(salt))
    if (detail) walls.push(...bits.moveBits(detail, at, turnOf(side)))
  }
  for (const { at, wide, colors } of raised.canopies) {
    walls.push(...bits.moveBits(bits.awning(wide, colors), at))
  }
  return { roof, walls }
}

export const moveDressing = (
  d: ReturnType<typeof willowBits>,
  at: Vec,
  turn: number,
) => ({
  roof: bits.moveBits(d.roof, at, turn),
  walls: bits.moveBits(d.walls, at, turn),
})
