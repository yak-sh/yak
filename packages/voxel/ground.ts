// Heightfield ground a chunk at a time, as plain values: the patch a game
// grows, the shelf patches are kept on, and what a column of one holds. The
// game decides the chunk's side, the voxel's edge and what grows.

/** A height map's value where the layer is not: no cave there. */
export let NONE = -32768

/** The unit a patch's `span` is in, in metres, so a span's underside keeps its
 * thin edge at every voxel size. */
export let SPAN_UNIT = 0.125

/** A chunk's ground as grown at one voxel size. Its layers are `n` columns
 * on a side, the chunk's own and one more all round, from the column
 * north-west of its corner (index i + k × n), in voxels: the surface, then
 * a cave's ceiling and its floor or a bridge's riverbed (NONE where neither
 * lies). `span` holds a bridge underside in SPAN_UNITs so coarse voxels do
 * not fill the space above water. The rest
 * is of the chunk's own columns only (index i + k × (n − 2)): what tops each,
 * its hue (a gentle colour drift), the region it lies in and the one it blends
 * with, as indexes into `regions`, and how much it is the first's, from 0 for
 * half to 255 for all. */
export type Patch = {
  ci: number
  ck: number
  voxel: number
  n: number
  layers: Int16Array[]
  /** Bridge underside in SPAN_UNITs, zero beyond a span. */
  span?: Int16Array
  top: Uint8Array
  hue: Float32Array
  region: Uint8Array
  other: Uint8Array
  share: Uint8Array
  regions: string[]
}

/** Two whole numbers as one, to key a map of chunks or cells by: one of its
 * own while each lies within 2^24 of zero either way. A number costs less to
 * make than a string, where ground is read every frame.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(chunkKey(1, 2) == chunkKey(2, 1), false)
 * assertEquals(chunkKey(-3, 7), chunkKey(-3, 7))
 * ```
 */
export let chunkKey = (ci: number, ck: number): number =>
  (ci + 0x1000000) * 0x2000000 + ck + 0x1000000

/** What has been grown, kept by chunk, the latest `put` last. */
export type Shelf<T> = {
  get: (ci: number, ck: number) => T | undefined
  /** Keep a chunk's value and answer it as `get` now will. */
  put: (ci: number, ck: number, value: T) => T
  /** Forget every chunk `take` picks. */
  drop: (take: (ci: number, ck: number, value: T) => boolean) => void
}

/** A shelf of its own in memory, holding the last `most` chunks put.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let s = shelf<string>(1)
 * s.put(0, 0, 'a')
 * s.put(1, 0, 'b')
 * assertEquals([s.get(0, 0), s.get(1, 0)], [undefined, 'b'])
 * ```
 */
export let shelf = <T>(most: number): Shelf<T> => {
  let got = new Map<number, { ci: number; ck: number; value: T }>()
  return {
    get: (ci, ck) => got.get(chunkKey(ci, ck))?.value,
    put: (ci, ck, value) => {
      let key = chunkKey(ci, ck)
      got.delete(key)
      got.set(key, { ci, ck, value })
      if (got.size > most) got.delete(got.keys().next().value!)
      return value
    },
    drop: (take) => {
      for (let [key, { ci, ck, value }] of got) {
        if (take(ci, ck, value)) got.delete(key)
      }
    },
  }
}

/** Ground grown at one voxel size: how a chunk of it grows, and the chunks
 * grown so far. */
export type Field = {
  voxel: number
  grow: (ci: number, ck: number) => Patch
  patches: Shelf<Patch>
}

/** Keep a chunk's ground grown elsewhere (a worker) in a field, which then
 * reads it rather than growing it. */
export let adopt = (f: Field, p: Patch): Patch => f.patches.put(p.ci, p.ck, p)

/** Chunk (ci, ck)'s ground: as kept, or grown now and kept. */
export let patchOf = (f: Field, ci: number, ck: number): Patch =>
  f.patches.get(ci, ck) ?? adopt(f, f.grow(ci, ck))

/** The regions whose cover can be picked in a chunk. A second region at
 * share 255 is known for the border but contributes nothing here. */
export let usedRegions = (p: Patch): string[] => {
  let ids = new Set<string>()
  for (let j = 0; j < p.region.length; j++) {
    ids.add(p.regions[p.region[j]])
    if (p.share[j] < 255) ids.add(p.regions[p.other[j]])
  }
  return [...ids]
}

/** The index in a patch's layers of the column (x, z) lies in, in metres. */
export let columnAt = (p: Patch, x: number, z: number): number => {
  let C = p.n - 2
  let i = Math.floor(x / p.voxel) - p.ci * C + 1
  let k = Math.floor(z / p.voxel) - p.ck * C + 1
  return i + k * p.n
}

/** The exposed ground of column `j`, in metres: its surface, or the floor
 * below where a cave mouth opens it. */
export let topOf = (p: Patch, j: number): number =>
  (p.layers[0][j] == NONE ? p.layers[2][j] : p.layers[0][j]) * p.voxel

/** Column `j`'s layers, deepest last, in metres; NONE where a cave is not. */
export let layersOf = (p: Patch, j: number): number[] =>
  p.span?.[j]
    ? [
      p.layers[0][j] * p.voxel,
      p.span[j] * SPAN_UNIT,
      p.layers[2][j] * p.voxel,
    ]
    : p.layers.map((l) => l[j] == NONE ? NONE : l[j] * p.voxel)

/** The open space a point at height `y` is in, among a column's layers: the
 * floor it stands over and the roof over it (Infinity under the sky). A point
 * in rock is in the space over it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // Land at 10 m over a cave from 2 m to 6 m.
 * assertEquals(spaceIn([10, 6, 2], 11), [10, Infinity])
 * assertEquals(spaceIn([10, 6, 2], 3), [2, 6])
 * ```
 */
export let spaceIn = (layers: number[], y: number): [number, number] => {
  if (layers[0] == NONE) return [layers[2], Infinity]
  let roof = Infinity
  for (let i = 0; i < layers.length; i += 2) {
    let floor = layers[i]
    if (floor == NONE) break
    if (y >= floor || i + 2 >= layers.length || layers[i + 1] == NONE) {
      return [floor, roof]
    }
    // Under the ceiling of the cave below? Then in it, or in its rock.
    if (y >= layers[i + 1]) return [floor, roof]
    roof = layers[i + 1]
  }
  return [layers[0], Infinity]
}
