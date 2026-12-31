// Every ability row draws in Willow Row, a crowded fight stays within its
// pools, and nothing is left when it ends.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { bits } from '@yaks/stage/fx'
import { flares } from '@yaks/stage/flares'
import { ABILITIES } from './abilities.ts'
import { seedAbilities } from './abilities_fixture.ts'
import {
  burstOwnsImpact,
  damageLabel,
  lookOf,
  spellLight,
} from './spell-light.ts'

const assert = (ok: unknown, message = 'Assertion failed') => {
  if (!ok) throw Error(message)
}
const assertEquals = (a: unknown, b: unknown, message?: string) =>
  assert(
    JSON.stringify(a) === JSON.stringify(b),
    message ?? `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  )

seedAbilities()
let setting = () => {
  let scene = new THREE.Scene()
  let spells = spellLight(
    bits(scene, false, 120),
    bits(scene, true, 120),
    flares(scene, 2),
  )
  let shown = () =>
    scene.children.reduce(
      (n, o) =>
        n + (o instanceof THREE.InstancedMesh && o.visible ? o.count : 0),
      0,
    )
  let lit = () =>
    scene.children.filter((o) => o instanceof THREE.PointLight && o.intensity)
      .length
  let shapeBytes = () => {
    let buffers = new Set<ArrayBufferLike>()
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return
      for (let a of Object.values(o.geometry.attributes)) {
        buffers.add(('data' in a ? a.data.array : a.array).buffer)
      }
      if (o.geometry.index) buffers.add(o.geometry.index.array.buffer)
      if (o instanceof THREE.InstancedMesh) {
        buffers.add(o.instanceMatrix.array.buffer)
        if (o.instanceColor) buffers.add(o.instanceColor.array.buffer)
      }
    })
    return [...buffers].reduce((n, b) => n + b.byteLength, 0)
  }
  return { scene, spells, shown, lit, shapeBytes }
}
let here = new THREE.Vector3(), there = new THREE.Vector3(3, 1, 0)

test('each row and a newly described one lights and moves', () => {
  let described = {
    ...ABILITIES.whirl,
    name: 'Glass tide',
    tint: 0x66ddee,
    far: 5,
  }
  assertEquals(lookOf(described).motion, 'spread')
  assertEquals(lookOf(described).far, 5)
  assertEquals(lookOf(ABILITIES.crook).motion, 'gather')
  assertEquals(lookOf(ABILITIES.mend).motion, 'rise')
  for (let a of [...Object.values(ABILITIES), described]) {
    let { spells, lit } = setting()
    spells.cast(a, here, 0)
    spells.tick(0.05)
    assertEquals(lit(), 1, a.name)
  }
})

test('only Willow labels compact fractional damage', () => {
  let n = 1.9799999999999998
  assertEquals([damageLabel(n, true), damageLabel(n, false)], [
    '1.98',
    String(n),
  ])
  assertEquals([damageLabel(20, true), damageLabel(-0.002, true)], [
    '20',
    '-0.002',
  ])
})

test('a newly described burst owns a softer, open-center impact', () => {
  let burst = { ...ABILITIES.blaze, name: 'Amber wake', tint: 0x88ccff }
  let ring = { ...burst, shape: 'ring' as const }
  assert(
    burstOwnsImpact(burst) && !burstOwnsImpact(ring) &&
      !burstOwnsImpact(undefined),
  )
  let land = (a: typeof ring | typeof burst) => {
    let { scene, spells } = setting()
    spells.land(a, here, 4)
    spells.tick(0.05)
    let light = scene.children.find((o) =>
      o instanceof THREE.PointLight && o.intensity
    ) as THREE.PointLight
    let nearest = Infinity, n = 0
    for (let o of scene.children) {
      if (!(o instanceof THREE.InstancedMesh) || !o.visible) continue
      for (let i = 0; i < o.count; i++) {
        let matrix = new THREE.Matrix4()
        o.getMatrixAt(i, matrix)
        let p = new THREE.Vector3().setFromMatrixPosition(matrix)
        nearest = Math.min(nearest, Math.hypot(p.x, p.z))
        n++
      }
    }
    return { intensity: light.intensity, nearest, n }
  }
  let opening = land(burst), ordinary = land(ring)
  assert(
    opening.n > 0 && opening.nearest > 2.4,
    `nearest spark: ${opening.nearest}`,
  )
  assert(ordinary.n > 0 && ordinary.nearest < 2.4)
  assert(opening.intensity > 0 && opening.intensity < ordinary.intensity)
})

test('repeated overlapping fights stay bounded and end dark', () => {
  let { scene, spells, shown, lit } = setting()
  let objects = scene.children.length
  for (let fight = 0; fight < 30; fight++) {
    for (let a of Object.values(ABILITIES)) {
      spells.cast(a, here, 1, here, there)
      spells.hit(a, there, here, true)
      spells.land(a, there, a.far ?? 2)
      spells.shot(here, there, 300, a.element == 'fire')
    }
    spells.tick(0.05)
    assertEquals(lit(), 2)
    assert(shown() <= 120 + 80 + 64)
    spells.clear()
    assertEquals([shown(), lit()], [0, 0])
  }
  assertEquals(scene.children.length, objects)
})

test('successive fights expire naturally without growing the warmed spell scene', () => {
  let { scene, spells, shown, lit, shapeBytes } = setting()
  let camera = new THREE.PerspectiveCamera()
  let realClock = globalThis.performance
  let now = 0
  let clock = Object.getOwnPropertyDescriptor(globalThis, 'performance')
  Object.defineProperty(globalThis, 'performance', {
    configurable: true,
    value: { now: () => now },
  })
  try {
    let fight = () => {
      for (let id of ['blaze', 'crook', 'mend', 'quake']) {
        let a = ABILITIES[id]
        spells.cast(a, here, 0)
        spells.hit(a, there, here, true)
        spells.land(a, there, a.far ?? 2)
      }
      spells.tick(0.05)
      assert(shown() > 0 && lit() > 0)
      for (let i = 0; i < 90; i++) {
        now += 16
        spells.tick(0.016, camera)
      }
      assertEquals([shown(), lit()], [0, 0])
    }
    fight()
    let baseline = [scene.children.length, shapeBytes()]
    for (let i = 0; i < 10; i++) {
      fight()
      assertEquals([scene.children.length, shapeBytes()], baseline)
    }
  } finally {
    Object.defineProperty(
      globalThis,
      'performance',
      clock ?? { configurable: true, value: realClock },
    )
  }
})

test('a foe under six blows at once wears one halo for each', () => {
  let { scene, spells } = setting()
  let ids = ['whirl', 'blaze', 'shadowstep', 'quake', 'crook', 'scorch']
  for (let id of ids) spells.hit(ABILITIES[id], there, here, true)
  spells.tick(0.05)
  let halos = scene.children.find((o) =>
    o instanceof THREE.InstancedMesh &&
    o.geometry instanceof THREE.PlaneGeometry
  ) as THREE.InstancedMesh
  // Quake's chips fall as dust, which has none.
  assertEquals(halos.count, 5)
})
