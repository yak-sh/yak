// What stands on the ground, seen from overhead for Willow Row's chart: the same
// buildings, trees, landmarks and willow the world draws, from the same rows,
// so a changed design changes both. Pure, so a worker paints it (grow.ts), and
// it reads only the smooth ground, so no terrain is grown for it.
import { above, type Overlay } from '@yaks/voxel/above'
import { type Bit, moveBits } from '@yaks/voxel/bits'
import { unkey, type Vec, type Vox } from '@yaks/voxel/mesh'
import { DRESSES } from './buildings/dress.ts'
import { willowBits } from './buildings/willow.ts'
import { KINDS, raisedOf, shaped } from './props.ts'
import type { Box } from './mapview.ts'
import { chunkOf, type Prop, type Vale } from './terrain.ts'
import { waysideOver } from './wayside.ts'
import { crownOver } from './willow-plan.ts'

// The top voxel of each column: all that shows from overhead.
let topsOf = (vox: Vox, size: number, at: Vec): Bit[] => {
  let tops = new Map<string, { p: Vec; hex: number }>()
  for (let [key, hex] of vox) {
    let p = unkey(key), column = `${p[0]},${p[2]}`, was = tops.get(column)
    if (!was || was.p[1] < p[1]) tops.set(column, { p, hex })
  }
  return [...tops.values()].map(({ p, hex }) => ({
    at: p.map((n, i) => at[i] + (n + 0.5) * size) as Vec,
    size: [size, size, size],
    hex,
  }))
}

// Each shape's tops, for as long as the shape itself is kept.
let kept = new WeakMap<Vox, Bit[]>()
let localOf = ({ kind, seed }: Prop): Bit[] => {
  let raised = raisedOf(kind, seed)
  let { vox, size, at = [-size / 2, 0, -size / 2] as Vec } = raised ??
    shaped(kind, seed)
  let got = kept.get(vox)
  if (got) return got
  let dress = raised && DRESSES[kind.split('.')[1]]
  got = topsOf(raised?.shell ?? vox, size, at)
  if (raised && dress) {
    got.push(...willowBits(raised, dress, seed % 4, true).roof)
  }
  kept.set(vox, got)
  return got
}

/** Everything standing on a square of whole chunks or leaning in over it. */
export let standing = (v: Vale, box: Box): Bit[] => {
  let [x, z, side] = box, bits: Bit[] = []
  for (let k = chunkOf(z) - 1; k <= chunkOf(z + side); k++) {
    for (let i = chunkOf(x) - 1; i <= chunkOf(x + side); i++) {
      for (let p of v.plant(i, k)) {
        if (KINDS[p.kind].small) continue
        let at: Vec = [p.x, v.rise(p.x, p.z), p.z]
        for (let b of moveBits(localOf(p), at, p.turn)) bits.push(b)
      }
    }
  }
  for (let b of waysideOver(v, box)) bits.push(b)
  for (let b of crownOver(v, box)) bits.push(b)
  return bits
}

/** A square of whole chunks from overhead, clear where nothing stands. */
export let overhead = (v: Vale, box: Box): Overlay =>
  above(standing(v, box), box)
