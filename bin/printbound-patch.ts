// Apply all the registered, masked corrections to the fresh drawing in one
// pass. Transparent pixels must leave even a transparent original's RGB alone.
import { holding, sizeOf } from '@yaks/blob'
import { decode, encode } from 'fast-png'
import { z } from 'zod'

let pixels = (bytes: Uint8Array, masked = false) => {
  let size = sizeOf(bytes)
  if (!size || size.w * size.h > 10_000_000) throw Error('Expected a page PNG')
  let { width, height, data, depth, channels: n, palette, transparency } =
    decode(bytes)
  if (depth != 8 || palette || transparency) {
    throw Error('Use an 8-bit grayscale, RGB or RGBA PNG')
  }
  if (masked && n % 2) throw Error('Each correction needs an alpha mask')
  let rgba = new Uint8Array(width * height * 4)
  for (let i = 0, j = 0; i < data.length; i += n, j += 4) {
    rgba[j] = data[i]
    rgba[j + 1] = data[i + (n > 2 ? 1 : 0)]
    rgba[j + 2] = data[i + (n > 2 ? 2 : 0)]
    rgba[j + 3] = n % 2 ? 255 : data[i + n - 1]
  }
  return { width, height, data: rgba, channels: 4 }
}

type Layer = { bytes: Uint8Array; x: number; y: number }
export let patch = async (
  original: Uint8Array,
  layers: AsyncIterable<Layer> | Layer[],
) => {
  let page = pixels(original)
  for await (let { bytes, x, y } of layers) {
    let layer = pixels(bytes, true)
    if (
      x < 0 || y < 0 || x + layer.width > page.width ||
      y + layer.height > page.height
    ) {
      throw Error('The correction extends beyond the page')
    }
    for (let i = 0; i < layer.width * layer.height; i++) {
      // Source over, truncating 8-bit colors like ImageMagick.
      let at = 4 * i, a = layer.data[at + 3] * 255
      if (!a) continue
      let to = 4 *
        ((y + Math.floor(i / layer.width)) * page.width + x + i % layer.width)
      let b = page.data[to + 3] * (255 - layer.data[at + 3])
      for (let c = 0; c < 3; c++) {
        page.data[to + c] = Math.floor(
          (layer.data[at + c] * a + page.data[to + c] * b) / (a + b),
        )
      }
      page.data[to + 3] = Math.round((a + b) / 255)
    }
  }
  return encode(page)
}

let read = async (file: string) => {
  let bytes = await holding(
    { stream: (await Deno.open(file)).readable },
    32 * 1024 * 1024,
  )
  if (bytes instanceof Uint8Array) return bytes
  await bytes.stream.cancel()
  throw Error(`${file} exceeds 32 MiB`)
}
async function* layers(args: string[]) {
  let offset = z.coerce.number().int().nonnegative()
  while (args.length) {
    let [file, x, y] = z.tuple([z.string(), offset, offset]).parse(
      args.splice(0, 3),
    )
    yield { bytes: await read(file), x, y }
  }
}

if (import.meta.main) {
  let [id, output, ...args] = Deno.args
  if (!/^[\w-]+$/.test(id) || !args.length) {
    throw Error('Expected ID OUTPUT.png PATCH.png X Y [...]')
  }
  let fixed = await patch(await read(`originals/${id}.png`), layers(args))
  await Deno.writeFile(output, fixed, { createNew: true })
}
