import sharp from 'sharp'
import type { Pixels } from './mod.ts'

/** Invalid or unsupported raster input. */
export class InvalidImage extends Error {}

let PIXELS = 48_000_000
let raster = new Set(['jpeg', 'png', 'webp', 'tiff', 'gif', 'heif'])

/** Read one oriented frame as RGB. JPEG EXIF orientation is applied before
 * coordinates are handed to a model. */
export let pixels = async (
  bytes: Uint8Array,
  side?: number,
): Promise<Pixels> => {
  try {
    let source = sharp(bytes, { limitInputPixels: PIXELS })
    let { format } = await source.metadata()
    if (!format || !raster.has(format)) throw new InvalidImage()
    source.autoOrient()
    if (side) {
      source.resize({
        width: side,
        height: side,
        fit: 'inside',
        withoutEnlargement: true,
      })
    }
    let { data, info } = await source.toColourspace('srgb')
      .flatten({ background: '#fff' }).raw().toBuffer({
        resolveWithObject: true,
      })
    return { w: info.width, h: info.height, rgb: data }
  } catch (error) {
    if (error instanceof InvalidImage) throw error
    if (
      error instanceof Error &&
      /Input |image |JPEG |PNG |TIFF |heif|webp/i.test(error.message)
    ) {
      throw new InvalidImage('Unsupported, damaged or oversized photo', {
        cause: error,
      })
    }
    throw error
  }
}

/** Encode one rectangle of decoded pixels as a JPEG portrait. */
export let jpeg = (
  { rgb, w, h }: Pixels,
  { x, y, w: width, h: height }: { x: number; y: number; w: number; h: number },
): Promise<Uint8Array> =>
  sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .extract({ left: x, top: y, width, height })
    .resize({
      width: 640,
      height: 640,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 87 }).toBuffer()
