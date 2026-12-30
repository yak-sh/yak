// A figure's parts are knitted into one skinned mesh, each part worn over the
// parts before it that lie square to it.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { equal, test } from '@yaks/testing'
import { STEP } from '../mesh.ts'
import { knit, partOf } from './parts.ts'

let root = new THREE.Group()
let flank = partOf([[[-0.3, 0, -0.5], [0.6, 0.4, 1], 0x806040]], [0, 1, 0], 1)
// A thigh hung beside the flank, its outer side in the flank's plane.
let thigh = partOf(
  [[[-0.1, -0.5, -0.1], [0.2, 0.7, 0.2], 0x604830]],
  [0.2, 1, 0],
  1,
)
root.add(flank, thigh)
let mesh = knit(root, new THREE.MeshLambertMaterial())

test('knit draws every part as a bone of one mesh', () => {
  equal([mesh.skeleton.bones.length, root.children.length], [2, 3])
})

test('a part is worn over the part before it: its side stands a step outside', () => {
  let xs = thigh.userData.part.pos.filter((_: number, i: number) => i % 3 == 0)
  equal(Math.abs(Math.max(...xs) - (0.1 + STEP)) < 1e-9, true)
})

test('a compact rig keeps an exact rigid weight and follows the posed bone', () => {
  let { geometry } = mesh
  let i = Math.floor(flank.userData.part.pos.length / 3)
  let v = new THREE.Vector3().fromBufferAttribute(
    geometry.getAttribute('position'),
    i,
  )
  let weight = geometry.getAttribute('skinWeight')
  let index = geometry.getAttribute('skinIndex')
  equal([weight.getX(i), weight.getY(i), index.getX(i)], [1, 0, 1])
  equal([weight.array.byteLength, index.array.byteLength], [
    weight.count * 4,
    index.count * 4,
  ])
  try {
    thigh.position.y += 1
    root.updateMatrixWorld(true)
    equal(
      mesh.applyBoneTransform(i, v.clone()).toArray(),
      v.add(thigh.position).toArray(),
    )
  } finally {
    thigh.position.y -= 1
    root.updateMatrixWorld(true)
  }
})

test('rigs above 256 bones still pose vertices attached to the last bone', () => {
  let root = new THREE.Group()
  for (let i = 0; i < 256; i++) root.add(partOf([], [0, 0, 0]))
  root.add(partOf([[[-0.1, 0, -0.1], [0.2, 0.3, 0.2], 0xffaa77]], [0, 0, 0]))
  let mesh = knit(root, new THREE.MeshLambertMaterial())
  equal(mesh.geometry.getAttribute('skinIndex').getX(0), 256)
})
