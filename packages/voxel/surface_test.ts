// A coarser neighbour may lie lower than the sampled border of this patch.
import { equal, test } from '@yaks/testing'
import { out, pack } from './mesh.ts'
import { groundMesh } from './surface.ts'
import { compact } from './three/soft.ts'

let p = {
  ci: 0,
  ck: 0,
  voxel: .25,
  n: 6,
  layers: [new Int16Array(36).fill(4)],
  top: new Uint8Array(16),
  hue: new Float32Array(16),
  region: new Uint8Array(16),
  other: new Uint8Array(16),
  share: new Uint8Array(16).fill(255),
  regions: ['field'],
}
let tops = { 0: 0x549137 }
let faces = pack(
  groundMesh(p, {
    paint: () => ({
      tops,
      band: tops,
      earth: tops,
      rock: () => 0,
    }),
  }, out()),
)
test('every side of a flat patch closes right up to the surface', () => {
  let base = 0
  for (let i = 0; i < faces.pos.length; i += 12) {
    if (faces.pos[i + 1] >= 1) continue
    base++
    equal(faces.pos[i + 7], 1)
  }
  equal(base, 4)
})

test('compact ground retains exact shared corners in less space', () => {
  let g = compact(faces)
  equal(g.getAttribute('position').array, faces.pos)
  equal(g.getAttribute('bw').array.byteLength < faces.bw.byteLength, true)
  g.dispose()
})
