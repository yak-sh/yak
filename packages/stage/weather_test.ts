import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { weatherSpecks } from './air.ts'

let clear = { rain: 0, snow: 0, dust: 0 }
let focus = new THREE.Vector3(120, 2, 190)
let field = (phone: boolean) => {
  let scene = new THREE.Scene()
  let field = weatherSpecks(scene, phone)
  let points = scene.children[0] as THREE.Points<
    THREE.BufferGeometry,
    THREE.ShaderMaterial
  >
  return { scene, field, points, uniforms: points.material.uniforms }
}
let phone = field(true), desktop = field(false)

test('a travelling view reuses a single bounded draw as rain gives way to snow', () => {
  let { scene, field, points, uniforms } = phone
  let seeds = points.geometry.getAttribute('position')
  assert(!points.visible)
  field.tick(focus, 1 / 30, { ...clear, rain: 0.7 })
  assert(points.visible)
  assert(uniforms.drift.value[0].x > 0)
  field.tick(new THREE.Vector3(150, 3, 200), 1 / 30, {
    ...clear,
    rain: 0.3,
    snow: 0.6,
  })
  assertEquals(uniforms.focus.value.toArray(), [150, 3, 200])
  assertEquals(uniforms.strength.value.toArray(), [0.3, 0.6, 0])
  assertEquals(scene.children, [points])
  assert(seeds === points.geometry.getAttribute('position'))
  assert(seeds.count < desktop.points.geometry.getAttribute('position').count)
  field.tick(focus, 1 / 30, clear)
  assert(!points.visible)
})

test('an interrupted clock leaves a finite field and disposal frees its draw', () => {
  let { scene, field, points, uniforms } = desktop
  field.tick(focus, NaN, { ...clear, dust: 1 })
  assertEquals(uniforms.drift.value[2].toArray(), [0, 0, 0])
  field.tick(focus, 10000, { ...clear, dust: 1 })
  assert(uniforms.drift.value[2].x > 0 && uniforms.drift.value[2].x < 1)
  let disposed = 0
  points.geometry.addEventListener('dispose', () => disposed++)
  points.material.addEventListener('dispose', () => disposed++)
  field.dispose()
  assertEquals([scene.children.length, disposed], [0, 2])
})
