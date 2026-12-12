// A product's picture for a storefront card: the book mockup() draws from a
// cover the site already shows, made once when the app is released, never on
// a request. An app lists its shots as data and hands the list to `shots`;
// the release reads each cover from the app's own files.
import decodeWebp from '@jsquash/webp/decode.js'
import { geometry, type Product, products } from './layout.ts'
import {
  jpg,
  mockup,
  type Raster,
  raster,
  type Shot as Look,
} from './mockup.ts'

/** One picture: the file it is written to, the book it shows and how it is
 * shot, and the cover it is drawn from, either the whole wrap or only the
 * front's art. */
export type Shot = Omit<Look, 'product'> & {
  file: string
  /** The product's name in `products`. */
  product: string
  /** JPEG quality, 1 to 100. */
  quality?: number
} & ({ wrap: string } | { front: string })

/** An app file's bytes, from the release or the copy the app holds. */
export type Have = (path: string) => Promise<Uint8Array>

/** A PNG's, JPEG's or WebP's pixels. */
export let picture = async (bytes: Uint8Array): Promise<Raster> => {
  let webp = String.fromCharCode(...bytes.subarray(8, 12)) == 'WEBP'
  if (!webp) return raster(bytes)
  let img = await decodeWebp(bytes.slice().buffer)
  return {
    width: img.width,
    height: img.height,
    data: new Uint8Array(img.data.buffer),
  }
}

/// mirror(-2, 5) -> 1
/// mirror(6, 5) -> 3
/** Index `i` folded back into [0, n) at each edge, as a mirror would. */
export let mirror = (i: number, n: number): number => {
  let k = ((i % (2 * n)) + 2 * n) % (2 * n)
  return k < n ? k : 2 * n - 1 - k
}

/** A wrap for `product` around `pages` pages made from the front's art
 * alone: the art fills the front to its trim, cropped to fit, and runs on,
 * mirrored at its edges, over the turn-ins, the spine and the back, as a cover
 * whose front art wraps the spine does. */
export let around = (
  front: Raster,
  product: Product,
  pages: number,
): Raster => {
  let g = geometry(product, pages)
  // Pixels per pt on the wrap: the art covers the trim, its excess cropped
  // evenly from both sides.
  let fit = Math.min(
    front.width / product.width,
    front.height / product.height,
  )
  let ox = (front.width - product.width * fit) / 2
  let oy = (front.height - product.height * fit) / 2
  let width = Math.round(g.width * fit), height = Math.round(g.height * fit)
  let data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    let fy = mirror(Math.round(oy + y - g.edge * fit), front.height)
    for (let x = 0; x < width; x++) {
      let fx = mirror(Math.round(ox + x - g.front * fit), front.width)
      let i = (fy * front.width + fx) * 4
      data.set(front.data.subarray(i, i + 4), (y * width + x) * 4)
    }
  }
  return { width, height, data }
}

/** A file a shot makes: its path among the app's files, and its bytes. */
export type Made = { path: string; bytes: Uint8Array }

/** The files `list` makes, each a JPEG of its book. */
export let shots = (list: Shot[]) => (have: Have): Promise<Made[]> =>
  Promise.all(list.map(async (shot) => {
    let product = products[shot.product]
    if (!product) throw new Error(`${shot.file}: no product ${shot.product}`)
    let wrap = 'wrap' in shot
      ? await picture(await have(shot.wrap))
      : around(await picture(await have(shot.front)), product, shot.pages)
    let img = mockup(wrap, { ...shot, product })
    return { path: shot.file, bytes: jpg(img, shot.quality ?? 86) }
  }))
