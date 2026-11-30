import type { Pixels, Tensors } from '@yaks/onnx'
import type { Rect } from './geometry.ts'
import { PHOTO_SIDE } from './protocol.ts'

let SIDE = 640
let STEP = 512

type Tile = Rect & { scale: number }
let offsets = (length: number) =>
  Array.from(
    { length: Math.max(1, Math.ceil((length - SIDE) / STEP) + 1) },
    (_, i) => Math.min(i * STEP, Math.max(0, length - SIDE)),
  )

/** The complete image at preview scale, then overlapping windows for the
 * small faces in large photos. Tile coordinates are in the scaled image. */
export let tiles = ({ w, h }: Pick<Pixels, 'w' | 'h'>): Tile[] => {
  let long = Math.max(w, h)
  let preview = Math.min(1, SIDE / long)
  let scene = [{
    x: 0,
    y: 0,
    w: Math.ceil(w * preview),
    h: Math.ceil(h * preview),
    scale: preview,
  }]
  if (long <= SIDE) return scene
  let scale = Math.min(1, PHOTO_SIDE / long)
  let width = Math.ceil(w * scale), height = Math.ceil(h * scale)
  for (let y of offsets(height)) {
    for (let x of offsets(width)) {
      scene.push({
        x,
        y,
        w: Math.min(width, SIDE),
        h: Math.min(height, SIDE),
        scale,
      })
    }
  }
  return scene
}

export let pad = (size: number): number => Math.ceil(size / 32) * 32

/** The YuNet tensor is BGR, planar and padded at the bottom and right. */
export let input = (image: Pixels, tile: Tile): Tensors => {
  let w = pad(tile.w), h = pad(tile.h), n = w * h
  let data = new Float32Array(n * 3)
  for (let y = 0; y < tile.h; y++) {
    let sy = Math.min(image.h - 1, Math.floor((tile.y + y + 0.5) / tile.scale))
    for (let x = 0; x < tile.w; x++) {
      let sx = Math.min(
        image.w - 1,
        Math.floor((tile.x + x + 0.5) / tile.scale),
      )
      let i = (sy * image.w + sx) * 3, j = y * w + x
      data[j] = image.rgb[i + 2]
      data[n + j] = image.rgb[i + 1]
      data[n * 2 + j] = image.rgb[i]
    }
  }
  return { input: { type: 'float32', data, dims: [1, 3, h, w] } }
}
