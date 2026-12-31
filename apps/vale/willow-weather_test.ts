import * as THREE from 'three'
import { weatherSpecks } from '@yaks/stage/air'
import { DAY, SEASON_DAYS } from './day.ts'
import { seasonWash, weatherGrades, willowDaylight } from './willow-weather.ts'

function check(ok: boolean, why: string) {
  if (!ok) throw new Error(why)
}

test('Willow daylight joins midnight and preserves fill through dusk and dawn', () => {
  check(
    willowDaylight[0][1] === willowDaylight[willowDaylight.length - 1][1],
    'midnight loop',
  )
  check(
    willowDaylight.every(([t, light], i) =>
      light.fill >= .6 && (!i || t > willowDaylight[i - 1][0])
    ),
    'sorted keys and minimum fill',
  )
})

test('Willow washes follow the shared season without jumping at its boundaries', () => {
  let a = new THREE.Color(), b = new THREE.Color()
  for (let i = 0; i <= 4; i++) {
    let t = DAY * (i * SEASON_DAYS - .36)
    seasonWash(t - .1, a)
    seasonWash(t + .1, b)
    check(
      Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < .001,
      'season boundary',
    )
  }
  seasonWash(DAY, a)
  seasonWash(DAY * 25, b)
  check(a.b < b.b, 'winter is cooler than spring')
})

test('Clear sky is free of speck draws and the weather field stays bounded', () => {
  for (let phone of [true, false]) {
    let scene = new THREE.Scene(),
      field = weatherSpecks(scene, phone),
      focus = new THREE.Vector3()
    let points = scene.children[0] as THREE.Points
    let bytes = Object.values(points.geometry.attributes).reduce(
      (n, a) => n + (a as THREE.BufferAttribute).array.byteLength,
      0,
    )
    check(bytes <= (phone ? 12180 : 20300), 'fixed point budget')
    check(!points.visible, 'hidden in clear air')
    for (let k of ['rain', 'snow', 'dust'] as const) {
      let mix = { rain: 0, snow: 0, dust: 0 }
      mix[k] = 1
      field.tick(focus.set(200, 4, -120), .016, mix)
      check(
        points.visible && scene.children.length === 1,
        'one fixed weather draw',
      )
      let grade = weatherGrades(mix)
      check(
        grade.shade <= .22 && grade.haze < 1.2,
        'weather cannot drown the road in fog',
      )
    }
    field.tick(focus, .016, { rain: 0, snow: 0, dust: 0 })
    check(!points.visible, 'clear disables draw')
    field.dispose()
    check(
      scene.children.length === 0,
      'field is removed when world is disposed',
    )
  }
})
