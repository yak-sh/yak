import { equal, test } from '@yaks/testing'
import { leaves, planting } from './tree.ts'

test('full branches and an uneven tail preserve leaf order across levels', async () => {
  let objects = new Map<string, Uint8Array>()
  let tree = planting((bytes) => {
    let name = `${objects.size}`
    objects.set(name, bytes)
    return Promise.resolve({ name, version: 'v1', digest: 'test' })
  })
  let expected = Array.from({ length: 64 * 64 + 65 }, (_, i) => i)
  for (let i of expected) await tree.leaf(new Uint8Array([i >> 8, i & 255]))
  let got: number[] = []
  let read = ({ name }: { name: string }) => Promise.resolve(objects.get(name)!)
  for await (let bytes of leaves(read, await tree.finish())) {
    got.push(bytes[0] * 256 + bytes[1])
  }
  equal(got, expected)
})
