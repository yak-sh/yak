// Surface nets for a negative-inside scalar field. One vertex per cut cell,
// joined around each sign-changing edge. Keep the surface inside the bounds.
// @ts-types="npm:@types/three@^0.186.0"
import { BufferAttribute, BufferGeometry } from 'three'
export type Field = (x: number, y: number, z: number) => number
export type Triple = [number, number, number]
let crossing = (d: Float32Array, i: number, stride: number) =>
  (d[i] < 0) != (d[i + stride] < 0)
let center = (
  d: Float32Array,
  i: number,
  strides: Triple,
): Triple | undefined => {
  let p: Triple = [0, 0, 0], n = 0
  for (let a = 0; a < 3; a++) {
    let b = (a + 1) % 3, c = (a + 2) % 3, s = strides[a]
    for (let u = 0; u < 2; u++) {
      for (let v = 0; v < 2; v++) {
        let j = i + u * strides[b] + v * strides[c]
        if (!crossing(d, j, s)) continue
        p[a] += d[j] / (d[j] - d[j + s])
        p[b] += u
        p[c] += v
        n++
      }
    }
  }
  if (n) return [p[0] / n, p[1] / n, p[2] / n]
}
export let surfaceNet = (
  field: Field,
  low: Triple,
  high: Triple,
  steps: number,
): BufferGeometry => {
  if (
    !Number.isInteger(steps) || steps < 2 || steps > 128 ||
    !low.every((x, i) => Number.isFinite(high[i] - x) && high[i] > x)
  ) throw new RangeError('Use increasing bounds and 2 to 128 steps')
  let m = steps + 1,
    strides: Triple = [1, m, m * m],
    d = new Float32Array(m ** 3),
    ids = new Uint32Array(d.length)
  let at = (a: number, v: number) => low[a] + (high[a] - low[a]) * v / steps
  let points: number[] = [], faces: number[] = []
  let i = 0
  for (let z = 0; z < m; z++) {
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < m; x++) d[i++] = field(at(0, x), at(1, y), at(2, z))
    }
  }
  for (let z = 0; z < steps; z++) {
    for (let y = 0; y < steps; y++) {
      for (let x = 0; x < steps; x++) {
        let j = x + y * m + z * m * m, p = center(d, j, strides)
        if (!p) continue
        let k = ids[j] = points.length / 3
        points.push(at(0, x + p[0]), at(1, y + p[1]), at(2, z + p[2]))
        for (let a = 0; a < 3; a++) {
          let b = (a + 1) % 3, c = (a + 2) % 3
          if (
            !crossing(d, j, strides[a]) || ![x, y, z][b] || ![x, y, z][c]
          ) {
            continue
          }
          let u = strides[b], v = strides[c]
          if (d[j] >= 0) [u, v] = [v, u]
          faces.push(
            k,
            ids[j - u],
            ids[j - u - v],
            k,
            ids[j - u - v],
            ids[j - v],
          )
        }
      }
    }
  }
  let g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  g.setIndex(faces)
  g.computeVertexNormals()
  return g
}
