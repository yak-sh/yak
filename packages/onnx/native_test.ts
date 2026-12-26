// A model kept in pieces runs as the one file they make, and a piece that is
// not its own is refused.
import { equal, test, throws } from '@yaks/testing'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inference } from './native.ts'

// Protobuf's two wire shapes an ONNX graph needs: a number and a nested field.
let num = (field: number, n: number) => [field << 3, n]
let sub = (field: number, body: number[] | string) => {
  let bytes = typeof body == 'string'
    ? [...new TextEncoder().encode(body)]
    : body
  return [field << 3 | 2, bytes.length, ...bytes]
}

// One Identity node over a float32 vector of two, x to y.
let value = (name: string) => [
  ...sub(1, name),
  ...sub(2, sub(1, [...num(1, 1), ...sub(2, sub(1, num(1, 2)))])),
]
let identity = Uint8Array.from([
  ...num(1, 8),
  ...sub(7, [
    ...sub(1, [...sub(1, 'x'), ...sub(2, 'y'), ...sub(4, 'Identity')]),
    ...sub(2, 'g'),
    ...sub(11, value('x')),
    ...sub(12, value('y')),
  ]),
  ...sub(8, num(2, 13)),
])

test('a model in pieces runs as one file, and a changed piece is refused', async () => {
  let dir = await mkdtemp(join(tmpdir(), 'onnx-'))
  try {
    let path = join(dir, 'model.onnx')
    let model = {
      url: pathToFileURL(path).href,
      sha256: createHash('sha256').update(identity).digest('hex'),
      pieces: 3,
    }
    let cuts = [0, 20, 40, identity.length]
    for (let i = 0; i < 3; i++) {
      await writeFile(`${path}.${i}`, identity.subarray(cuts[i], cuts[i + 1]))
    }
    let inputs = {
      x: {
        type: 'float32' as const,
        data: new Float32Array([3, 4]),
        dims: [2],
      },
    }
    let { y } = await inference()(model, inputs)
    equal([...y.data as Float32Array], [3, 4])
    await writeFile(`${path}.1`, identity.subarray(0, 20))
    await throws(() => inference()(model, inputs), 'digest does not match')
  } finally {
    await rm(dir, { recursive: true })
  }
})
