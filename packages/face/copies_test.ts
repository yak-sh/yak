import { equal, ok, test } from '@yaks/testing'
import { alignment, signature } from './copies.ts'

let sample = (x: number, y: number) =>
  122 + 35 * Math.sin(x * 19 + y * 8) + 32 * Math.cos(y * 32 - x * 7) +
  46 * Math.sin((x - 0.4) * (x - 0.4) * 43 + y * 6)

let frame = (
  width: number,
  height: number,
  render: (x: number, y: number) => number,
) => ({
  aspect: width / height,
  image: Uint8Array.fromBase64(signature({
    width,
    height,
    channels: 1,
    data: Uint8Array.from(
      { length: width * height },
      (_, i) =>
        render(
          (i % width + 0.5) / width,
          (Math.floor(i / width) + 0.5) / height,
        ),
    ),
  })),
})

let original = frame(80, 80, sample)
let smaller = frame(64, 64, (x, y) => 20 + 0.8 * sample(x, y))
let crop = frame(80, 80, (x, y) => sample(0.2 + x * 0.6, 0.1 + y * 0.6))
let unrelated = frame(80, 80, (x, y) => sample(y, 1 - x))

test('a photo copy survives resizing and a change in exposure', () => {
  equal(alignment(original, smaller), { x: 0, y: 0, w: 1, h: 1 })
})

test('matching the area around a face verifies a crop and rejects a different image', () => {
  let seed = {
    from: { x: 0.3, y: 0.2, w: 0.12, h: 0.12 },
    to: { x: 0.2 + 0.3 * 0.6, y: 0.1 + 0.2 * 0.6, w: 0.072, h: 0.072 },
  }
  let map = alignment(crop, original, seed)
  ok(map && Math.abs(map.w - 0.6) < 0.04)
  equal(alignment(crop, unrelated, seed), undefined)
})
