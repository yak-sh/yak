// The sky over a scene: its light follows the time of day and the focus.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { darkness, DAYLIGHT, lightAt, skyOf } from './sky.ts'

let focus = new THREE.Vector3(10, 2, 20)
let over = (haze?: [number, number]) => {
  let scene = new THREE.Scene()
  return { scene, sky: skyOf(scene, { haze }) }
}
// Built once as the file loads: each case times only what it checks.
let lit = over(), tinted = over([10, 50]), gone = over()

test('night falls and lifts over the day', () => {
  assertEquals([0, 0.5, 0.9].map(darkness), [1, 0, 1])
  assert(darkness(0.21) > 0 && darkness(0.21) < 1)
})

test('the sun stands over the focus by day and the moon by night', () => {
  let { sky } = lit
  for (let d of [0, 0.3, 0.5, 0.9]) {
    let { dir, dark } = sky.tick(d, focus)
    assert(dir.y > -1e-9)
    assertEquals(sky.sun.target.position, focus)
    assert(sky.sun.position.y >= focus.y)
    assertEquals(dark, darkness(d))
    assertEquals(sky.fog.color, lightAt(DAYLIGHT, d).low)
  }
})

test('a tint leans the haze and a density draws it in', () => {
  let { sky } = tinted
  let red = new THREE.Color(0xff0000)
  sky.tick(0.5, focus, { color: red, k: 1 })
  assertEquals(sky.fog.color, red)
  sky.haze(2)
  assertEquals([sky.fog.near, sky.fog.far], [5, 25])
})

test('a disposed sky leaves the scene empty', () => {
  let { scene, sky } = gone
  sky.dispose()
  assertEquals([scene.children.length, scene.fog], [0, null])
})
