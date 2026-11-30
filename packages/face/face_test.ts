import type { Tensors } from '@yaks/onnx'
import { equal, ok, test } from '@yaks/testing'
import { align, detect, portrait, template } from './mod.ts'
import { clampBox } from './geometry.ts'
import { confident } from './matches.ts'

test('automatic face matching needs both a strong score and a clear lead', () => {
  let [person, other, first, second, third] = Array.from(
    { length: 5 },
    () => crypto.randomUUID(),
  )
  let best = { face: first, person, score: 0.72 }
  let samePerson = { face: second, person, score: 0.71 }
  let alternative = { face: third, person: other, score: 0.61 }
  let rejected = new Set<string>()
  equal(confident([samePerson, alternative, best], rejected), best)
  equal(confident([{ ...best, score: 0.64 }], rejected), undefined)
  equal(confident([best, { ...alternative, score: 0.66 }], rejected), undefined)
  equal(confident([best, alternative], new Set([person])), undefined)
})

test('YuNet suppresses duplicate boxes in an oriented photo', async () => {
  let image = { w: 32, h: 32, rgb: new Uint8Array(32 * 32 * 3) }
  image.rgb.set([1, 2, 3])
  let result = await detect(image, (_model, { input }) => {
    equal(input.dims, [1, 3, 32, 32])
    equal(
      (input.data as Float32Array).filter((p) => p != 0),
      new Float32Array([3, 2, 1]),
    )
    let out: Tensors = {}
    for (let stride of [8, 16, 32]) {
      let n = (32 / stride) ** 2
      for (
        let [part, channels] of [['cls', 1], ['obj', 1], ['bbox', 4], [
          'kps',
          10,
        ]] as const
      ) {
        let data = new Float32Array(n * channels)
        if (stride == 8 && channels == 1) data[5] = data[6] = 1
        if (stride == 8 && part == 'bbox') data[6 * 4] = -1
        out[part + '_' + stride] = {
          type: 'float32',
          dims: [1, n, channels],
          data,
        }
      }
    }
    return Promise.resolve(out)
  })
  equal(result, [{
    box: { x: 0.125, y: 0.125, w: 0.25, h: 0.25 },
    score: 1,
  }])
})

test('a portrait includes extra room beneath the face and stays inside the photo', () => {
  equal(portrait({ x: 0, y: 0, w: 0.25, h: 0.5 }, { w: 200, h: 100 }), {
    x: 0,
    y: 0,
    w: 70,
    h: 83,
  })
})

test('crop selections crossing or outside the photo clamp to its edges', () => {
  equal(clampBox({ x: -0.25, y: 2, w: 0.5, h: 0.25 }), {
    x: 0,
    y: 0.75,
    w: 0.25,
    h: 0.25,
  })
  equal(clampBox({ x: 0, y: 0, w: 0, h: 0.25 }), null)
})

test('alignment reverses translation, rotation and scale when sampling', () => {
  let source = ({ x, y }: { x: number; y: number }) => ({
    x: 200 - y * 2,
    y: 140 + x * 2,
  })
  let pick = align(template.map(source))
  let expected = source({ x: 50, y: 55 })
  let actual = pick({ x: 50, y: 55 })
  ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1e-9)
})
