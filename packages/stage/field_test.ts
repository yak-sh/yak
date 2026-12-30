import { equal, ok, test, throws } from '@yaks/testing'
import { surfaceNet } from './field.ts'
test('closed field has outward normals and two faces per edge', () => {
  let g = surfaceNet((x, y, z) => Math.hypot(x, y, z) - .7, [-1, -1, -1], [
    1,
    1,
    1,
  ], 8)
  let { position: p, normal: n } = g.attributes
  ok(p.count > 0)
  for (let i = 0; i < p.array.length; i += 3) {
    ok(
      p.array[i] * n.array[i] + p.array[i + 1] * n.array[i + 1] +
          p.array[i + 2] * n.array[i + 2] > .6,
    )
  }
  let edges = new Map<string, number>(), ix = g.index!.array
  for (let i = 0; i < ix.length; i++) {
    let key = [ix[i], ix[i % 3 == 2 ? i - 2 : i + 1]].sort().join(':')
    edges.set(key, (edges.get(key) ?? 0) + 1)
  }
  equal([...new Set(edges.values())], [2])
  throws(() => surfaceNet(() => 0, [0, 0, 0], [1, 1, 1], Infinity))
})
