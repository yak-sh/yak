// What a scene costs the device drawing it: how long its frames take, and how
// many bytes of shapes it holds. A page shows them behind a tap, so a phone
// nobody can attach a debugger to can still be measured.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'

/** The latest frames: their mean rate and length, and the length 95 in 100
 * come in under, in milliseconds. */
export type Pace = { fps: number; mean: number; slow: number }

/** Keeps the last `most` frames' lengths.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let m = meter(4)
 * assertEquals(m.read(), null)
 * for (let ms of [90, 10, 10, 10, 30]) m.frame(ms)
 * assertEquals(m.read(), { fps: 1000 / 15, mean: 15, slow: 30 })
 * ```
 */
export let meter = (most = 240): {
  frame: (ms: number) => void
  read: () => Pace | null
  clear: () => void
} => {
  let kept: number[] = []
  return {
    frame: (ms) => {
      kept.push(ms)
      if (kept.length > most) kept.shift()
    },
    read: () => {
      if (!kept.length) return null
      let mean = kept.reduce((a, b) => a + b, 0) / kept.length
      let sorted = [...kept].sort((a, b) => a - b)
      let slow = sorted[Math.ceil(sorted.length * 0.95) - 1]
      return { fps: 1000 / mean, mean, slow }
    },
    clear: () => void (kept = []),
  }
}

/** The bytes of geometry under `root`, each shared shape counted once. A shape
 * whose arrays were let go after upload says what it held in
 * `userData.bytes`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import * as THREE from 'three'
 * let g = new THREE.BufferGeometry()
 * g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
 * let root = new THREE.Group().add(new THREE.Mesh(g), new THREE.Mesh(g))
 * assertEquals(shapeBytes(root), 12)
 * g.userData.bytes = 40
 * assertEquals(shapeBytes(root), 40)
 * ```
 */
export let shapeBytes = (root: THREE.Object3D): number => {
  let seen = new Set<unknown>(), bytes = 0
  let add = (a: { array: { byteLength?: number } } | null) => {
    if (!a || seen.has(a)) return
    seen.add(a)
    bytes += a.array.byteLength ?? 0
  }
  root.traverse((o) => {
    let g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined
    if (!g) return
    if (!seen.has(g)) {
      seen.add(g)
      if (g.userData.bytes) bytes += g.userData.bytes
      else {
        for (let a of Object.values(g.attributes)) add(a as never)
        add(g.index)
      }
    }
    if (o instanceof THREE.InstancedMesh) {
      add(o.instanceMatrix)
      add(o.instanceColor as never)
    }
  })
  return bytes
}
