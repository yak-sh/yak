import * as THREE from 'three'
import { hoof, pad } from './tracks.ts'

for (let [name, shape] of Object.entries({ hoof, pad })) {
  Deno.test(`a ${name} print faces up, so it is seen from above`, () => {
    let g = shape(), at = g.getAttribute('position'), index = g.getIndex()!
    let p = (i: number) =>
      new THREE.Vector3().fromBufferAttribute(at, index.getX(i))
    let seen = 0
    for (let i = 0; i < index.count; i += 3) {
      let a = p(i), up = p(i + 1).sub(a).cross(p(i + 2).sub(a)).y
      if (Math.abs(up) < 1e-9) continue
      if (up < 0) throw new Error('triangle ' + i / 3 + ' faces down')
      seen++
    }
    if (seen < 20) throw new Error('only ' + seen + ' triangles')
  })
}
