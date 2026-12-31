// Flares share a fixed set of lamps and leave them dark.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { equal, test } from '@yaks/testing'
import { flares } from './flares.ts'
import { bits } from './fx.ts'

let at = (x: number) => new THREE.Vector3(x, 0, 0)
let lamps = (scene: THREE.Scene) =>
  scene.children.filter((o) => o instanceof THREE.PointLight)

test('overlapping flares show the brightest and go dark after', () => {
  let scene = new THREE.Scene(), f = flares(scene, 2)
  for (let round = 0; round < 40; round++) {
    for (let power of [3, 9, 6]) {
      f.light({ at: at(power), color: 0xffaa00, radius: 4, power, life: 0.4 })
    }
    f.tick(0.05)
    equal(lamps(scene).map((l) => l.position.x), [9, 6])
    f.tick(0.5)
    equal(lamps(scene).map((l) => l.intensity), [0, 0])
  }
  equal(scene.children.length, 2)
  f.dispose()
  equal(scene.children.length, 0)
})

test('a flare travels to where it is going', () => {
  let scene = new THREE.Scene(), f = flares(scene, 1)
  f.light({ at: at(0), to: at(8), color: 1, radius: 4, power: 5, life: 1 })
  f.tick(0.5)
  equal(lamps(scene)[0].position.x, 4)
  f.clear()
  equal(lamps(scene)[0].intensity, 0)
})

test('a pushed bit flies that way, and a cleared pool draws none', () => {
  let scene = new THREE.Scene(), b = bits(scene, false, 8)
  let mesh = scene.children[0] as THREE.InstancedMesh
  b.emit(at(0), 0xffffff, 1, { speed: 0, up: 0, fall: 0, push: at(10) })
  b.tick(0.1)
  equal(Math.round(mesh.instanceMatrix.array[12] * 1000), 1000)
  b.clear()
  equal(mesh.count, 0)
})
