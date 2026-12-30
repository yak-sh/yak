// Willow Row: the finer look of a village square (settings.ts `graphics.look`).
// A great willow roofs the square, its shops are shingled and hung with moss,
// and foxgloves and toadstools grow beside the streets. All of it is laid over
// the village the level already builds (terrain.ts `builtOf`, `streetsOf`), so
// buildings, doors, people and ways out stay where they are. Only the trunk is
// solid, through `rooted`.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { stream } from '@yaks/game'
import {
  arch,
  awning,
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
import { breeze, cut, night, scatter, sight, soft } from '@yaks/voxel/three'
import { DRESSES } from './buildings/dress.ts'
import { shade } from './buildings/kit.ts'
import type { Building } from './solid.ts'
import type { Spot } from './levels.ts'
import { KINDS, raisedOf } from './props.ts'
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
  /** the buildings that hang an awning over their doors, and its stripes */
  awnings: Record<string, [number, number]>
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
    leaves: [0x4c7a22, 0x92ac22, 0x778c10, 0xbacc30],
    tiles: [0x2a8f86, 0x237a78, 0x35a090, 0x1f6c70],
    petals: [0xea68cf, 0xfda4eb, 0xb546bb],
    awnings: {
      tailor: [0x982968, 0xffe6bd],
      store: [0x2a7f78, 0xffe6bd],
      apothecary: [0x6a4a9a, 0xffe6bd],
      inn: [0xb04c36, 0xffe6bd],
    },
  },
}

/** How far a crown shades, and how near the look is drawn, in metres. */
let SHADE = 15
let NEAR = 70

let treeAt = (level: string): Spot | null => {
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

let kindOf = (b: Building) => b.kind.split('.')
let roofs = (b: Building) => {
  let hexes = DRESSES[kindOf(b)[1]]?.roofs ?? []
  return new Set(hexes.flatMap((c) => [c, shade(c, 0.88), shade(c, 0.8)]))
}
// The quarter turn that faces what looks south toward (x, z).
let facing = (x: number, z: number) =>
  Math.round(Math.atan2(x, z) / (Math.PI / 2))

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
  let great = willow({ ...row, clear: 3.2, full, r })
  hard.push(
    ...moveBits(great.wood, foot),
    ...moveBits(treehouse(), [foot[0] + 0.5, foot[1] + 4.9, foot[2] + 1.35]),
  )
  leafy.push(...moveBits(great.leaves, foot))
  let buildings = builtOf(level).flatMap((p) => buildingOf(v, p) ?? [])
  for (let b of buildings) {
    let raised = raisedOf(b.kind, b.seed)
    if (!raised) continue
    let tiled = roofs(b)
    leafy.push(...moveBits(
      shingles(raised.shell, raised.size, raised.at, (c) => tiled.has(c), {
        hexes: row.tiles,
        moss: row.leaves,
        leafy: 0.07 * full,
        r,
      }),
      [b.x, b.y, b.z],
      b.turn,
    ))
    let stripes = row.awnings[kindOf(b)[0]], d = b.doors[0]
    if (!stripes || !d) continue
    let mid = b.doors.reduce(
      ([x, z], d) => [
        x + (d.hinge[0] + d.along[0] * d.wide / 2) / b.doors.length,
        z + (d.hinge[2] + d.along[1] * d.wide / 2) / b.doors.length,
      ],
      [0, 0],
    )
    hard.push(...moveBits(awning(3, stripes), [
      mid[0] - d.into[0] * 0.15,
      d.hinge[1] + d.tall + 0.55,
      mid[1] - d.into[1] * 0.15,
    ], facing(-d.into[0], -d.into[1])))
  }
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

type Boxes = Parameters<typeof cut>[1]

/** Draws the look over whichever dressed village the focus is near. */
export let willowRow = (scene: THREE.Scene, v: Vale, phone = false) => {
  let material = soft({ speckle: 0, see: true, sway: true, dapple: false })
  let shown: { level: string; meshes: THREE.InstancedMesh[] } | null = null
  let drop = () => {
    for (let m of shown?.meshes ?? []) {
      scene.remove(m)
      m.geometry.dispose()
      m.dispose()
    }
    shown = null
  }
  let near = (x: number, z: number) =>
    Object.keys(ROWS).find((level) => {
      let at = treeAt(level)
      return at && Math.hypot(at[0] - x, at[1] - z) < NEAR
    }) ?? null
  return {
    /** how far under a willow (x, z) is: 1 in its square, 0 out of sight */
    under: (x: number, z: number): number =>
      Math.max(
        0,
        ...Object.keys(ROWS).map((level) => {
          let at = treeAt(level)
          if (!at) return 0
          let d = Math.hypot(at[0] - x, at[1] - z)
          return 1 - THREE.MathUtils.smoothstep(d, 24, NEAR - 10)
        }),
      ),
    /** the crown over the village drawn, for the ground's dappled light */
    crown: (): { at: Spot; reach: number } | null => {
      let at = shown && treeAt(shown.level)
      return at && { at, reach: SHADE }
    },
    tick: (t: number, focus: THREE.Vector3, dark: number) => {
      let level = near(focus.x, focus.z)
      if (level != (shown?.level ?? null)) {
        drop()
        if (level) {
          let d = dressing(v, level, phone ? 0.4 : 1)
          let meshes = [d.hard, d.soft].map((bits) => scatter(bits, material))
          meshes[0].castShadow = true
          for (let m of meshes) m.receiveShadow = true, scene.add(m)
          shown = { level, meshes }
        }
      }
      breeze(material, t)
      night(material, dark)
    },
    see: (
      from: THREE.Vector3,
      feet: THREE.Vector3,
      tall: number,
      foes: THREE.Vector4[],
      boxes: Boxes,
    ) => {
      sight(material, from, feet, tall, foes)
      // Shingles stand a little proud of the roof they lie on.
      cut(
        material,
        boxes.map(({ lo, hi, fade }) => ({
          lo: [lo[0] - 0.5, lo[1] - 0.2, lo[2] - 0.5],
          hi: [hi[0] + 0.5, hi[1] + 0.5, hi[2] + 0.5],
          fade,
        })),
      )
    },
    /** draw it again after a design changed */
    refresh: drop,
    dispose: () => {
      drop()
      material.dispose()
    },
  }
}
