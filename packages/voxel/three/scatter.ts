// Draws small blocks (bits.ts) through one soft material: a single rounded
// cube, and for each block where it stands, its colour and how the wind takes
// it. A block costs 72 bytes, where meshing one would cost 936.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import type { Bit } from '../bits.ts'
import { cuboids } from '../boxes.ts'
import { out, pack } from '../mesh.ts'
import { geometry } from './soft.ts'

/** The blocks as one mesh in `material`, a `soft` one made with `sway` when
 * any of them bends. Dispose its geometry and the mesh when they are let go;
 * the material stays the caller's.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { soft } from './soft.ts'
 * let m = scatter([{ at: [1, 2, 3], size: [1, 1, 1], hex: 0x80c020 }], soft())
 * assertEquals(m.count, 1)
 * assertEquals([...m.instanceColor!.array], [0x80, 0xc0, 0x20, 255])
 * ```
 */
export let scatter = (
  bits: Bit[],
  material: THREE.Material,
): THREE.InstancedMesh => {
  let cube = pack(cuboids(
    out(),
    [[[-0.5, -0.5, -0.5], [1, 1, 1], 0xffffff]],
    1,
    0.12,
  ))
  let g = geometry(cube)
  let mesh = new THREE.InstancedMesh(g, material, bits.length)
  let color = new Uint8Array(bits.length * 4)
  let sway = new Uint8Array(bits.length * 4)
  let pose = new THREE.Object3D()
  pose.rotation.order = 'YXZ'
  bits.forEach(({ at, size, turn, hex, bend = 0 }, i) => {
    pose.position.set(...at)
    pose.scale.set(...size)
    pose.rotation.set(...turn ?? [0, 0, 0])
    pose.updateMatrix()
    mesh.setMatrixAt(i, pose.matrix)
    color.set([hex >> 16 & 255, hex >> 8 & 255, hex & 255, 255], i * 4)
    sway[i * 4] = Math.min(255, Math.round(bend * 255))
  })
  // The soft material reads its colours as sRGB bytes.
  mesh.instanceColor = new THREE.InstancedBufferAttribute(color, 4, true)
  g.setAttribute('sway', new THREE.InstancedBufferAttribute(sway, 4, true))
  mesh.computeBoundingSphere()
  return mesh
}
