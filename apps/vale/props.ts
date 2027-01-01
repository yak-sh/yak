// What stands on the ground: trees, rocks, flowers, what each land grows and
// builds, the village, its buildings (buildings.ts), and the signpost at the
// head of each road. Each kind is a row in its land's file under props/: a
// small voxel model built by hand out of balls and boxes, and what a walker
// makes of it. A model is meshed once per shape, turn and detail, then copied
// wherever a level places one (terrain.ts `props`). Its authored shape is
// measured for collision (`bulk`) at every visible detail.
import { BUILDINGS, useBuildings } from './buildings.ts'
import { type Glow, type Raised, spin, spun } from './buildings/kit.ts'
import { light } from '@yaks/voxel/light'
import { fineCasements } from './buildings/willow.ts'
import type { Bundle } from './net.ts'
import {
  blob,
  type Out,
  out,
  type Profile,
  profileOf,
  unkey,
} from '@yaks/voxel/mesh'
import { memos } from './memos.ts'
import { COAST } from './props/coast.ts'
import { DEEP } from './props/deep.ts'
import { FIRE } from './props/fire.ts'
import { FROST } from './props/frost.ts'
import { HILLS } from './props/hills.ts'
import { type Kind, type Model, refine } from './props/kit.ts'
import { LANDMARKS } from './props/landmarks.ts'
import { MARSH } from './props/marsh.ts'
import { SANDS } from './props/sands.ts'
import { VALE } from './props/vale.ts'
import { VILLAGE } from './props/village.ts'

export type { Kind }

/** Every kind of prop, by its name. */
let natural: Record<string, Kind> = {
  ...VILLAGE,
  ...VALE,
  ...COAST,
  ...MARSH,
  ...HILLS,
  ...LANDMARKS,
  ...SANDS,
  ...DEEP,
  ...FROST,
  ...FIRE,
}

export let KINDS: Record<string, Kind> = natural

/** Install the current building shapes beside the natural props. */
export let useBuildingKinds = (rows: Bundle[], changed?: Set<string>) => {
  useBuildings(rows, changed)
  KINDS = { ...natural, ...BUILDINGS }
  memos.profile.drop(changed && ((look) => changed.has(look.split('.')[0])))
  for (let cache of [made, meshed]) {
    if (!changed) cache.clear()
    else {for (let key of cache.keys()) {
        if (changed.has(key.split('.')[0])) cache.delete(key)
      }}
  }
}

/** Half the ground a placed kind takes, after a quarter turn. */
export let halfOf = (kind: string, turn = 0): [number, number] => {
  let { span, girth, row = 0, foot = 0 } = KINDS[kind]
  return span
    ? turn & 1 ? [span[1] / 2, span[0] / 2] : [span[0] / 2, span[1] / 2]
    : girth
    ? [row + girth / 2, girth / 2]
    : [foot, foot]
}

// Which of its kind's shapes a prop is, as `kind:shape`, the seed that shape
// is made from, and the shape, built once.
let shapeOf = (kind: string, seed: number) => {
  let k = KINDS[kind]
  let n = k.shapes ? seed % k.shapes : seed
  let id = `${kind}:${n}`, salt = n * 7919 + 17
  return {
    id,
    salt,
    shape: () => {
      let got = made.get(id)
      if (!got) made.set(id, got = k.make(salt))
      return got
    },
  }
}
let made = new Map<string, Model>()

// Only the finest setting adds geometry. The visible cell follows every
// setting, while the authored outline keeps placement and collision stable.
let cellOf = (kind: string, m: Model, voxel: number) =>
  KINDS[kind].detail && Number.isFinite(voxel) ? voxel : m.size
let edgeOf = (m: Model, cell: number) =>
  cell == 0.125 && m.size > cell ? m.size / 2 : m.size

let meshed = new Map<string, Out>()

/** The same model wherever its kind, shape, turn and detail are drawn. */
export let modelKey = (
  kind: string,
  seed: number,
  turn = 0,
  near = true,
  voxel = Infinity,
  willow = false,
) => {
  let s = shapeOf(kind, seed)
  let cell = KINDS[kind].detail ? cellOf(kind, s.shape(), voxel) : null
  return `${s.id}:${((turn % 4) + 4) % 4}${
    KINDS[kind].raise ? `:${near}${willow ? ':willow' : ''}` : ''
  }${cell != null ? `:${cell}` : ''}`
}

// Mesh once for drawing, or briefly to measure where its faces lie.
let makeModel = (
  kind: string,
  seed: number,
  turn: number,
  near: boolean,
  voxel: number,
  willow = false,
) => {
  let { shape } = shapeOf(kind, seed)
  let base = shape()
  let cell = cellOf(kind, base, voxel)
  let m = KINDS[kind].detail ? refine(base, edgeOf(base, cell)) : base
  let { vox, size, at = [-size / 2, 0, -size / 2] } = m
  let raised = KINDS[kind].raise ? raisedOf(kind, seed) : null
  if (raised && !near) vox = raised.shell
  if (
    raised && willow &&
    (raised.awningCells.length ||
      (fineCasements() && raised.shutterCells.length))
  ) {
    vox = new Map(vox)
    for (const cell of raised.awningCells) vox.delete(cell)
    if (fineCasements()) {
      for (const cell of raised.shutterCells) vox.delete(cell)
    }
  }
  let o = blob(
    out(),
    spun(vox, turn, 1 + (at[0] + at[2]) / size),
    size,
    at,
    0.22,
    cell,
  )
  if (raised?.glows.length) {
    let glows = raised.glows.map((g): Glow => {
      let [x, z] = spin(g.at[0], g.at[2], turn)
      return { ...g, at: [x, g.at[1], z] }
    })
    light(o, glows)
  }
  return o
}

/** A prop's triangles, placed with the middle of its base at the origin and
 * turned `turn` quarter turns (a building faces its square). Buildings draw
 * their interiors only at the nearest detail. */
export let model = (
  kind: string,
  seed: number,
  turn = 0,
  near = true,
  voxel = Infinity,
  willow = false,
): Out => {
  let look = modelKey(kind, seed, turn, near, voxel, willow)
  let o = meshed.get(look)
  if (!o) meshed.set(look, o = makeModel(kind, seed, turn, near, voxel, willow))
  return o
}

/** A model's face planes for spacing, without retaining its triangles. */
export let modelProfile = (
  kind: string,
  seed: number,
  turn = 0,
  near = true,
  voxel = Infinity,
): Profile => {
  let look = modelKey(kind, seed, turn, near, voxel)
  return memos.profile.get(look) ?? memos.profile.put(
    look,
    profileOf(meshed.get(look) ?? makeModel(kind, seed, turn, near, voxel)),
  )
}

/** A building's shape, raised (buildings.ts), for a prop of its kind; or
 * null for a prop that is not a building. */
export let raisedOf = (kind: string, seed: number): Raised | null => {
  let raise = KINDS[kind].raise
  return raise ? raise(shapeOf(kind, seed).salt) : null
}

/** The voxels a prop is made of. */
export let shaped = (kind: string, seed: number): Model =>
  shapeOf(kind, seed).shape()

let measured = new Map<string, { r: number; tall: number }>()

/** How much room a prop's model takes, in metres: the radius of the circle
 * its voxels stand in, and how tall it stands.
 *
 * ```ts
 * import { assert } from '@std/assert'
 * let { r, tall } = bulk('rock', 3)
 * assert(r > 0.5 && r < 2.5 && tall >= 1 && tall <= 1.5)
 * ```
 */
export let bulk = (kind: string, seed: number) => {
  let { id, shape } = shapeOf(kind, seed)
  let got = measured.get(id)
  if (got) return got
  let { vox, size } = shape()
  let r = 0, tall = 0
  for (let k of vox.keys()) {
    let [x, y, z] = unkey(k)
    r = Math.max(r, Math.hypot(x, z) * size + size / 2)
    tall = Math.max(tall, (y + 1) * size)
  }
  measured.set(id, got = { r, tall })
  return got
}
