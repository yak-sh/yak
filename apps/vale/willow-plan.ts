// What Willow Row lays over a village, as plain values: its willow, the house in
// it, shingles and planting (drawn by willow-row.ts, charted by overhead.ts).
// All of it is laid over the village the level already builds (terrain.ts
// `builtOf`, `streetsOf`), so buildings, doors, people and ways out stay where
// they are. Only the trunk is solid, through `rooted`.
import { stream } from '@yaks/game'
import {
  arch,
  type Bit,
  foxglove,
  moveBits,
  reeds,
  shingles,
  toadstool,
  tuft,
  willow,
} from '@yaks/voxel/bits'
import type { Vec } from '@yaks/voxel/mesh'
import { willowPalette } from './buildings/willow.ts'
import type { Spot } from './levels.ts'
import { KINDS } from './props.ts'
import {
  buildingOf,
  builtOf,
  CHUNK,
  groundAt,
  streetsOf,
  type Vale,
  villageOf,
  type Wall,
} from './terrain.ts'

/** How one village wears the look: where its willow stands from its fire and
 * which way the boughs reach, and the colours of everything laid on it. */
export type Row = {
  tree: Spot
  tall: number
  girth: number
  boughs: [number, number][]
  bark: number[]
  leaves: number[]
  tiles: number[]
  petals: number[]
}

export let ROWS: Record<string, Row> = {
  mossvale: {
    tree: [-4.5, -1],
    tall: 7.6,
    girth: 1.5,
    boughs: [[0.1, 10], [0.95, 7.5], [2.3, 7], [3.4, 8.5], [4.3, 8], [
      5.5,
      9.5,
    ]],
    bark: [0x6b4630, 0x815034, 0x593a29],
    ...willowPalette,
    petals: [0xea68cf, 0xfda4eb, 0xb546bb],
  },
}

/** Where a village's willow stands; null where none does. */
export let treeAt = (level: string): Spot | null => {
  let village = villageOf(level), row = ROWS[level]
  return village && row
    ? [village.at[0] + row.tree[0], village.at[1] + row.tree[1]]
    : null
}

/** The same ground with each willow's trunk solid on it. */
export let rooted = (v: Vale): Vale => {
  let grown: Wall[] | null = null
  let trunks = () =>
    grown ??= Object.keys(ROWS).flatMap((level): Wall[] => {
      let at = treeAt(level)
      if (!at) return []
      let [x, z] = at, { girth, tall } = ROWS[level]
      return [{ x, z, r: girth, top: groundAt(v, x, z) + tall }]
    })
  return {
    ...v,
    bump: (ci, ck) => [
      ...v.bump(ci, ck),
      ...trunks().filter((w) =>
        w.x > ci * CHUNK - w.r - 1 && w.x < (ci + 1) * CHUNK + w.r + 1 &&
        w.z > ck * CHUNK - w.r - 1 && w.z < (ck + 1) * CHUNK + w.r + 1
      ),
    ],
  }
}

// The house in the willow: a floor on the trunk, lit windows, a ladder down.
let treehouse = (): Bit[] => {
  let oak = 0x815034, dark = 0x4b2f20, lit = 0xffc45c
  let b = (at: Vec, size: Vec, hex: number, turn?: Vec): Bit => ({
    at,
    size,
    hex,
    turn,
  })
  return [
    b([0, 0, 0], [2.3, 0.2, 1.9], dark),
    b([0, 0.85, -0.2], [1.6, 1.5, 1.2], oak),
    ...[-0.4, 0.4].map((x) => b([x, 0.95, 0.42], [0.46, 0.6, 0.08], lit)),
    ...[-1, 1].flatMap((s) =>
      [
        b([s * 0.82, 0.85, 0.4], [0.14, 1.6, 0.14], dark),
        b([s * 0.62, 1.85, -0.2], [1.5, 0.16, 1.7], 0x67496b, [
          0,
          0,
          -s * 0.62,
        ]),
        b([s * 0.7, -2.4, 1.02], [0.09, 4.9, 0.09], oak),
      ].map((bit, i) =>
        i == 2 ? { ...bit, at: [s * 0.3, -2.4, 1.02] as Vec } : bit
      )
    ),
    b([0, 0.55, 0.88], [2.2, 0.1, 0.1], oak),
    ...Array.from(
      { length: 7 },
      (_, i) => b([-0.96 + i * 0.32, 0.32, 0.88], [0.08, 0.5, 0.08], dark),
    ),
    ...Array.from(
      { length: 15 },
      (_, i) => b([0, -4.7 + i * 0.32, 1.02], [0.6, 0.07, 0.09], 0xc48244),
    ),
  ]
}

// The willow and the house in it, standing at `foot`.
let greatOf = (row: Row, foot: Vec, full: number, r: () => number) => {
  let great = willow({ ...row, clear: 3.2, full, r })
  return {
    wood: [
      ...moveBits(great.wood, foot),
      ...moveBits(treehouse(), [foot[0] + 0.5, foot[1] + 4.9, foot[2] + 1.35]),
    ],
    leaves: moveBits(great.leaves, foot),
  }
}

/** The blocks of any willow whose crown reaches the square `side` metres on a
 * side from (x, z). */
export let crownOver = (
  v: Vale,
  [x, z, side]: [number, number, number],
): Bit[] =>
  Object.entries(ROWS).flatMap(([level, row]) => {
    let at = treeAt(level)
    if (!at) return []
    let far = Math.max(...row.boughs.map(([, reach]) => reach)) + 3
    let near = (m: number, from: number) =>
      m + far > from && m - far < from + side
    if (!near(at[0], x) || !near(at[1], z)) return []
    let foot: Vec = [at[0], v.rise(...at), at[1]]
    let { wood, leaves } = greatOf(row, foot, 1, stream(5183))
    return [...wood, ...leaves]
  })

/** Everything the look lays over `level`, at `full` planting (1 is all of
 * it). What stands casts shadows; what is `soft` does not. */
export let dressing = (
  v: Vale,
  level: string,
  full = 1,
): { hard: Bit[]; soft: Bit[] } => {
  let village = villageOf(level), row = ROWS[level], tree = treeAt(level)
  if (!village || !row || !tree) return { hard: [], soft: [] }
  let r = stream(5183), hard: Bit[] = [], leafy: Bit[] = []
  let foot: Vec = [tree[0], groundAt(v, ...tree), tree[1]]
  let great = greatOf(row, foot, full, r)
  hard.push(...great.wood)
  leafy.push(...great.leaves)
  let buildings = builtOf(level).flatMap((p) => buildingOf(v, p) ?? [])
  // The well's little roof is tiled like its neighbours.
  for (let p of builtOf(level).filter((p) => p.kind == 'well')) {
    let { vox, size } = KINDS.well.make(p.seed)
    leafy.push(...moveBits(
      shingles(
        vox,
        size,
        [-size / 2, 0, -size / 2],
        (c) => c == 0xc2573e || c == 0xb04c36,
        { hexes: row.tiles, moss: row.leaves, leafy: 0.12 * full, r },
      ),
      [p.x, groundAt(v, p.x, p.z), p.z],
      p.turn,
    ))
  }
  // Planting: beside the streets and along the walls, never on either.
  let street = streetsOf(v, village), [cx, cz] = village.at
  let built = builtOf(level)
  let open = (x: number, z: number) =>
    !street.lay(x, z, 0)?.path &&
    Math.hypot(x - tree[0], z - tree[1]) > row.girth + 0.9 &&
    built.every((p) => Math.hypot(p.x - x, p.z - z) > 1.7) &&
    buildings.every((b) =>
      x < b.foot[0] - 0.3 || x > b.foot[2] + 0.3 ||
      z < b.foot[1] - 0.3 || z > b.foot[3] + 0.3
    )
  for (let i = 0; i < 3200 * full; i++) {
    let a = r() * Math.PI * 2, d = 3 + r() * 25
    let x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d
    if (!open(x, z)) continue
    let at: Vec = [x, groundAt(v, x, z), z]
    let wall = buildings.some((b) =>
      x > b.foot[0] - 1.6 && x < b.foot[2] + 1.6 &&
      z > b.foot[1] - 1.6 && z < b.foot[3] + 1.6
    )
    let roll = r()
    if (roll < (wall ? 0.5 : 0.12)) {
      leafy.push(...foxglove(r, at, row.petals, row.leaves))
    } else if (roll > 0.94) leafy.push(...toadstool(r, at, 0.35 + r() * 0.45))
    else {leafy.push(
        ...tuft(r, [at[0], at[1] + 0.05, at[2]], 0.24, row.leaves, 5, 0.02),
      )}
  }
  if (level == 'mossvale') {
    let rz = cz - 34, floor = groundAt(v, cx, rz)
    for (let [x, h] of [[-3.8, 2.6], [0, 3.7], [3.8, 2.8]]) {
      hard.push(
        ...moveBits(
          arch(r, 1.9, h, 0x45586a, 1.4, x < 0 ? [-1] : x > 0 ? [1] : [-1, 1]),
          [cx + x, floor, rz],
        ),
      )
    }
    r = stream(6719)
    for (let side of [-1, 1]) {
      for (let i = 0; i < 6; i++) {
        let x = cx + side * (5 + r() * 11),
          z = rz - 5 - r() * 11,
          h = 4 + r() * 6,
          y = groundAt(v, x, z)
        if (!open(x, z)) continue
        hard.push({
          at: [x, y + h / 2 - 0.5, z],
          size: [.54, h + 1, .61],
          hex: 0x564337,
        })
        for (let j = 0; j < 16; j++) {
          let xx = x + r() * 5 - 2.5,
            yy = y + h + r() * 1.7,
            zz = z + r() * 3 - 1.5
          leafy.push({
            at: [xx, yy, zz],
            size: [1.55, 1.73, 2],
            hex: j % 2 ? 0x448970 : 0x38755c,
          }, {
            at: [xx, yy - 1.63, zz + .63],
            size: [.32, 2.6, .45],
            hex: 0x437738,
            bend: .06,
          })
        }
      }
      for (let i = 0; i < 78; i++) {
        let x = cx + side * (2.45 + r() * 6), z = rz + r() * 8 - 3
        if (!open(x, z)) continue
        let y = groundAt(v, x, z)
        leafy.push(...reeds(r, [x, y, z], .4 + r() * .96, 0x668535, 4))
      }
    }
  }
  return { hard, soft: leafy }
}
