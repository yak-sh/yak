import { Scene } from 'three'
import { shapeBytes } from '@yaks/stage/meter'
import { chunk } from '../chunks.ts'
import {
  buildingOf,
  CHUNK,
  flat,
  installBuildingDesigns,
  type Vale,
} from '../terrain.ts'
import { opensFor, within } from '../solid.ts'
import { walk } from '../walk.ts'
import { seedDesigns } from '../designs_fixture.ts'
import { rows as plans } from '../buildings_fixture.ts'
import type { Vec } from '@yaks/voxel/mesh'
import { willowBuildings } from './willow-scene.ts'

Deno.test('A remote custom building can be entered, edited and revisited without retaining scene shapes', () => {
  const kind = 'road-workroom', x = 320, z = 432
  const ci = Math.floor(x / CHUNK), ck = Math.floor(z / CHUNK)
  const entity = { eid: crypto.randomUUID() }
  const row = (edited: boolean) => ({
    entity,
    building_design: {
      kind,
      size: [8, 8],
      storeys: [{
        height: 3,
        doors: [{ side: edited ? 'west' : 'south', at: 0, wide: 1.5 }],
        windows: [{ side: 'north', at: edited ? 0 : 1.5 }],
      }],
    },
  })
  seedDesigns()
  installBuildingDesigns([...plans, row(false)])
  const prop = { kind: `${kind}.plaster`, x, z, seed: 2 }
  const terrain = flat(5, [], [prop])
  // Production terrain rebuilds its housing index on a design edit. The
  // flat fixture is not registered there, so resolve its placed prop directly.
  const v: Vale = {
    ...terrain,
    buildings: () => {
      const b = buildingOf(v, prop)
      return b ? [b] : []
    },
  }
  const place = () => {
    const placements = chunk(v, ci, ck, true, true).buildings
    const [b] = v.buildings(x, z, 1)
    if (placements.length !== 1 || !b || placements[0].kind !== b.kind) {
      throw Error('Custom placement missing')
    }
    return { placements, b }
  }
  const enter = (b: ReturnType<typeof place>['b']) => {
    const [d] = b.doors
    const at: Vec = [
      d.hinge[0] + d.along[0] * d.wide / 2,
      d.hinge[1],
      d.hinge[2] + d.along[1] * d.wide / 2,
    ]
    const from: Vec = [at[0] - d.into[0] * 1.5, at[1], at[2] - d.into[1] * 1.5]
    const to: Vec = [at[0] + d.into[0] * 1.5, at[1], at[2] + d.into[1] * 1.5]
    const route = walk(v, from, to)
    const last = route.at(-1)
    if (!opensFor(d, ...from) || !last || !within(v, ...last)) {
      throw Error(`Cannot enter: ${JSON.stringify({ from, to, route })}`)
    }
  }
  const before = place()
  enter(before.b)
  const scenes = [true, false].map((phone) => {
    const scene = new Scene(), render = willowBuildings(scene, phone)
    const base = shapeBytes(scene), drop = render.draw(before.placements)
    const bytes = shapeBytes(scene)
    if (!(bytes > base)) throw Error('No shape bytes recorded')
    drop()
    if (shapeBytes(scene) !== base || scene.children.length) {
      throw Error('Shapes remained after departure')
    }
    const again = render.draw(before.placements)
    if (shapeBytes(scene) !== bytes) {
      throw Error('Revisit changed the retained shape size')
    }
    again()
    return { scene, render, base, bytes }
  })
  const change = installBuildingDesigns([...plans, row(true)])
  if (!change.kinds.has(kind)) throw Error('Design watch failed to flag edit')
  const after = place()
  if (before.b.doors[0].into[0] === after.b.doors[0].into[0]) {
    throw Error('Old door remained')
  }
  enter(after.b)
  for (const { scene, render, base, bytes } of scenes) {
    const drop = render.draw(after.placements)
    if (shapeBytes(scene) <= base) throw Error('No edited shapes drawn')
    const edited = shapeBytes(scene)
    drop()
    if (shapeBytes(scene) !== base || scene.children.length) {
      throw Error('Edited shapes remained after departure')
    }
    render.dispose()
    console.log(
      `Willow decoration bytes: ${bytes} before, ${edited} after edit, ${base} after departure`,
    )
  }
})
