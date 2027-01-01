// What stands along the Drowned Bells road (levels/drowned-bells.ts): a ruined
// bell arch over the way out of Mossvale and another at the drowned kirk, and
// between them, turn about, a roof over a meeting of roads and an open one
// marked by low stones. All of it is drawn and none of it is solid, so no hero
// or building stands differently for it.
//
// A landmark is worked out from its land alone, on the smooth ground, and each
// block of it belongs to the chunk it stands in. So chunks may be grown in any
// order, and nothing is kept here that a changed design could leave behind.
import { hashOf, lerp, stream } from '@yaks/game'
import { arch, type Bit, moveBits, reeds, tuft } from '@yaks/voxel/bits'
import type { Vec } from '@yaks/voxel/mesh'
import { isA } from './features.ts'
import { levelOf, type Spot } from './levels.ts'
import {
  type Circuit,
  CIRCUITS,
  type Roof,
  type Stop,
} from './levels/circuits.ts'
import { bellsCue, bellsLeg, DROWNED_BELLS } from './levels/drowned-bells.ts'
import { bulk, halfOf, KINDS } from './props.ts'
import { levelsNear } from './regions.ts'
import {
  type Affects,
  builtNear,
  CHUNK,
  chunkOf,
  type Prop,
  propsNear,
  SHORE,
  type Vale,
  villagesNear,
  wallsNear,
} from './terrain.ts'
import {
  arriveOf,
  type Course,
  lanesIn,
  ROAD,
  roadsIn,
  roadsOf,
  toLane,
  toRoad,
} from './ways.ts'

/** A landmark: where its middle stands, how high it reaches, and its blocks,
 * the `lush` ones being those the distance does without. */
export type Mark = {
  id: string
  at: Vec
  top: number
  hard: Bit[]
  lush: Bit[]
}

/** How far a landmark reaches from its middle, in metres. */
export let REACH = 12

/** The land whose arch shows from Mossvale's square (vista.ts). */
export let CUED = 'reedmarsh'

let ROOFS: Record<string, Roof> = {
  frostmoor: 'ice',
  gleamdeep: 'cap',
  redmesa: 'sail',
  saltreach: 'sail',
  sporefen: 'cap',
}
let PAINT: Record<Roof, { rib: number; cover: number[]; hang: number[] }> = {
  root: {
    rib: 0x5b4030,
    cover: [0x4c7a22, 0x6d8f2a, 0x3f6a3a],
    hang: [0x778c10, 0x92ac22],
  },
  sail: {
    rib: 0x7a5636,
    cover: [0xe8d3a6, 0xc65f45, 0xdcc089],
    hang: [0xc65f45, 0x2a7f78],
  },
  cap: {
    rib: 0xcfc4d8,
    cover: [0x6a3aa8, 0x7d4cbc, 0x56308c],
    hang: [0xb58af0, 0x7fe3f0],
  },
  ice: {
    rib: 0x8fb4cc,
    cover: [0xc9e6f2, 0xa9d3e8, 0xe4f4fa],
    hang: [0xd5eef8, 0xa9d3e8],
  },
  stone: {
    rib: 0x6a675f,
    cover: [0x8f8e86, 0x7a786f, 0xa3a198],
    hang: [0x6d8f2a, 0x8a7a5a],
  },
  // Old cold lava: near black, with dark glass drips.
  lava: {
    rib: 0x2e2927,
    cover: [0x3a3432, 0x4a3a34, 0x2a2624],
    hang: [0x57406e, 0x1f1b1e],
  },
}
let STONE = 0x6b7580, BRONZE = 0x9a7b3c, LIT = 0xffc45c

let { cues } = DROWNED_BELLS
type Standing = { circuit: Circuit; stop: Stop; kind: 'roof' | 'open' | 'arch' }
// Nothing more stands where a circuit sets out, or beyond a cue's arch.
let ENDS = new Set(['mossvale', CUED])
// Every other stop is roofed; a branch's are open. The first circuit through a
// land is set last, so it is the one that stands.
let STOPS = new Map<string, Standing>(
  [...CIRCUITS].reverse().flatMap((circuit) => [
    ...circuit.branches.flatMap((b) => b.via).map((stop) =>
      [stop.land, { circuit, stop, kind: 'open' }] as const
    ),
    ...circuit.loop.map((stop, i) => {
      let { landmark } = circuit
      let kind = landmark?.arch && stop.id == landmark.stop
        ? 'arch' as const
        : i % 2 && !stop.roof
        ? 'open' as const
        : 'roof' as const
      return [stop.land, { circuit, stop, kind }] as const
    }),
  ]).filter(([land]) => !ENDS.has(land)),
)

// How far a prop is solid round its middle, in metres.
let girthOf = ({ kind, seed }: Prop) =>
  KINDS[kind].solid ? bulk(kind, seed).r : KINDS[kind].girth ?? 0.3

/** Whether something `r` metres round may stand at (x, z): off every road and
 * lane, out of villages, dry, and clear of what is built or grows there. */
export let free = (v: Vale, x: number, z: number, r = 0.6): boolean =>
  v.rise(x, z) > SHORE &&
  toRoad(roadsIn(x, z, x, z, ROAD + r + 1), x, z, ROAD + r + 1) >
    ROAD + r + 0.4 &&
  toLane(lanesIn(x, z, x, z, 3), x, z) > 1.6 &&
  !villagesNear(x, z, 48).length &&
  propsNear(v, x, z, r + 4).every((p) =>
    Math.hypot(p.x - x, p.z - z) > r + 0.6 + girthOf(p)
  ) &&
  builtNear(x, z, 16).every((p) => {
    let [w, d] = halfOf(p.kind, p.turn)
    return Math.abs(p.x - x) > w + r + 0.5 || Math.abs(p.z - z) > d + r + 0.5
  })

// A beam between two points.
let beam = (a: Vec, b: Vec, wide: number, hex: number): Bit => {
  let [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  let long = Math.hypot(x, y, z) || 1
  return {
    at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    size: [wide, wide, long * 1.12],
    turn: [-Math.asin(y / long), Math.atan2(x, z), 0],
    hex,
  }
}

// A lantern on a short arm: its glass glows after dark (voxel/three/soft.ts).
let lantern = ([x, y, z]: Vec): Bit[] => [
  { at: [x, y, z], size: [0.34, 0.42, 0.34], hex: LIT },
  { at: [x, y + 0.28, z], size: [0.46, 0.1, 0.46], hex: 0x4b3a2a },
]

// The bell under an arch's crown, hung a little askew.
let bell = (y: number): Bit[] => [
  { at: [0, y + 0.95, 0], size: [2.4, 0.22, 0.3], hex: 0x4b3a2a },
  ...[[0.5, 0.35, 0.6], [0.85, 0.5, 0.25], [1.15, 0.22, -0.1]].map((
    [w, h, up],
  ): Bit => ({
    at: [0.04 * (1 - up), y + up, 0],
    size: [w, h, w],
    turn: [0, 0, 0.09],
    hex: BRONZE,
  })),
]

let WIDE = 4.6, TALL = 6.4
// A bell arch over a road, the first place from `from` metres along where both
// its feet stand clear.
let archOver = (v: Vale, id: string, c: Course, from: number): Mark[] => {
  let last = c.xs.length - 2
  let spots = Array.from(
    { length: 2 * SLIDE + 1 },
    (_, i) => from + (i & 1 ? 1 : -1) * Math.ceil(i / 2),
  )
  for (let i of spots) {
    if (i < 1 || i > last) continue
    let x = c.xs[i], z = c.zs[i]
    let way = Math.atan2(c.zs[i + 1] - c.zs[i - 1], c.xs[i + 1] - c.xs[i - 1])
    let across: Spot = [-Math.sin(way), Math.cos(way)]
    let feet = [-1, 1].map((s): Spot => [
      x + across[0] * WIDE * s,
      z + across[1] * WIDE * s,
    ])
    if (!feet.every(([x, z]) => free(v, x, z, 1.2))) continue
    let r = stream(hashOf(id))
    let y = v.rise(x, z)
    let sunk = y - Math.min(...feet.map((f) => v.rise(...f))) + 0.6
    let turn = Math.atan2(-Math.cos(way), -Math.sin(way)) / (Math.PI / 2)
    // Two stones have fallen from the crown's shoulder.
    let ring = arch(r, WIDE, TALL, STONE, sunk).filter((_, i) =>
      i != 9 && i != 10
    )
    let crown = TALL + WIDE
    return [{
      id,
      at: [x, y, z],
      top: y + crown + 0.6,
      hard: moveBits(
        [
          ...ring,
          ...bell(crown - 2.4),
          ...lantern([-WIDE + 1.35, 3.4, 0]),
        ],
        [x, y, z],
        turn,
      ),
      lush: feet.flatMap(([fx, fz]) =>
        Array.from({ length: 9 }, () => {
          let px = fx + r() * 3.4 - 1.7, pz = fz + r() * 3.4 - 1.7
          return free(v, px, pz, 0.1)
            ? reeds(r, [px, v.rise(px, pz), pz], 0.5 + r() * 0.6, 0x668535, 4)
            : []
        }).flat()
      ),
    }]
  }
  return []
}

// A vault stands this far either side of its road, and is this long in metres.
let HALF = 4, LONG = 15, BAY = 1.5
type Vault = { x: number; z: number; y: number; way: number; feet: boolean[] }
// Whether a root may come down at (x, z): among trees and into wet ground, but
// off every road and lane, and out of what is built.
let rooted = (x: number, z: number) =>
  toRoad(roadsIn(x, z, x, z, ROAD + 1.5), x, z, ROAD + 1.5) > ROAD + 0.9 &&
  toLane(lanesIn(x, z, x, z, 3), x, z) > 1.6 &&
  !villagesNear(x, z, 48).length &&
  builtNear(x, z, 16).every((p) => {
    let [w, d] = halfOf(p.kind, p.turn)
    return Math.abs(p.x - x) > w + 0.5 || Math.abs(p.z - z) > d + 0.5
  })

// The bays of a vault near `from` metres along a road, where most of its feet
// stand clear. A foot that doesn't is left out, as a wall that has fallen.
let vaultAt = (v: Vale, c: Course, from: number, look: Bore): Vault[] => {
  let stands = (x: number, z: number) =>
    look == 'root' ? rooted(x, z) : free(v, x, z, 0.5)
  // Roots may move a little farther to find an open road.
  let slides = [0, 4, -4, 8, -8, 12, -12, ...look == 'root' ? [16, -16] : []]
  for (let by of slides) {
    let first = from + by - LONG / 2
    if (first < 1 || first + LONG > c.xs.length - 2) continue
    let bays = Array.from({ length: LONG / BAY }, (_, n): Vault => {
      let i = Math.round(first + n * BAY), x = c.xs[i], z = c.zs[i]
      let way = Math.atan2(c.zs[i + 1] - c.zs[i - 1], c.xs[i + 1] - c.xs[i - 1])
      let feet = [-1, 1].map((s) =>
        stands(x - Math.sin(way) * HALF * s, z + Math.cos(way) * HALF * s)
      )
      return { x, z, y: v.rise(x, z), way, feet }
    })
    // Roots grow round what stands at their feet, but the road through them, and
    // a few metres before each mouth, is open.
    let open = Array.from(
      { length: LONG + 7 },
      (_, n) => Math.round(first - 3 + n),
    ).every((i) =>
      c.xs[i] == undefined ||
      wallsNear(v, c.xs[i], c.zs[i]).every((w) =>
        Math.hypot(w.x - c.xs[i], w.z - c.zs[i]) >= w.r + 0.6
      )
    )
    if (look == 'root' && !open) continue
    if (
      bays.flatMap((b) => b.feet).filter(Boolean).length >= bays.length * 1.5
    ) {
      return bays
    }
  }
  return []
}

type Bore = 'stone' | 'lava' | 'root' | 'ice'
// How high a vault's walls stand and how far its roof rises over them, in metres.
let BORES: Record<Bore, { wall: number; rise: number }> = {
  stone: { wall: 3, rise: 2.4 },
  lava: { wall: 1.6, rise: 3.8 },
  root: { wall: 2, rise: 3.5 },
  ice: { wall: 1.8, rise: 3.7 },
}
let BARK = [0x5b4030, 0x6b4a35, 0x4a3527]

// A vault over a road: a quarry gallery of cut blocks on timber frames, an old
// lava tube hung with glass, a hall of bark and moss between great roots, or a
// cave of ice. Its walls go down to the ground on either side, or into the bank.
let vaultOver = (
  v: Vale,
  id: string,
  c: Course,
  from: number,
  look: Bore,
): Mark[] => {
  let bays = vaultAt(v, c, from, look)
  if (!bays.length) return []
  let r = stream(hashOf(id)), { rib, cover, hang } = PAINT[look]
  let hard: Bit[] = [], lush: Bit[] = []
  let tint = (hexes: number[]) => hexes[Math.floor(r() * hexes.length)]
  let { wall, rise } = BORES[look]
  for (let [n, { x, z, y, way, feet }] of bays.entries()) {
    let [ax, az] = [-Math.sin(way), Math.cos(way)]
    let turn = Math.atan2(-Math.cos(way), -Math.sin(way))
    let mouth = n == 0 || n == bays.length - 1
    // A great root arches over every third bay.
    let ribbed = mouth || look == 'root' && n % 3 == 0
    let spot = (u: number, h: number): Vec => [x + ax * u, y + h, z + az * u]
    let slab = (
      [u, h]: number[],
      [tu, th]: number[],
      thick: number,
      deep: number,
      hex: number,
    ): Bit => ({
      at: spot((u + tu) / 2, (h + th) / 2),
      size: [Math.hypot(tu - u, th - h) * 1.1, thick, deep],
      turn: [0, turn, Math.atan2(th - h, tu - u)],
      hex,
    })
    let out = mouth ? 0.35 : r() * 0.25, parts = 8
    let ring = Array.from({ length: parts + 1 }, (_, k) => {
      let a = Math.PI * k / parts
      return [(HALF + out) * Math.cos(a), wall + (rise + out) * Math.sin(a)]
    })
    for (let k = 0; k < parts; k++) {
      // Light falls through where a block is gone, and over a fallen wall.
      let side = k < parts / 2 ? 1 : 0
      if (!feet[side] && (k < 2 || k >= parts - 2)) continue
      if (!mouth && r() < 0.1) continue
      hard.push(slab(
        ring[k],
        ring[k + 1],
        ribbed ? 1.1 : 0.7 + r() * 0.4,
        BAY * (1.1 + r() * 0.2),
        ribbed ? rib : tint(cover),
      ))
    }
    for (let side of [0, 1]) {
      if (!feet[side]) continue
      let u = (side ? 1 : -1) * (HALF + out)
      let low = v.rise(x + ax * u, z + az * u) - y - 0.5
      let rows = Math.max(1, Math.round((wall - low) / 1.2))
      for (let k = 0; k < rows; k++) {
        let high = (wall - low) / rows
        hard.push({
          at: spot(u + r() * 0.16 - 0.08, low + high * (k + 0.5)),
          size: [ribbed ? 1.2 : 0.85 + r() * 0.3, high * 1.04, BAY * 1.14],
          turn: [0, turn, 0],
          hex: ribbed ? rib : tint(look == 'root' ? BARK : cover),
        })
      }
    }
    if (look == 'stone' && n % 3 == 1 && feet[0] && feet[1]) {
      for (let u of [-2.9, 2.9]) {
        let low = v.rise(x + ax * u, z + az * u) - y - 0.3
        hard.push(slab([u, low], [u, 3.7], 0.3, 0.3, 0x6b4a2e))
      }
      hard.push(slab([-3.3, 3.8], [3.3, 3.8], 0.34, 0.34, 0x7a5636))
    }
    if (n % 4 == 2) {
      hard.push(...lantern(spot(0, 3.3)))
      hard.push(slab([0, 3.7], [0, wall + rise], 0.07, 0.07, 0x4b3a2a))
    }
    for (let k = 0; k < 3; k++) {
      let u = (r() - 0.5) * 5, long = 0.3 + r() * 0.9
      let roof = wall + rise * Math.sqrt(1 - (u / HALF) ** 2) - 0.3
      lush.push({
        at: spot(u, roof - long / 2),
        size: [0.15, long, 0.15],
        turn: [0, r() * 3, 0],
        hex: tint(hang),
        bend: look == 'lava' || look == 'ice' ? 0 : 0.05,
      })
    }
  }
  let { x, y, z } = bays[bays.length >> 1]
  return [{ id, at: [x, y, z], top: y + wall + rise + 1, hard, lush }]
}

// Which way each road leaves a meeting of roads, in radians, in order.
let waysOut = (land: string, [x, z]: Spot) =>
  roadsOf(land).map(({ from, c }) => {
    let i = Math.min(8, c.xs.length - 1)
    let j = from == land ? i : c.xs.length - 1 - i
    return Math.atan2(c.zs[j] - z, c.xs[j] - x)
  }).sort((a, b) => a - b)

let TURN = Math.PI * 2
let gapsOf = (ways: number[]) =>
  ways.map((a, i) => ({
    a,
    wide: ((ways[(i + 1) % ways.length] - a) % TURN + TURN) % TURN || TURN,
  }))

// Posts between the roads, one in a narrow gap and more in a wide one, each
// nudged to where it stands clear, or left out.
let postsOf = (v: Vale, [x, z]: Spot, ways: number[]): number[][] =>
  gapsOf(ways).flatMap(({ a, wide }) => {
    let n = Math.min(4, Math.floor(wide / 0.95))
    return Array.from({ length: n }, (_, i) => a + wide * (i + 1) / (n + 1))
  }).flatMap((a) => {
    for (let far of [6.4, 7.2, 5.6, 8]) {
      for (let by of [0, 0.12, -0.12, 0.24, -0.24]) {
        let px = x + Math.cos(a + by) * far, pz = z + Math.sin(a + by) * far
        if (free(v, px, pz, 0.4)) return [[a + by, far, px, pz]]
      }
    }
    return []
  })

// A roof over a meeting of roads: ribs from the posts to a crown, and what
// covers them, high enough over every road to walk and see out beneath.
let CROWN = 7, EAVE = 4.2
let roofPosts = (v: Vale, land: string, at: Spot) =>
  postsOf(v, at, waysOut(land, at))

let roofOver = (v: Vale, id: string, land: string): Mark[] => {
  let at = arriveOf(land), [x, z] = at, y = v.rise(x, z)
  let r = stream(hashOf(id))
  let on = STOPS.get(land)
  let look = on?.stop.roof ?? on?.circuit.roof ??
    ROOFS[levelOf(land)?.source ?? land] ?? 'root'
  let { rib, cover, hang } = PAINT[look]
  let posts = roofPosts(v, land, at)
  if (posts.length < 3) return []
  let tint = (hexes: number[]) => hexes[Math.floor(r() * hexes.length)]
  // Over the ground everywhere, wherever the land rises toward an edge.
  let over = (px: number, pz: number, t: number) =>
    Math.max(y + lerp(CROWN, EAVE, t * t), v.rise(px, pz) + 3.4)
  let hard: Bit[] = [], lush: Bit[] = []
  for (let [, far, px, pz] of posts) {
    let foot: Vec = [px, v.rise(px, pz) - 0.5, pz]
    let was = foot
    for (let i = 1; i <= 9; i++) {
      // Up the post, then in along the roof.
      let t = i <= 3 ? 1 : 1 - (i - 3) / 6
      let qx = lerp(x, px, t), qz = lerp(z, pz, t)
      let top = over(qx, qz, t * far / 6.4)
      let to: Vec = [qx, i < 3 ? lerp(foot[1], top, i / 3) : top, qz]
      hard.push(beam(was, to, look == 'sail' ? 0.24 : 0.5 - i * 0.025, rib))
      was = to
    }
  }
  let ring = [...posts].sort((a, b) => a[0] - b[0])
  let sides = ring.flatMap((p, i) => {
    let q = ring[(i + 1) % ring.length]
    let wide = ((q[0] - p[0]) % TURN + TURN) % TURN
    // A side too open to span is left as a view.
    return wide < 2.2 ? [{ a: p[0], wide, p: p[1], q: q[1] }] : []
  })
  for (let [n, side] of sides.entries()) {
    let stripe = cover[n % 2]
    for (let k = 1; k <= 6; k++) {
      let t = k / 6 - 0.06
      let across = Math.max(1, Math.round(side.wide * t * 6.4 / 0.95))
      for (let i = 0; i < across; i++) {
        let f = (i + 0.5) / across
        // Roots and ice leave gaps for the light.
        if (look != 'sail' && r() < 0.24) continue
        let far = lerp(side.p, side.q, f) * t, a = side.a + side.wide * f
        let px = x + Math.cos(a) * far, pz = z + Math.sin(a) * far
        let sag = look == 'sail' ? 0.45 * Math.sin(Math.PI * f) * t : 0
        let py = over(px, pz, t) + (look == 'sail' ? 0.1 : r() * 0.3) - sag
        hard.push({
          at: [px, py, pz],
          size: look == 'sail'
            ? [1.24, 0.07, side.wide * far / across * 1.12]
            : [1.2 + r() * 0.5, look == 'ice' ? 0.2 : 0.34, 1.15 + r() * 0.5],
          turn: [0, -a, -Math.atan(2 * t * (CROWN - EAVE) / 6.4)],
          hex: look == 'sail' ? stripe : tint(cover),
        })
        // What hangs stays over a hero's head.
        let room = py - v.rise(px, pz) - 2.7
        if (room < 0.4 || r() > (look == 'sail' ? 0.12 : 0.55)) continue
        let long = Math.min(room, 0.4 + r() * 1.3)
        lush.push({
          at: [px + r() - 0.5, py - long / 2, pz + r() - 0.5],
          size: look == 'ice'
            ? [0.13, long, 0.13]
            : [look == 'sail' ? 0.34 : 0.2, long, 0.08],
          turn: [0, r() * 3, 0],
          hex: tint(hang),
          bend: look == 'ice' ? 0 : 0.05,
        })
      }
    }
  }
  hard.push(...lantern([x, over(x, z, 0) - 1.6, z]))
  hard.push({
    at: [x, over(x, z, 0) - 0.7, z],
    size: [0.07, 1.4, 0.07],
    hex: 0x4b3a2a,
  })
  return [{ id, at: [x, y, z], top: y + CROWN + 0.5, hard, lush }]
}

// An open meeting of roads: a pair of low stones beside each way out, the
// lantern on one of each pair, and nothing overhead.
let stonesAt = (v: Vale, id: string, land: string): Mark[] => {
  let at = arriveOf(land), [x, z] = at, y = v.rise(x, z)
  let r = stream(hashOf(id)), hard: Bit[] = [], lush: Bit[] = []
  for (let a of waysOut(land, at)) {
    for (let side of [-1, 1]) {
      let px = x + Math.cos(a) * 8 - Math.sin(a) * side * 2.9
      let pz = z + Math.sin(a) * 8 + Math.cos(a) * side * 2.9
      let tall = side < 0 ? 1.9 : 1.2
      if (!free(v, px, pz, 0.4)) continue
      let foot = v.rise(px, pz)
      let turn = r() * 0.5 - a
      for (let i = 0; i < 3; i++) {
        let w = 0.95 - i * 0.16, h = tall / 3
        hard.push({
          at: [px, foot + h * (i + 0.5) - 0.15, pz],
          size: [w, h * 1.02 + 0.1, w * 0.8],
          turn: [0, turn + r() * 0.16, 0],
          hex: [STONE, 0x7c8690, 0x606a74][i],
        })
      }
      if (side < 0) hard.push(...lantern([px, foot + tall + 0.05, pz]))
      lush.push(
        ...tuft(r, [px, foot + 0.05, pz + 0.6], 0.3, [0x5f7f2c, 0x7d9a38], 5),
      )
    }
  }
  return hard.length ? [{ id, at: [x, y, z], top: y + 2.4, hard, lush }] : []
}

// Where a landmark may stand, found without looking at the ground there, and
// how to build it.
type Site = { at: Spot; reach: number; make: (v: Vale) => Mark[] }

// How far along its road an arch may move to find clear footing, in metres.
let SLIDE = 20
let archSite = (id: string, c: Course, i: number): Site => ({
  at: [c.xs[i], c.zs[i]],
  reach: SLIDE + REACH,
  make: (v) => archOver(v, id, c, i),
})

let nearest = (c: Course, [x, z]: Spot) => {
  let far = (i: number) => Math.hypot(c.xs[i] - x, c.zs[i] - z)
  let best = 0
  for (let i = 1; i < c.xs.length; i++) if (far(i) < far(best)) best = i
  return best
}

let crossroadKind = (land: string) => {
  const kind = STOPS.get(land)?.kind, lv = kind && levelOf(land)
  return lv && !isA(lv.places[lv.arrive].kind, 'village') ? kind : undefined
}

// The vaults of a stop roofed in stone or lava, or that itself asks for root or
// ice (a land's own ice is a roof on posts): along the road out of it, and
// along the road in as well where its circuit's landmark is.
let vaultsOf = (land: string) => {
  let on = STOPS.get(land)
  let own = on?.stop.roof, look = own ?? on?.circuit.roof
  if (on?.kind != 'roof') return []
  if (
    look != 'stone' && look != 'lava' &&
    (look != own || (look != 'root' && look != 'ice'))
  ) return []
  let { circuit: { id, loop, landmark }, stop } = on, i = loop.indexOf(stop)
  let to = landmark?.stop == stop.id ? [i + 1, i - 1] : [i + 1]
  return to.flatMap((j) => {
    let road = loop[j] && bellsLeg(stop, loop[j])?.road
    if (!road) return []
    let from = road.from == land ? 22 : road.c.xs.length - 23
    return [{ id: `${id}/${land}/${loop[j].id}`, c: road.c, from, look }]
  })
}

/** The same roof site drawn by the scenery, tested only for a visible point. */
export const chartShelter = (
  v: Vale,
  land: string,
  show: (at: Spot) => boolean,
) => {
  if (crossroadKind(land) != 'roof') return undefined
  const [vault] = vaultsOf(land)
  if (vault) {
    const { c, from, look } = vault
    if (!show([c.xs[from], c.zs[from]])) return undefined
    const bays = vaultAt(v, c, from, look), mid = bays[bays.length >> 1]
    return mid && show([mid.x, mid.z]) ? [mid.x, mid.z] as Spot : undefined
  }
  const at = arriveOf(land)
  return show(at) && roofPosts(v, land, at).length >= 3 ? at : undefined
}

let sitesOf = (land: string): Site[] => {
  if (land == CUED) {
    return cues.flatMap((cue) => {
      let found = bellsCue(cue)
      if (!found) return []
      let { c } = found.road
      return [archSite(cue.id, c, nearest(c, found.at))]
    })
  }
  let kind = crossroadKind(land)
  if (!kind) return []
  let { circuit, stop } = STOPS.get(land)!
  let id = `${circuit.id}/${land}`
  if (kind != 'arch') {
    let vaults = vaultsOf(land)
    let make = kind == 'roof' && !vaults.length ? roofOver : stonesAt
    return [
      ...vaults.map(({ id, c, from, look }): Site => ({
        at: [c.xs[from], c.zs[from]],
        reach: SLIDE + REACH,
        make: (v) => vaultOver(v, id, c, from, look),
      })),
      {
        at: arriveOf(land),
        reach: REACH,
        make: (v) => make(v, id, land),
      },
    ]
  }
  let { loop } = circuit, i = loop.indexOf(stop)
  let road = bellsLeg(loop[i - 1], loop[i])?.road
  if (!road) return []
  let n = road.c.xs.length
  return [archSite(id, road.c, road.from == land ? 24 : n - 25)]
}

// How far from the middle of its crossroads a roof still covers a hero.
let UNDER = 8
/** How far a shelter reaches from anyone under it, in metres, and how high over
 * their feet its roof and what hangs from it begin. */
export let SHELTER = { wide: 18, high: 2.6 }

/** A box of air, `lo` to `hi` in metres. */
export type Air = { lo: Vec; hi: Vec }

// A vault's roof in three boxes along its road, each from over the lowest floor
// beneath it. One flat box would leave the low end of a steep vault hanging.
let roofAir = (bays: Vault[]): Air[] => {
  let [a, b] = [bays[0], bays[bays.length - 1]]
  let [dx, dz] = [Math.abs(b.x - a.x), Math.abs(b.z - a.z)]
  let on = dx > dz ? 'x' as const : 'z' as const
  let from = Math.min(a[on], b[on]), third = Math.max(dx, dz) / 3
  // A block reaches this far along the axis from the bay it belongs to.
  let past = BAY + (HALF + 1) * Math.min(dx, dz) / Math.hypot(dx, dz)
  let mid = bays[bays.length >> 1], out = LONG / 2 + 3
  let top = Math.max(...bays.map((b) => b.y)) + 32
  return [0, 1, 2].map((n) => {
    let lo = from + n * third, hi = lo + third
    let floor = Math.min(
      ...bays.filter((b) => b[on] > lo - past && b[on] < hi + past)
        .map((b) => b.y),
    )
    if (n == 0) lo -= past + 1
    if (n == 2) hi += past + 1
    let y = floor + SHELTER.high
    return on == 'x'
      ? { lo: [lo, y, mid.z - out], hi: [hi, top, mid.z + out] }
      : { lo: [mid.x - out, y, lo], hi: [mid.x + out, top, hi] }
  })
}

/** The air a roof or a vault over (x, z) fills, so the page can clear it from
 * above a hero; none in the open. */
export let shelterOver = (v: Vale, x: number, z: number): Air[] => {
  if (!v.world) return []
  for (let land of levelsNear(x, z, SLIDE + REACH)) {
    if (crossroadKind(land) != 'roof') continue
    let vaults = vaultsOf(land)
    if (!vaults.length) {
      let [ax, az] = arriveOf(land)
      if (Math.hypot(ax - x, az - z) >= UNDER) continue
      let y = v.rise(x, z), { wide, high } = SHELTER
      return [{
        lo: [x - wide, y + high, z - wide],
        hi: [x + wide, y + 32, z + wide],
      }]
    }
    for (let { c, from, look } of vaults) {
      if (Math.hypot(c.xs[from] - x, c.zs[from] - z) >= SLIDE + REACH) continue
      let bays = vaultAt(v, c, from, look)
      if (bays.some((b) => Math.hypot(b.x - x, b.z - z) < HALF)) {
        return roofAir(bays)
      }
    }
  }
  return []
}

/** Whether a roof or a vault stands over (x, z). */
export let underShelter = (v: Vale, x: number, z: number): boolean =>
  shelterOver(v, x, z).length > 0

/** The landmarks standing in a land. */
export let marksOf = (v: Vale, land: string): Mark[] =>
  sitesOf(land).flatMap((s) => s.make(v))

let meets = ({ at: [x, z], reach }: Site, ci: number, ck: number) =>
  x + reach > ci * CHUNK && x - reach < (ci + 1) * CHUNK &&
  z + reach > ck * CHUNK && z - reach < (ck + 1) * CHUNK
let sitesIn = (ci: number, ck: number): Site[] =>
  levelsNear(
    (ci + 0.5) * CHUNK,
    (ck + 0.5) * CHUNK,
    CHUNK + SLIDE + REACH,
  ).flatMap(sitesOf).filter((s) => meets(s, ci, ck))

/** The blocks of every landmark that stand in chunk (ci, ck): the `lush` ones
 * only when asked for. */
export let waysideIn = (
  v: Vale,
  ci: number,
  ck: number,
  lush: boolean,
): { hard: Bit[]; lush: Bit[] } => {
  let here = ({ at: [x, , z] }: Bit) =>
    Math.floor(x / CHUNK) == ci && Math.floor(z / CHUNK) == ck
  let marks = v.world ? sitesIn(ci, ck).flatMap((s) => s.make(v)) : []
  return {
    hard: marks.flatMap((m) => m.hard).filter(here),
    lush: lush ? marks.flatMap((m) => m.lush).filter(here) : [],
  }
}

/** The blocks of every landmark that reaches the square `side` metres on a
 * side from (x, z), whole, so a chart shows what leans in over its edge. */
export let waysideOver = (
  v: Vale,
  [x, z, side]: [number, number, number],
): Bit[] =>
  levelsNear(x + side / 2, z + side / 2, side + SLIDE + REACH)
    .flatMap(sitesOf)
    .filter(({ at, reach }) =>
      at[0] + reach > x && at[0] - reach < x + side &&
      at[1] + reach > z && at[1] - reach < z + side
    )
    .flatMap((s) => s.make(v))
    .flatMap((m) => [...m.hard, ...m.lush])

/** A design's reach, widened so that a landmark is drawn again whole: a change
 * under one of its chunks may move the blocks in the others. */
export let wholly = (affects: Affects): Affects => (ci, ck, regions) =>
  affects(ci, ck, regions) ||
  sitesIn(ci, ck).some(({ at: [x, z], reach }) => {
    let r = reach + CHUNK
    for (let k = chunkOf(z - r); k <= chunkOf(z + r); k++) {
      for (let i = chunkOf(x - r); i <= chunkOf(x + r); i++) {
        if (affects(i, k)) return true
      }
    }
    return false
  })
