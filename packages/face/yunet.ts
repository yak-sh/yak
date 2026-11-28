import type { Model, Pixels, Run, Tensors } from '@yaks/onnx'
import { type Detection, distinct, normalized, type Point } from './geometry.ts'
import { input, pad, tiles } from './tiles.ts'

import weights from './yunet.json' with { type: 'json' }

/** The pruned YuNet graph has only score and rectangle outputs. */
export let yunet: Model = {
  url: new URL('./yunet-boxes.onnx', import.meta.url).href,
  sha256: weights.boxes,
}

let geometryModel: Model = {
  url: new URL('./yunet-geometry.onnx', import.meta.url).href,
  sha256: weights.sha256,
}

export type Geometry = Detection & { landmarks: Point[] }
type Located = Detection & { landmarks?: Point[] }

let strides = [8, 16, 32]
let threshold = 0.8
let MAX_FACES = 100
let scoreOf = (x: number) => Math.min(1, Math.max(0, x))

let floats = (out: Tensors, key: string, size: number) => {
  let data = out[key]?.data
  if (!(data instanceof Float32Array) || data.length != size) {
    throw new Error(`Unexpected YuNet output ${key}`)
  }
  return data
}

/** Decode one tile's YuNet tensors back to original pixel coordinates. */
export let decode = (
  out: Tensors,
  tile: ReturnType<typeof tiles>[number],
  geometry = false,
): Located[] => {
  let faces: Located[] = []
  for (let stride of strides) {
    let columns = pad(tile.w) / stride, rows = pad(tile.h) / stride
    let n = columns * rows
    let cls = floats(out, 'cls_' + stride, n)
    let obj = floats(out, 'obj_' + stride, n)
    let box = floats(out, 'bbox_' + stride, n * 4)
    let kps = geometry ? floats(out, 'kps_' + stride, n * 10) : undefined
    for (let i = 0; i < n; i++) {
      let score = Math.sqrt(scoreOf(cls[i]) * scoreOf(obj[i]))
      if (!(score >= threshold)) continue
      let col = i % columns, row = Math.floor(i / columns)
      let cx = (col + box[i * 4]) * stride, cy = (row + box[i * 4 + 1]) * stride
      if (cx < 0 || cy < 0 || cx >= tile.w || cy >= tile.h) continue
      let w = Math.exp(box[i * 4 + 2]) * stride
      let h = Math.exp(box[i * 4 + 3]) * stride
      if (!Number.isFinite(w + h) || !w || !h) continue
      faces.push({
        box: {
          x: (cx - w / 2 + tile.x) / tile.scale,
          y: (cy - h / 2 + tile.y) / tile.scale,
          w: w / tile.scale,
          h: h / tile.scale,
        },
        ...kps
          ? {
            landmarks: Array.from({ length: 5 }, (_, j) => ({
              x: ((col + kps[i * 10 + j * 2]) * stride + tile.x) / tile.scale,
              y: ((row + kps[i * 10 + j * 2 + 1]) * stride + tile.y) /
                tile.scale,
            })),
          }
          : {},
        score,
      })
    }
  }
  return faces
}

let found = async (
  image: Pixels,
  run: Run,
  model: Model,
  geometry: boolean,
) => {
  let faces: Located[] = []
  for (let tile of tiles(image)) {
    faces.push(...decode(await run(model, input(image, tile)), tile, geometry))
  }
  return distinct(faces, MAX_FACES)
}

/** Detect faces in an oriented photo with the boxes-only model. */
export let detect = async (image: Pixels, run: Run): Promise<Detection[]> =>
  (await found(image, run, yunet, false)).map((face) => normalized(face, image))

/** The private recognition pass. Landmarks are in source pixels. */
export let detectGeometry = async (
  image: Pixels,
  run: Run,
): Promise<Geometry[]> =>
  (await found(image, run, geometryModel, true)).flatMap((face) =>
    face.landmarks
      ? [{ ...normalized(face, image), landmarks: face.landmarks }]
      : []
  )
