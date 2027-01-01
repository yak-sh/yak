// The herds' tracks (herd.ts) on the ground round the hero: footprints pointing
// the way they went, drawn as one batch.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { type Print, trailsNear } from './herd.ts'
import { wayPrints } from './trails.ts'
import { groundAt, type Vale, WATER } from './terrain.ts'

// How many prints are drawn, how far off, in metres, and how many are set on
// the ground in one frame.
let MOST = 260
let FAR = 42
let SET = 10

// Two toes, pressed dark, each in a soft rim of the lighter earth it turned up:
// the rim shows on dark ground, and the middle on snow. The scene lights both as
// it does the ground, so neither shines at night.
let PRESSED = 0x1c140e, RIM = 0xa58c68
let TOE = [
  [0.03, -0.16],
  [0.09, -0.19],
  [0.15, -0.14],
  [0.165, -0.02],
  [0.14, 0.1],
  [0.09, 0.2],
  [0.045, 0.24],
  [0.03, 0.1],
]
// A round pad, for feet that are not hooves.
let PAD = Array.from({ length: 8 }, (_, i) => {
  let a = i / 8 * Math.PI * 2
  return [Math.sin(a) * 0.1, -Math.cos(a) * 0.13]
})
// From the middle of a toe out: how far, what colour, and how solid.
let RINGS = [[0, PRESSED, 0.85], [0.76, PRESSED, 0.8], [1, RIM, 0.7], [
  1.38,
  RIM,
  0,
]]
// A print of one outline about `mid`, on each of `sides`, flat on the ground
// and facing up.
let printOf = (outline: number[][], mid: number, sides: number[]) => {
  let at: number[] = [], hue: number[] = [], index: number[] = []
  let n = outline.length
  for (let side of sides) {
    let first = at.length / 3
    for (let [out, hex, solid] of RINGS) {
      let c = new THREE.Color(hex)
      for (let [x, z] of outline) {
        at.push((mid + (x - mid) * out) * side, 0, z * out)
        hue.push(c.r, c.g, c.b, solid)
      }
    }
    for (let r = 0; r < RINGS.length - 1; r++) {
      for (let i = 0; i < n; i++) {
        let a = first + r * n + i, b = first + r * n + (i + 1) % n
        // Wound to face up on either toe.
        for (let [p, q, s] of [[a, b, b + n], [a, b + n, a + n]]) {
          index.push(...side > 0 ? [p, q, s] : [p, s, q])
        }
      }
    }
  }
  let g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
  g.setAttribute('color', new THREE.Float32BufferAttribute(hue, 4))
  g.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(at.map((_, i) => i % 3 == 1 ? 1 : 0), 3),
  )
  g.setIndex(index)
  return g
}

/** The shape of one hoofprint. */
export let hoof = () => printOf(TOE, 0.09, [1, -1])
/** The shape of one pad. */
export let pad = () => printOf(PAD, 0, [1])

export let tracks = (scene: THREE.Scene, v: Vale) => {
  let ink = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  let batch = (shape: THREE.BufferGeometry) => {
    let mesh = new THREE.InstancedMesh(shape, ink, MOST)
    mesh.frustumCulled = false
    mesh.receiveShadow = true
    mesh.count = 0
    mesh.visible = false
    scene.add(mesh)
    return mesh
  }
  let hooves = batch(hoof()), pads = batch(pad()), both = [hooves, pads]
  let high = new Map<Print, number>()
  let was = '', m = new THREE.Matrix4(), up = new THREE.Vector3(0, 1, 0)
  let q = new THREE.Quaternion(), one = new THREE.Vector3(1.15, 1, 1.15)
  let p = new THREE.Vector3()
  return {
    tick: (x: number, z: number, now: number) => {
      let trails = [
        ...trailsNear(x, z, FAR, now),
        ...wayPrints(x, z, FAR, now),
      ]
      if (!trails.length) {
        for (let mesh of both) mesh.visible = false
        if (high.size) high.clear()
        was = ''
        return
      }
      ink.opacity = Math.max(...trails.map((t) => t.fresh))
      let key = [
        Math.round(x / 4),
        Math.round(z / 4),
        ...trails.map((t) => `${t.id}:${t.prints.length}`),
      ].join()
      if (key == was) return
      let left = SET
      for (let mesh of both) mesh.count = 0
      for (let { prints, pads: soft } of trails) {
        let mesh = soft ? pads : hooves
        for (let at of prints) {
          if (mesh.count == MOST) break
          if (Math.hypot(at.x - x, at.z - z) > FAR) continue
          let y = high.get(at)
          if (y == null) {
            if (left-- <= 0) continue
            high.set(at, y = groundAt(v, at.x, at.z))
          }
          // Water keeps no prints.
          if (y < WATER) continue
          q.setFromAxisAngle(up, at.yaw)
          mesh.setMatrixAt(
            mesh.count++,
            m.compose(p.set(at.x, y + 0.04, at.z), q, one),
          )
        }
      }
      for (let mesh of both) {
        mesh.visible = mesh.count > 0
        mesh.instanceMatrix.needsUpdate = true
      }
      if (left > 0) was = key
    },
    dispose: () => {
      for (let mesh of both) {
        scene.remove(mesh)
        mesh.geometry.dispose()
        mesh.dispose()
      }
      ink.dispose()
    },
  }
}
