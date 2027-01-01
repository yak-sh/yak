// The road's landmarks leave every way, home and saved footing as it was, come
// out the same whichever chunk is grown first, follow a changed design, and
// are let go with the ground they stand on.
import * as THREE from 'three'
import { out, pack } from '@yaks/voxel/mesh'
import type { Bit } from '@yaks/voxel/bits'
import { seedBuildings } from './buildings_fixture.ts'
import type { Chunk } from './chunks.ts'
import { DROWNED_BELLS } from './levels/drowned-bells.ts'
import { resumed } from './teleport.ts'
import { chunkOf, flat, forget, groundAt, inside, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import { CIRCUITS } from './levels/circuits.ts'
import {
  chartShelter,
  CUED,
  marksOf,
  SHELTER,
  shelterOver,
  underShelter,
  waysideIn,
  wholly,
} from './wayside.ts'
import { bellsLeg } from './levels/drowned-bells.ts'
import { ROAD, roadsIn, toRoad } from './ways.ts'
import { world } from './world.ts'

// The hosted runner has no @yaks/testing, so its helpers are here.
let ok = (yes: unknown, why = 'expected a true value') => {
  if (!yes) throw new Error(why)
}
let equal = (got: unknown, want: unknown, why = '') =>
  ok(
    JSON.stringify(got) == JSON.stringify(want),
    `${why} ${JSON.stringify(got)} is not ${JSON.stringify(want)}`,
  )

seedThemes()
seedBuildings()
let v = vale()
let { loop, branches } = DROWNED_BELLS
let lands = [
  ...new Set([...loop, ...branches.flatMap((b) => b.via)]
    .map((s) => s.land)),
]
let marks = lands.flatMap((land) => marksOf(v, land))
let [near] = marksOf(v, CUED)
let foot = ({ at, size }: Bit) => at[1] - size[1] / 2
let sum = (bits: Bit[]) => bits.map((b) => JSON.stringify(b)).sort()

Deno.test('every land of the circuit past the two villages has a landmark', () =>
  equal(marks.length, lands.length - 1))

Deno.test('a hero walks under or past every landmark on every road', () => {
  for (let m of marks) {
    for (let b of [...m.hard, ...m.lush]) {
      let [x, , z] = b.at
      if (toRoad(roadsIn(x, z, x, z, ROAD), x, z, ROAD) >= ROAD) continue
      let room = foot(b) - v.rise(x, z)
      ok(room > 2.2, `${m.id} hangs ${room} m over the road at ${x}, ${z}`)
    }
  }
})

Deno.test('no landmark stands in a building', () => {
  for (let m of marks) {
    for (let { at: [x, y, z] } of m.hard) {
      ok(!v.buildings(x, z, 0).length, `${m.id} at ${x}, ${y}, ${z}`)
    }
  }
})

Deno.test('the near arch shows from under the willow, between the homes', () => {
  let x = 126, z = 126, y = groundAt(v, x, z) + 3
  let open = near.hard.filter(({ at }) =>
    Array.from({ length: 280 }, (_, i) => (i + 1) / 282).every((t) =>
      !inside(v, x + (at[0] - x) * t, y + (at[1] - y) * t, z + (at[2] - z) * t)
    )
  )
  ok(open.length > near.hard.length / 2, `${open.length} blocks show`)
})

Deno.test('both ways along the first road pass the same arch', () => {
  let [a, b] = [loop[0], loop[1]]
  equal(bellsLeg(a, b)!.road, bellsLeg(b, a)!.road)
  let { xs, zs } = bellsLeg(a, b)!.road.c
  ok(xs.some((x, i) => Math.hypot(x - near.at[0], zs[i] - near.at[2]) < 0.1))
})

Deno.test('chunks grown in either order hold each landmark whole, once', () => {
  let pick = [near, marks.find((m) => m.id.endsWith('frontier_2_0'))!]
  for (let m of pick) {
    let cells = new Map([...m.hard, ...m.lush].map(({ at: [x, , z] }) => {
      let c = [chunkOf(x), chunkOf(z)]
      return [c.join(), c]
    }))
    let grow = (order: number[][]) =>
      order.flatMap(([ci, ck]) => {
        forget(v)
        let { hard, lush } = waysideIn(v, ci, ck, true)
        return [...hard, ...lush]
      })
    let all = [...cells.values()], whole = sum([...m.hard, ...m.lush])
    equal(sum(grow(all)), whole)
    equal(sum(grow(all.toReversed())), whole)
  }
})

Deno.test('a hero saved where a post or stone now stands comes back there', () => {
  for (let m of marks) {
    for (let b of m.hard) {
      let [x, , z] = b.at
      if (foot(b) > v.rise(x, z) + 0.2) continue
      let back = resumed(v, { x, z, yaw: 0 })
      equal([back?.x, back?.z], [x, z], m.id)
    }
  }
})

Deno.test('a change under one chunk of a landmark draws all of it again', () => {
  let [x, , z] = near.at, ci = chunkOf(x), ck = chunkOf(z)
  let stale = wholly((i, k) => i == ci && k == ck)
  for (let { at } of near.hard) ok(stale(chunkOf(at[0]), chunkOf(at[2])))
  equal(stale(ci + 12, ck), false)
})

Deno.test('landmarks and the far outline follow a redesign and are let go', async () => {
  let asks = 0, tall = 1, mid = 128
  let bit = (): Bit => ({
    at: [mid, 6, mid],
    size: [1, tall, 1],
    hex: 0x808080,
  })
  let w = world(flat(5), {
    capacity: 4,
    chunk: (ci, ck) =>
      Promise.resolve({
        ci,
        ck,
        solid: pack(out()),
        roof: null,
        small: null,
        buildings: [],
        wayside: {
          hard: ci == 8 && ck == 8 ? [bit()] : [],
          lush: [],
        },
        patch: { ...flat(5).grow(ci, ck) },
      } as Chunk),
    template: () => Promise.resolve(pack(out())),
    marks: () => {
      asks++
      return Promise.resolve([
        { id: 'a', at: [270, 6, mid], top: 9, hard: [bit()], lush: [] },
      ])
    },
  })
  let eye = new THREE.Vector3(mid, 8, mid)
  let look = () => w.see(eye, new THREE.Vector3(mid, 5, mid), 1.7)
  let blocks = () =>
    w.scene.children.filter((o): o is THREE.InstancedMesh =>
      o instanceof THREE.InstancedMesh && o.count == 1 && !!o.instanceColor
    )
  let far = () =>
    w.scene.children.filter((o): o is THREE.InstancedMesh =>
      o instanceof THREE.InstancedMesh && o.count == 1 && !o.instanceColor
    )
  let turn = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  await w.near()
  look()
  await turn()
  look()
  equal([blocks().length, far().length, asks], [1, 1, 1])
  ok(far()[0].visible)
  // It stands on the line to the arch, inside what the camera sees.
  let at = new THREE.Vector3(270, 6, mid).applyMatrix4(
    new THREE.Matrix4().compose(
      far()[0].position,
      far()[0].quaternion,
      far()[0].scale,
    ),
  )
  ok(at.distanceTo(eye) < w.fog.far)
  let old = blocks()[0], freed = 0
  old.geometry.addEventListener('dispose', () => freed++)
  tall = 3
  w.refresh()
  await w.near()
  await turn()
  look()
  await turn()
  equal([blocks().length, far().length, asks, freed], [1, 1, 2, 1])
  ok(blocks()[0] != old)
  w.focus.set(1000, 5, 1000)
  w.tick(0, 0)
  equal(blocks().length, 0)
  w.dispose()
  equal(far().length, 0)
})

Deno.test('a shelter clears from over a hero under it, and stands for one outside', () => {
  let lands = new Set(CIRCUITS.flatMap((c) => c.loop.map((s) => s.land)))
  let roofs = 0
  for (let land of lands) {
    let at = chartShelter(v, land, () => true)
    if (!at) continue
    roofs++
    let [x, z] = at, y = v.rise(x, z)
    ok(underShelter(v, x, z), `${land}: not under its own roof`)
    // All of the roof is near enough to be cleared with it.
    let over = marksOf(v, land).filter((m) =>
      Math.hypot(m.at[0] - x, m.at[2] - z) < 2
    ).flatMap((m) => m.hard).filter((b) => b.at[1] > y + SHELTER.high)
    ok(over.length > 10, `${land}: no roof`)
    ok(
      over.every((b) =>
        Math.abs(b.at[0] - x) < SHELTER.wide &&
        Math.abs(b.at[2] - z) < SHELTER.wide
      ),
      `${land}: part of the roof stays`,
    )
    for (let [dx, dz] of [[60, 0], [0, 60], [-60, 0], [0, -60]]) {
      ok(!underShelter(v, x + dx, z + dz), `${land}: cleared from afar`)
    }
  }
  ok(roofs > 20, `only ${roofs} shelters`)
})

Deno.test('a vault on a steep road leaves nothing hanging over a hero inside it', () => {
  let lands = new Set(CIRCUITS.flatMap((c) => c.loop.map((s) => s.land)))
  let vaults = 0
  for (let m of [...lands].flatMap((land) => marksOf(v, land))) {
    let [x, , z] = m.at, air = shelterOver(v, x, z)
    if (air.length != 3) continue
    vaults++
    for (let { at, size } of [...m.hard, ...m.lush]) {
      // What hangs clear over the ground goes, at its own place on the slope.
      if (at[1] - size[1] / 2 < v.rise(at[0], at[2]) + 3) continue
      if (
        toRoad(roadsIn(at[0], at[2], at[0], at[2], ROAD), at[0], at[2], ROAD) >=
          ROAD
      ) continue
      ok(
        air.some(({ lo, hi }) =>
          at.every((n, i) => n >= lo[i] && n <= hi[i]) &&
          at[1] - size[1] / 2 >= lo[1]
        ),
        `${m.id} leaves a block at ${at}`,
      )
    }
  }
  ok(vaults > 15, `only ${vaults} vaults`)
})
