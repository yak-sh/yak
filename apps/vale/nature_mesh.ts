// How natural resources are drawn: the ones standing as placements of shapes
// shared across chunks, at the chunk's voxel edge, and what gathering or
// rarity adds as a small mesh of the chunk's own.
import type { Place } from '@yaks/stage/instances'
import { cuboids } from '@yaks/voxel/boxes'
import { LODES, naturalEid, nodeRarity } from './gather.ts'
import { type Out, out, pack, type Packed } from '@yaks/voxel/mesh'
import { type Natural, NATURE } from './nature.ts'
import { model, modelKey } from './props.ts'
import { GRADES, type Rarity } from './rarity.ts'
import type { Stood } from './stand.ts'
import { CHUNK } from './terrain.ts'

export type NatureState = Natural & { spent: boolean; rarity: Rarity }
export type ChunkProps = {
  ci: number
  ck: number
  voxel: number
  natural: Natural[]
  stood: Stood[]
}

export let baseline = (n: Natural): NatureState => ({
  ...n,
  spent: false,
  rarity: nodeRarity(naturalEid(n.prop), 0),
})

/** Where the resources still standing are drawn, each a placement of its
 * look's one shape (@yaks/stage/instances). The voxel edge rides in `kind`, so
 * the same tree at two details is two shapes. */
export let standing = (entries: NatureState[], voxel: number): Place[] =>
  entries.filter((n) => !n.spent).map(({ prop: p, at }) => ({
    kind: `${voxel} ${p.kind}`,
    seed: p.seed,
    turn: p.turn ?? 0,
    at,
  }))

let lookOf = (kind: string): [string, number] => {
  let cut = kind.indexOf(' ')
  return [kind.slice(cut + 1), Number(kind.slice(0, cut))]
}

/** Which shape a standing resource shares. */
export let standingKey = (kind: string, seed: number, turn: number) => {
  let [name, voxel] = lookOf(kind)
  return modelKey(name, seed, turn, true, voxel)
}

/** The shape itself. */
export let standingShape = (
  kind: string,
  seed: number,
  turn: number,
): Packed => {
  let [name, voxel] = lookOf(kind)
  return pack(model(name, seed, turn, true, voxel))
}

/** What is a chunk's own: the stumps and rubble of spent resources and the
 * coloured posts round a rare find, or null with neither. */
export let natureMarks = (
  ci: number,
  ck: number,
  entries: NatureState[],
): Packed | null => {
  let o: Out = out()
  for (let { prop: p, at, spent, rarity } of entries) {
    let [x, y, z] = [at[0] - ci * CHUNK, at[1], at[2] - ck * CHUNK]
    if (spent) {
      let wood = LODES[NATURE[p.kind]].trade == 'wood'
      let color = wood ? 0x765737 : 0x797b75
      cuboids(
        o,
        wood
          ? [[[x - 0.3, y, z - 0.3], [0.6, 0.35, 0.6], color]]
          : [[[x - 0.4, y, z - 0.3], [0.35, 0.25, 0.4], color], [
            [x + 0.15, y, z + 0.1],
            [0.3, 0.2, 0.25],
            color,
          ]],
      )
      continue
    }
    if (rarity == 'common') continue
    let color = GRADES[rarity].light
    cuboids(o, [
      [[x - 0.48, y + 0.04, z - 0.48], [0.12, 0.28, 0.12], color],
      [[x + 0.36, y + 0.04, z - 0.48], [0.12, 0.28, 0.12], color],
      [[x - 0.48, y + 0.04, z + 0.36], [0.12, 0.28, 0.12], color],
      [[x + 0.36, y + 0.04, z + 0.36], [0.12, 0.28, 0.12], color],
    ])
  }
  return o.idx.length ? pack(o) : null
}
