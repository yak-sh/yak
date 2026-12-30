import { type Bit, foxglove, reeds, toadstool } from '@yaks/voxel/bits'
import { stream } from '@yaks/game'
// What a chunk of the world draws: the ground and non-building props are
// meshed and packed, with a foundation of stone under each structure. Its
// buildings are placements of shared shapes (world.ts). Flowers and grass
// are drawn only near the player. A worker runs this without three.js, and
// the page turns each packed chunk into meshes and keeps its ground.
import { type Patch, patchOf } from '@yaks/voxel/ground'
import { skin } from './ground.ts'
import { groundMesh } from '@yaks/voxel/surface'
import { cuboids } from '@yaks/voxel/boxes'
import { out, pack, type Packed, place, type Vec } from '@yaks/voxel/mesh'
import { KINDS, model } from './props.ts'
import { type Natural, naturalAt } from './nature.ts'
import { off, propAt, spacer, step, type Stood, thingAt } from './stand.ts'
import { CHUNK, decor, foundation, standAt, type Vale } from './terrain.ts'
import { waysideIn } from './wayside.ts'

/** A chunk, `ci` across and `ck` down: what casts shadows, and its small
 * things, or null when it has none or none were asked for; and its ground,
 * as grown. */
export type Chunk = {
  ci: number
  ck: number
  grass?: Bit[]
  /** the road's landmarks, where they stand in this chunk (wayside.ts) */
  wayside?: { hard: Bit[]; lush: Bit[] }
  solid: Packed
  roof: Packed | null
  small: Packed | null
  buildings: { kind: string; seed: number; turn: number; at: Vec }[]
  natural?: Natural[]
  stood?: Stood[]
  patch: Patch
}

// The stone a structure's foundation is laid in.
let FOUND = 0x8e8b82

/** Chunk (ci, ck) of vale `v`, grown and meshed about its north-west corner:
 * its small things too when `small` asks for them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { vale } from './terrain.ts'
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * let c = chunk(vale(1), 4, 4, true)
 * // Every corner lies within the chunk's square, give or take a prop's reach.
 * let xs = [...c.solid.pos].filter((_, i) => i % 3 == 0)
 * assertEquals(Math.min(...xs) > -4 && Math.max(...xs) < 20, true)
 * assertEquals(chunk(vale(1), 4, 4, false).small, null)
 * ```
 */
export let chunk = (
  v: Vale,
  ci: number,
  ck: number,
  small: boolean,
  fine = false,
): Chunk => {
  let grass: Bit[] = []
  let ox = ci * CHUNK, oz = ck * CHUNK
  let patch = patchOf(v, ci, ck)
  let roof = out()
  let solid = groundMesh(patch, skin, out(), roof)
  let bits = out()
  let buildings: Chunk['buildings'] = []
  let props = v.plant(ci, ck)
  let stood: Stood[] = props.map((prop) => ({ prop, step: step(v, prop) }))
  let steps = new Map(stood.map(({ prop, step }) => [prop, step]))
  let natural: Natural[] = []
  let smallSpace = small ? spacer(v.voxel) : null
  for (let p of small ? [...props, ...decor(patch)] : props) {
    if (p.natural) {
      let at = steps.get(p)!
      smallSpace?.add(propAt(v, p), at)
      natural.push(naturalAt(v, p))
      continue
    }
    let kind = KINDS[p.kind], tiny = kind.small
    if (tiny && !small) continue
    let y = standAt(v, p)
    if (
      fine && tiny &&
      [
        'tuft',
        'reed',
        'goldreed',
        'flower',
        'bluebell',
        'heather',
        'rimeheather',
        'marram',
        'mushroom',
        'cottongrass',
        'fern',
        'bracken',
      ].includes(p.kind)
    ) {
      let r = stream(p.seed), at: Vec = [p.x, y, p.z]
      let j = Math.floor((p.x - ox) / v.voxel) +
        Math.floor((p.z - oz) / v.voxel) * (patch.n - 2)
      let leaf =
        skin.paint(patch.regions[patch.region[j]]).tops[patch.top[j]] ??
          0x6b983a
      let flower: Record<string, number[]> = {
        flower: [0xffb5ac, 0xffda59, 0xff7359],
        bluebell: [0x818fee],
        heather: [0xba77ba],
        rimeheather: [0xe6bcf0],
      }
      if (p.kind == 'mushroom') grass.push(...toadstool(r, at, .55 + r() * .4))
      else if (flower[p.kind]) {
        grass.push(...foxglove(r, at, flower[p.kind], [0x4b883d, leaf]))
      } else {grass.push(
          ...reeds(
            r,
            at,
            p.kind.endsWith('reed') ? 1.1 : .22 + r() * .26,
            p.kind == 'goldreed'
              ? 0xe1af56
              : p.kind == 'reed'
              ? 0x69944c
              : leaf,
            7,
          ),
        )}
      continue
    }
    let mesh = tiny ? model(p.kind, p.seed, p.turn, small, v.voxel) : null
    let n = tiny
      ? smallSpace!(thingAt([p.x, y, p.z], [mesh!], v.voxel))
      : steps.get(p) ?? step(v, p)
    if (!tiny) smallSpace?.add(propAt(v, p), n)
    let [dx, dy, dz] = off(n)
    if (kind.raise) {
      buildings.push({
        kind: p.kind,
        seed: p.seed,
        turn: p.turn ?? 0,
        at: [p.x + dx, y + dy, p.z + dz],
      })
    } else {
      place(
        tiny ? bits : solid,
        mesh ?? model(p.kind, p.seed, p.turn, small, v.voxel),
        [
          p.x - ox + dx,
          y + dy,
          p.z - oz + dz,
        ],
      )
    }
    let base = foundation(v, p)
    if (base) {
      let [[x, y, z], size] = base
      cuboids(
        solid,
        [[[x - ox + dx, y + dy, z - oz + dz], size, FOUND]],
        0.25,
        0.04,
      )
    }
  }
  return {
    ci,
    ck,
    grass,
    wayside: waysideIn(v, ci, ck, small),
    solid: pack(solid),
    roof: roof.idx.length ? pack(roof) : null,
    small: bits.idx.length ? pack(bits) : null,
    buildings,
    natural,
    stood,
    patch,
  }
}
