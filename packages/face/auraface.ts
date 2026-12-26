import type { Embedder, ImageInput } from '@yaks/embedding'
import type { Model, Pixels, Run } from '@yaks/onnx'
import { pixels } from '@yaks/onnx/image'
import { ALIGNMENT_FAILURE, FACE_MODEL, PHOTO_SIDE } from './protocol.ts'
import { align, InvalidLandmarks } from './align.ts'
import { type Point, portrait, type Rect } from './geometry.ts'
import { detectGeometry, type Geometry } from './yunet.ts'

export let aura: Model = {
  url: new URL('./auraface.onnx', import.meta.url).href,
  sha256: 'a7933ea5330113b01c9b60351d8f4c33003f145d8470ac5f0e52ee2effe25c60',
  // As many as packages/onnx/Dockerfile splits it into, a layer each.
  pieces: 8,
}

let window = (image: Pixels, { x, y, w, h }: Rect): Pixels => {
  let rgb = new Uint8Array(w * h * 3)
  for (let row = 0; row < h; row++) {
    let from = ((y + row) * image.w + x) * 3
    rgb.set(image.rgb.subarray(from, from + w * 3), row * w * 3)
  }
  return { w, h, rgb }
}

let overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

let same = (a: Rect, b: Rect) => {
  let both = overlap(a, b)
  return both / (a.w * a.h + b.w * b.h - both)
}

let nearest = (face: Rect, candidates: Geometry[]) => {
  let overlap = 0.35
  let best: Geometry | undefined
  for (let candidate of candidates) {
    let score = same(candidate.box, face)
    if (score < overlap) continue
    best = candidate
    overlap = score
  }
  return best
}

let pointValue = (image: Pixels, x: number, y: number, c: number) =>
  x >= 0 && x < image.w && y >= 0 && y < image.h
    ? image.rgb[(y * image.w + x) * 3 + c]
    : 0

let pixel = (image: Pixels, { x, y }: Point, c: number) => {
  let left = Math.floor(x), top = Math.floor(y)
  let tx = x - left, ty = y - top
  let at = (u: number, v: number) => pointValue(image, u, v, c)
  return (at(left, top) * (1 - tx) + at(left + 1, top) * tx) * (1 - ty) +
    (at(left, top + 1) * (1 - tx) + at(left + 1, top + 1) * tx) * ty
}

/** Preprocess the aligned 112×112 crop as planar RGB for AuraFace. */
export let aligned = (
  image: Pixels,
  points: readonly Point[],
): Float32Array => {
  let sample = align(points)
  let size = 112, plane = size * size
  let data = new Float32Array(3 * plane)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let source = sample({ x, y })
      let at = y * size + x
      for (let c = 0; c < 3; c++) {
        data[c * plane + at] = (pixel(image, source, c) - 127.5) / 127.5
      }
    }
  }
  return data
}

/** Embed the selected face. Its landmark map and aligned pixels are local
 * to this call; only the vector is returned to the caller. */
let embed = async (
  image: Pixels,
  points: Point[],
  run: Run,
): Promise<Float32Array | null> => {
  let data: Float32Array
  try {
    data = aligned(image, points)
  } catch (error) {
    if (error instanceof InvalidLandmarks) return null
    throw error
  }
  let out = await run(aura, {
    data: { type: 'float32', dims: [1, 3, 112, 112], data },
  })
  let vector = Object.values(out)[0]?.data
  if (
    !(vector instanceof Float32Array) || vector.length != 512 ||
    !vector.every(Number.isFinite)
  ) {
    throw new Error('Unexpected AuraFace output')
  }
  return vector
}

/** Retry with the original scan's framing if the tighter crop loses a face. */
export let representations = (image: Pixels, run: Run) => {
  let geometry: Promise<Geometry[]> | undefined
  return async (face: Rect): Promise<Float32Array | null> => {
    let r = portrait(face, image)
    let crop = window(image, r)
    let target = {
      x: (face.x * image.w - r.x) / r.w,
      y: (face.y * image.h - r.y) / r.h,
      w: face.w * image.w / r.w,
      h: face.h * image.h / r.h,
    }
    let chosen = nearest(target, await detectGeometry(crop, run))
    if (chosen) {
      let vector = await embed(crop, chosen.landmarks, run)
      if (vector) return vector
    }
    let original = nearest(
      face,
      await (geometry ??= detectGeometry(image, run)),
    )
    return original ? await embed(image, original.landmarks, run) : null
  }
}

/** Embed a face using landmarks kept inside the inference service. */
export let represent = (image: Pixels, face: Rect, run: Run) =>
  representations(image, run)(face)

export class InvalidAlignment extends Error {}

export let recognizer = (face: Rect, run: Run): Embedder<ImageInput> => ({
  model: FACE_MODEL,
  embed: async ({ bytes }) => {
    let vector = await represent(await pixels(bytes, PHOTO_SIDE), face, run)
    if (!vector) throw new InvalidAlignment(ALIGNMENT_FAILURE)
    return vector
  },
})
