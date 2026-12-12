import { equal, test } from '@yaks/testing'
import { decode, encode } from 'fast-png'
import { patch } from './printbound-patch.ts'

let png = (channels: number, ...values: number[]) =>
  encode({
    width: values.length / channels,
    height: 1,
    channels,
    data: new Uint8Array(values),
  })

test('masked corrections leave other pixels intact, even under zero alpha', async () => {
  let page = png(4, 33, 18, 2, 0, 0, 0, 0, 255, 12, 13, 14, 128)
  let first = png(4, 99, 99, 99, 0, 255, 0, 0, 128)
  let second = png(4, 0, 0, 255, 255)
  let proof = await patch(page, [
    { bytes: first, x: 0, y: 0 },
    { bytes: second, x: 2, y: 0 },
  ])
  equal([...decode(proof).data], [33, 18, 2, 0, 128, 0, 0, 255, 0, 0, 255, 255])
})

test('a color patch on grayscale or RGB leaves the surrounding shades alone', async () => {
  for (let page of [png(1, 10, 20), png(3, 10, 10, 10, 20, 20, 20)]) {
    let proof = await patch(page, [{
      bytes: png(4, 255, 0, 0, 255),
      x: 1,
      y: 0,
    }])
    equal([...decode(proof).data], [10, 10, 10, 255, 255, 0, 0, 255])
  }
})
