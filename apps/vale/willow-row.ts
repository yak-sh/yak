// Willow Row: the finer look of a village square (settings.ts `graphics.look`).
// A great willow roofs the square, its shops are shingled and hung with moss,
// and foxgloves and toadstools grow beside the streets (willow-plan.ts).
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { breeze, cut, night, scatter, sight, soft } from '@yaks/voxel/three'
import type { Spot } from './levels.ts'
import type { Vale } from './terrain.ts'
import { dressing, ROWS, treeAt } from './willow-plan.ts'

/** How far a crown shades, and how near the look is drawn, in metres. */
let SHADE = 15
let NEAR = 70

type Boxes = Parameters<typeof cut>[1]

/** Draws the look over whichever dressed village the focus is near. */
export let willowRow = (scene: THREE.Scene, v: Vale, phone = false) => {
  let material = soft({ speckle: 0, see: true, sway: true, dapple: false })
  let shown: { level: string; meshes: THREE.InstancedMesh[] } | null = null
  let drop = () => {
    for (let m of shown?.meshes ?? []) {
      scene.remove(m)
      m.geometry.dispose()
      m.dispose()
    }
    shown = null
  }
  let near = (x: number, z: number) =>
    Object.keys(ROWS).find((level) => {
      let at = treeAt(level)
      return at && Math.hypot(at[0] - x, at[1] - z) < NEAR
    }) ?? null
  return {
    /** how far under a willow (x, z) is: 1 in its square, 0 out of sight */
    under: (x: number, z: number): number =>
      Math.max(
        0,
        ...Object.keys(ROWS).map((level) => {
          let at = treeAt(level)
          if (!at) return 0
          let d = Math.hypot(at[0] - x, at[1] - z)
          return 1 - THREE.MathUtils.smoothstep(d, 24, NEAR - 10)
        }),
      ),
    /** the crown over the village drawn, for the ground's dappled light */
    crown: (): { at: Spot; reach: number } | null => {
      let at = shown && treeAt(shown.level)
      return at && { at, reach: SHADE }
    },
    tick: (t: number, focus: THREE.Vector3, dark: number) => {
      let level = near(focus.x, focus.z)
      if (level != (shown?.level ?? null)) {
        drop()
        if (level) {
          let d = dressing(v, level, phone ? 0.4 : 1)
          let meshes = [d.hard, d.soft].map((bits) => scatter(bits, material))
          meshes[0].castShadow = true
          for (let m of meshes) m.receiveShadow = true, scene.add(m)
          shown = { level, meshes }
        }
      }
      breeze(material, t)
      night(material, dark)
    },
    see: (
      from: THREE.Vector3,
      feet: THREE.Vector3,
      tall: number,
      foes: THREE.Vector4[],
      boxes: Boxes,
    ) => {
      sight(material, from, feet, tall, foes)
      // Shingles stand a little proud of the roof they lie on.
      cut(
        material,
        boxes.map(({ lo, hi, fade }) => ({
          lo: [lo[0] - 0.5, lo[1] - 0.2, lo[2] - 0.5],
          hi: [hi[0] + 0.5, hi[1] + 0.5, hi[2] + 0.5],
          fade,
        })),
      )
    },
    /** draw it again after a design changed */
    refresh: drop,
    dispose: () => {
      drop()
      material.dispose()
    },
  }
}
