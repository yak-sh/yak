// Values drive the same scene effects for any caller, without world state.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { equal, test } from '@yaks/testing'
import { airOf } from './air.ts'
import { flames } from './flames.ts'
import { bits } from './fx.ts'

test('flames appear only for source values near the focus', () => {
  let scene = new THREE.Scene(), tick = flames(scene)
  let mesh = scene.children[0] as THREE.InstancedMesh
  equal(mesh.count, 0)
  tick(0, new THREE.Vector3(), [{ at: [1, 0, 0], size: 1 }])
  equal(mesh.count, 3)
  equal(mesh.visible, true)
  tick(1, new THREE.Vector3(300, 0, 0), [{ at: [1, 0, 0], size: 1 }])
  equal(mesh.visible, false)
})

test('air takes a caller catalogue and stops emitting after leaving its kind', () => {
  let scene = new THREE.Scene()
  let drift = airOf(scene, {
    arbitrary: {
      color: 0xffffff,
      rate: 20,
      spread: 1,
      low: 1,
      high: 2,
      speed: 0,
      up: 0,
      fall: 0,
      life: 10,
      size: 1,
    },
  })
  let at = new THREE.Vector3()
  drift.tick(at, 0.1, 'unknown')
  equal(scene.children.length, 0)
  drift.tick(at, 0.1, 'arbitrary')
  let mesh = scene.children[0] as THREE.InstancedMesh
  equal(mesh.count, 2)
  drift.tick(at, 0.1)
  equal(mesh.count, 2)
})

test('flames emitted singly vary, and can go without a halo', () => {
  let scene = new THREE.Scene(), b = bits(scene, false, 30)
  let [, tongues, halos] = scene.children as THREE.InstancedMesh[]
  let at = new THREE.Vector3()
  for (let i = 0; i < 6; i++) b.emit(at, 0, 1, { flame: true })
  b.tick(0.01)
  equal([tongues.count, halos.count], [6, 2])
  b.clear()
  for (let i = 0; i < 6; i++) b.emit(at, 0, 1, { flame: true, halo: false })
  b.tick(0.01)
  equal([tongues.count, halos.count], [6, 0])
})

test('solid bits keep their colour while their halos still add light', () => {
  let blends = (solid: boolean) => {
    let scene = new THREE.Scene()
    bits(scene, false, 4, { solid })
    return scene.children.map((o) =>
      ((o as THREE.InstancedMesh).material as THREE.Material).blending
    )
  }
  let add = THREE.AdditiveBlending, own = THREE.NormalBlending
  equal(blends(false), [add, add, add])
  equal(blends(true), [own, own, add])
})
