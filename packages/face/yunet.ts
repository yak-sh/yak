import type { Model, Pixels, Run, Tensors } from '@yaks/onnx'
import { type Detection, distinct, normalized } from './geometry.ts'
import { input, pad, tiles } from './tiles.ts'

import weights from './yunet.json' with { type: 'json' }

/** The pruned YuNet graph has only score and rectangle outputs. */
export let yunet: Model = {
  url: new URL('./yunet-boxes.onnx', import.meta.url).href,
  sha256: weights.boxes,
}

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
): Detection[] => {
  let faces: Detection[] = []
  for (let stride of strides) {
    let columns = pad(tile.w) / stride, rows = pad(tile.h) / stride
    let n = columns * rows
    let cls = floats(out, 'cls_' + stride, n)
    let obj = floats(out, 'obj_' + stride, n)
    let box = floats(out, 'bbox_' + stride, n * 4)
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
        score,
      })
    }
  }
  return faces
}

/** Detect faces in an oriented photo. Coordinates are fractions of the
 * oriented image width and height. */
export let detect = async (image: Pixels, run: Run): Promise<Detection[]> => {
  let faces: Detection[] = []
  for (let tile of tiles(image)) {
    faces.push(...decode(await run(yunet, input(image, tile)), tile))
  }
  return distinct(faces, MAX_FACES).map((face) => normalized(face, image))
}
