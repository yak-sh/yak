// A landmark seen from beyond the haze: the bell arch over the ford, from under
// Mossvale's willow. The camera sees no further than the haze, so its outline
// is drawn nearer and as much smaller, along the same line of sight, where it
// covers the same part of the view and what stands in front still hides it. It
// goes as the arch itself comes into sight.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { smooth } from '@yaks/game'
import { scatter } from '@yaks/voxel/three'
import type { Mark } from './wayside.ts'

/** How far off a landmark still shows, in metres. */
export let SEEN = 175

/** How a landmark `d` metres off is drawn where the haze ends at `far`: how
 * near, as a share of the way, and how strongly.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(outline(140, 70), { k: 0.44, show: 1 })
 * // Within the haze the landmark itself is drawn, and past SEEN nothing.
 * assertEquals(outline(40, 70).show, 0)
 * assertEquals(outline(SEEN, 70).show, 0)
 * ```
 */
export let outline = (d: number, far: number) => ({
  k: Math.min(1, far * 0.88 / d),
  show: smooth(far * 0.7, far, d) * smooth(SEEN, SEEN - 20, d),
})

/** How far the view tips down toward a landmark `d` metres off, 0 to 1, when
 * the camera looks `off` radians aside of it: not at all from the square, all
 * the way on the open road, and back again before the hero passes under.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([146, 90, 10].map((d) => glance(d, 0)), [0, 1, 0])
 * // Looking elsewhere leaves the camera alone.
 * assertEquals(glance(90, 1), 0)
 * ```
 */
export let glance = (d: number, off: number) =>
  smooth(126, 104, d) * smooth(12, 36, d) * smooth(0.6, 0.25, Math.abs(off))

/** Draws the outlines of the landmarks `ask` finds, asked for when one may
 * first be seen and again after `refresh`. */
export let vista = (scene: THREE.Scene, ask: () => Promise<Mark[]>) => {
  let ink = new THREE.MeshBasicMaterial({ transparent: true, fog: false })
  let dusk = new THREE.Color(0x35505c)
  let drawn: { at: THREE.Vector3; mesh: THREE.InstancedMesh }[] = []
  let turn = 0, asked = -1
  let drop = () => {
    for (let { mesh } of drawn) {
      scene.remove(mesh)
      mesh.geometry.dispose()
      mesh.dispose()
    }
    drawn = []
  }
  let load = async () => {
    let mine = asked = turn
    let marks = await ask()
    if (mine != turn) return
    drop()
    drawn = marks.map((m) => {
      let mesh = scatter(m.hard, ink)
      // One flat colour: the blocks' own would show through the haze.
      mesh.instanceColor = null
      mesh.frustumCulled = false
      mesh.visible = false
      scene.add(mesh)
      return { at: new THREE.Vector3(...m.at), mesh }
    })
  }
  return {
    /** place them for a camera at `from`, in this haze */
    see: (from: THREE.Vector3, fog: THREE.Fog) => {
      if (asked != turn) load().catch(reportError)
      ink.color.copy(fog.color).lerp(dusk, 0.42)
      for (let { at, mesh } of drawn) {
        let { k, show } = outline(at.distanceTo(from), fog.far)
        mesh.visible = show > 0.01
        ink.opacity = show
        mesh.scale.setScalar(k)
        mesh.position.copy(from).multiplyScalar(1 - k)
      }
    },
    /** how far a hero at (x, z), seen from `yaw`, is shown a landmark */
    glance: (x: number, z: number, yaw: number): number =>
      Math.max(
        0,
        ...drawn.map(({ at }) => {
          let off = Math.atan2(x - at.x, z - at.z) - yaw
          return glance(
            Math.hypot(at.x - x, at.z - z),
            Math.atan2(Math.sin(off), Math.cos(off)),
          )
        }),
      ),
    /** ask again after a design changed; the old outline stays until then */
    refresh: () => {
      turn++
    },
    dispose: () => {
      turn++
      asked = turn
      drop()
      ink.dispose()
    },
  }
}
