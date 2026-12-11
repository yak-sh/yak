/**
 * The filter shader's arithmetic on the CPU, and the size a photo is drawn at.
 *
 * {@link shade} is what the WebGL fragment shader in `./draw` computes, a
 * pixel at a time over RGBA bytes: the color matrix, then the vignette. It is
 * the reference the shader is written against, and what draws where a browser
 * has no WebGL.
 * @module
 */
import type { Uniforms } from './filters.ts'

// GLSL's smoothstep.
let smooth = (lo: number, hi: number, x: number) => {
  let t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/// [falloff(0.5, 0.5, 0.5), falloff(0.5, 0, 0)] -> [1, 0.5]
/** The light a vignette leaves at a point, `x` and `y` from 0 to 1 across the
 * photo: all of it inside the middle, falling toward the corners. */
export let falloff = (vignette: number, x: number, y: number): number =>
  1 - vignette * smooth(0.35, 1, Math.hypot(x - 0.5, y - 0.5) * Math.SQRT2)

/// let half = { matrix: [.5, 0, 0, 0, 0, .5, 0, 0, 0, 0, .5, 0], vignette: 0 }
/// shade(new Uint8ClampedArray([200, 100, 0, 255]), 1, 1, half)
///   -> new Uint8ClampedArray([100, 50, 0, 255])
/** RGBA bytes, `width` by `height`, filtered in place. */
export let shade = (
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  { matrix: m, vignette }: Uniforms,
): Uint8ClampedArray => {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let i = (y * width + x) * 4
      let [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]]
      let light = vignette
        ? falloff(vignette, (x + .5) / width, (y + .5) / height)
        : 1
      for (let c = 0; c < 3; c++) {
        let row = c * 4
        pixels[i + c] = light *
          (m[row] * r + m[row + 1] * g + m[row + 2] * b + m[row + 3] * 255)
      }
    }
  }
  return pixels
}

/** The most a photo is drawn at: its longest side, and its pixels. */
export type Bound = { side?: number; pixels?: number }

/// fit(8064, 6048, { side: 4096 }) -> { width: 4096, height: 3072 }
/// fit(800, 600, { side: 4096 }) -> { width: 800, height: 600 }
/// fit(6000, 4000, { pixels: 6_000_000 }) -> { width: 3000, height: 2000 }
/** A photo's size scaled down to a bound, keeping its shape; never up. */
export let fit = (
  width: number,
  height: number,
  { side = Infinity, pixels = Infinity }: Bound = {},
): { width: number; height: number } => {
  let scale = Math.min(
    1,
    side / Math.max(width, height),
    Math.sqrt(pixels / (width * height)),
  )
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
  }
}
