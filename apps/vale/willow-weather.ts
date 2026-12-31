// A drawing of the shared weather, not a forecast. The stage sky remains
// responsible for the sun, sky, fill, and fog; this supplies its Willow palette.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import type { Daylight, Light } from '@yaks/stage/sky'
import type { WeatherBlend } from './air.ts'
import { seasonAt } from './day.ts'

let light = (
  top: number,
  low: number,
  sun: number,
  lux: number,
  fill: number,
): Light => ({ top, low, sun, lux, fill })
let blue = light(0x101c3f, 0x2b4267, 0xb4c8ff, .48, .60)
export const willowDaylight: Daylight = [
  [0, blue],
  [.195, light(0x15274d, 0x3b547c, 0xb4c8ff, .48, .63)],
  [.235, light(0x344b7b, 0xc47e88, 0xf3ae93, .85, .73)],
  [.275, light(0x6080ad, 0xfbc494, 0xffbb84, 1.7, .85)],
  [.345, light(0x649ac4, 0xd7e4d9, 0xffebca, 2.4, 1)],
  [.50, light(0x5f9bd1, 0xd6e8e9, 0xfff4df, 2.65, 1.06)],
  [.655, light(0x588fbd, 0xd6ded1, 0xffdfa8, 2.35, 1)],
  [.718, light(0x566a9f, 0xf1ae79, 0xffa363, 1.65, .85)],
  [.755, light(0x444779, 0xc48087, 0xf79e81, .90, .76)],
  [.798, light(0x243661, 0x5d527d, 0xb2bfff, .52, .66)],
  [1, blue],
]

// A continuous wash, including across New Year. Keep weather from collapsing
// the view distance or blacking out the road; spell lights still own combat.
const washes = [0xf8f7ed, 0xffeed1, 0xfbe1c4, 0xe1edf8].map((hex) =>
  new THREE.Color(hex)
)
export const seasonWash = (seconds: number, out: THREE.Color) => {
  let { index, within } = seasonAt(seconds)
  return out.copy(washes[index]).lerp(
    washes[(index + 1) % washes.length],
    THREE.MathUtils.smoothstep(within, .74, 1),
  )
}
export const weatherGrades = ({ rain, snow, dust }: WeatherBlend) => {
  let wet = rain + snow
  return {
    shade: .22 * rain + .13 * snow + .12 * dust,
    tint: .22 * wet + .23 * dust,
    haze: 1 + .13 * rain + .19 * snow + .15 * dust,
  }
}
