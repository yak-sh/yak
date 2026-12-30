// The joinery a rig is built from: a part is
// a few soft boxes (boxes.ts) turning about a pivot, and a figure is parts
// hung on parts. A limb is two parts bending at a knee or an elbow (`limb`),
// its halves overlapping at the joint so a bend opens no gap.
//
// A part is a bone, and a figure's parts are drawn together as one skinned
// mesh (`knit`): one draw call and one shadow for the whole figure, however
// many joints it bends at. A part's boxes are one solid, each worn over those
// before it (boxes.ts), and a part is worn over the parts before it where
// they lie square to each other as the figure is built: a thigh against a
// flank, a hand round a hilt.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { type Box, drawn, moved, type Solid, worn } from '../boxes.ts'
import { out, pack, place, type Vec } from '../mesh.ts'
import { compact } from './soft.ts'

/** A limb: the part at the hip or shoulder, and the one below the joint. */
export type Limb = [THREE.Bone, THREE.Bone]

/** A leg: one part, or a limb. */
export type Leg = THREE.Object3D | Limb

/** A part: boxes turning about `pivot`, tinted in voxels of edge `cell`. It
 * is drawn once its figure is knitted. */
export let partOf = (boxes: Box[], pivot: Vec, cell = 0.1): THREE.Bone => {
  let b = new THREE.Bone()
  b.position.set(...pivot)
  b.userData.boxes = boxes
  b.userData.cell = cell
  return b
}

/** A limb bending partway down, at a knee or an elbow: `upper` turning at
 * `pivot`, and `lower` hung from it, turning at `joint` in the upper's space.
 */
export let limb = (
  upper: Box[],
  lower: Box[],
  pivot: Vec,
  joint: Vec,
): Limb => {
  let a = partOf(upper, pivot), b = partOf(lower, joint)
  a.add(b)
  return [a, b]
}

// Where a point in `from`'s space lies in `to`'s, as the figure stands, when
// the two are turned square to each other, by quarter turns; otherwise null.
let square = (from: THREE.Object3D, to: THREE.Object3D) => {
  let m = to.matrixWorld.clone().invert().multiply(from.matrixWorld)
  let e = m.elements
  for (let c = 0; c < 12; c += 4) {
    let col = [e[c], e[c + 1], e[c + 2]], n = Math.hypot(...col)
    if (col.filter((x) => Math.abs(x) > n * 1e-6).length != 1) return null
  }
  let v = new THREE.Vector3()
  return ([x, y, z]: Vec): Vec => {
    v.set(x, y, z).applyMatrix4(m)
    return [v.x, v.y, v.z]
  }
}

// Every vertex follows just one bone. The weight is exactly one with a
// normalized byte, and only rigs with more than 256 bones need wide indices.
let rigidSkin = (g: THREE.BufferGeometry, ends: number[]) => {
  let n = g.getAttribute('position').count * 4
  let index = ends.length <= 256 ? new Uint8Array(n) : new Uint16Array(n)
  let weight = new Uint8Array(n), v = 0
  for (let [bone, end] of ends.entries()) {
    for (; v < end * 4; v += 4) {
      index[v] = bone
      weight[v] = 255
    }
  }
  g.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4))
  g.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4, true))
}

/** Draw every part under `root` as one skinned mesh in `material`, each part
 * a bone of it. A part's boxes stay in its own space and its bone carries
 * them wherever the part is turned, so a pose is set on the parts as before.
 * Each part is worn over the parts before it that lie square to it, and what
 * it is drawn as is kept on its bone (`userData.part`).
 *
 * A figure built of the same parts as one already knitted is drawn `like` it:
 * the two share a geometry, marked `userData.shared`, and each keeps its own
 * bones. Whoever lets one go leaves a shared geometry alone.
 */
export let knit = (
  root: THREE.Object3D,
  material: THREE.Material,
  like?: THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material>,
): THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material> => {
  let bones: THREE.Bone[] = []
  root.traverse((o) => {
    if (o instanceof THREE.Bone && o.userData.boxes) bones.push(o)
  })
  root.updateMatrixWorld(true)
  let bind = (g: THREE.BufferGeometry) => {
    let mesh = new THREE.SkinnedMesh(g, material)
    mesh.castShadow = true
    // Each bone's inverse is the identity: a part's vertices are already in
    // its bone's space, so the bone's place in the world is the part's.
    mesh.bind(
      new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())),
      new THREE.Matrix4(),
    )
    root.add(mesh)
    return mesh
  }
  if (like) {
    like.geometry.userData.shared = true
    bones.forEach((b, i) =>
      b.userData.part = like.skeleton.bones[i].userData.part
    )
    let mesh = bind(like.geometry)
    mesh.boundingSphere = like.boundingSphere!.clone()
    return mesh
  }
  let solids: Solid[][] = []
  let all = out(), ends: number[] = []
  for (let [i, b] of bones.entries()) {
    let under = bones.slice(0, i).flatMap((a, j) => {
      let f = square(a, b)
      return f ? moved(solids[j], f) : []
    })
    solids.push(worn(b.userData.boxes, undefined, under))
    let part = drawn(out(), solids[i], b.userData.cell)
    b.userData.part = part
    place(all, part, [0, 0, 0])
    ends.push(all.pos.length / 3)
  }
  let g = compact(pack(all))
  rigidSkin(g, ends)
  let mesh = bind(g)
  // Its bounds, from the pose it is built in, with room for a limb flung out
  // or a lunge: what the camera judges whether to draw it by.
  root.updateMatrixWorld(true)
  mesh.computeBoundingSphere()
  let bound = mesh.boundingSphere!
  bound.radius = bound.radius * 1.4 + 0.3
  return mesh
}

/** A box toppled forward, a quarter turn about x: what stood up runs toward
 * +z, and what lay toward +z hangs below.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(topple([[0, 0, 0], [1, 2, 3], 7]), [[0, -3, 0], [1, 3, 2], 7])
 * ```
 */
export let topple = ([[x, y, z], [w, h, d], ...rest]: Box): Box => [
  [x, -z - d, y],
  [w, d, h],
  ...rest,
]

/** Boxes drawn for a part of one size, fit to a part `k` times it along
 * each axis, about the part's pivot.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(fit([[[-0.5, 0, 0], [1, 1, 1], 7]], [2, 1, 0.5]), [
 *   [[-1, 0, 0], [2, 1, 0.5], 7],
 * ])
 * ```
 */
export let fit = (boxes: Box[], k: Vec): Box[] =>
  boxes.map(([min, size, ...rest]) => [
    [min[0] * k[0], min[1] * k[1], min[2] * k[2]],
    [size[0] * k[0], size[1] * k[1], size[2] * k[2]],
    ...rest,
  ])

/** A colour, darker (`k` under 1) or lighter. */
export let shade = (hex: number, k: number): number => {
  let c = new THREE.Color(hex)
  c.multiplyScalar(k)
  return c.getHex()
}

export let ease = (t: number): number =>
  t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2

/** How far into a blow: rising to 1 at `peak` of the swing, and back.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([lunge(0), lunge(0.4), lunge(1)], [0, 1, 0])
 * ```
 */
export let lunge = (swing: number, peak = 0.4): number =>
  swing < peak ? ease(swing / peak) : 1 - ease((swing - peak) / (1 - peak))

/** A leg's step in a walk, `s` and `c` the sine and cosine of how far
 * through it, `amp` how far it swings: back and forth from the hip, and bent
 * at the knee while the foot comes forward.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import * as THREE from 'three'
 * let leg: Limb = [new THREE.Bone(), new THREE.Bone()]
 * stride(leg, 0, -1, 0.5) // passing under the hip, coming forward
 * assertEquals([leg[0].rotation.x, leg[1].rotation.x], [0, 0.75])
 * stride(leg, 0, 1, 0.5) // pushing back: straight
 * assertEquals(leg[1].rotation.x, 0)
 * ```
 */
export let stride = (leg: Leg, s: number, c: number, amp: number): void => {
  let [hip, knee] = Array.isArray(leg) ? leg : [leg]
  hip.rotation.x = s * amp
  if (knee) knee.rotation.x = Math.max(0, -c) * amp * 1.5
}
