import { encode } from 'fast-png'
import { mediaTypeOf, sizeOf } from '@yaks/blob'
import { type Bundle, sha256 } from '@yaks/graph'
import { type Binding, json, type Store } from '@yaks/store'
import { type Who } from '@yaks/store/caller'
import type { Generator } from './atelier.ts'
import type { Art } from './model.ts'
import { puzzlePdf } from './puzzle-pdf.ts'

export type Runtime = {
  preview: boolean
  font: string
  model: string
  story_model?: string
}
export let settings = async (db: Store): Promise<Runtime> => {
  let [row] = await db.query('.coloring_runtime&?coloring_runtime')
  return {
    preview: true,
    font: '',
    model: 'gpt-image-2.6-sunburst',
    ...(row?.coloring_runtime as Partial<Runtime> ?? {}),
  }
}
export let put = async (
  app: Binding,
  caller: Who,
  bytes: Uint8Array | ReadableStream<Uint8Array>,
  mime: string,
): Promise<Omit<Art, 'input'>> => {
  let query = new URLSearchParams()
  if (caller.person) query.set('buyer', caller.person)
  if (caller.via) query.set('via', caller.via)
  let result = await json<{ eid: string }>(
    await app.fetch('/pay/artifacts?' + query, {
      method: 'POST',
      headers: { 'content-type': mime, 'x-yak-name': 'CrayonBloom artwork' },
      body: bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes,
    }),
  )
  return { blob: result.eid, hash: result.eid, mime }
}
export let checkedImage = (bytes: Uint8Array, size: string) => {
  let image = mediaTypeOf(bytes) == 'image/png' && sizeOf(bytes)
  if (!image) throw new Error('The image provider did not return a PNG.')
  if (`${image.w}x${image.h}` !== size) {
    throw new Error(
      'The image provider returned a different size than requested. Your saved pages are kept.',
    )
  }
}

// Read the IHDR and chunk headers while copying the generated artifact.
// Chunk data passes through without inflation.
let sized = (size: string) => {
  let header = new Uint8Array(33), view = new DataView(header.buffer)
  let width = header.length, read = 0, skip = 0
  let data = false, end = false
  let frame = () => {
    if (width == header.length) {
      checkedImage(header, size)
      if (view.getUint32(8) != 13) throw new Error('Invalid PNG header length.')
      width = 8
      return
    }
    let length = view.getUint32(0)
    let type = view.getUint32(4)
    if (type == 0x49444154) data = true // IDAT
    if (type == 0x49454e44) { // IEND
      if (length || !data) throw new Error('Invalid PNG end chunk.')
      end = true
    }
    skip = length + 4 // payload and CRC
  }
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      let at = 0
      while (at < chunk.length) {
        if (skip) {
          let n = Math.min(skip, chunk.length - at)
          at += n
          skip -= n
          continue
        }
        if (end) break
        let head = chunk.subarray(at, at + width - read)
        header.set(head, read)
        at += head.length
        read += head.length
        if (read == width) {
          frame()
          read = 0
        }
      }
      out.enqueue(chunk)
    },
    flush() {
      if (!end || skip) throw new Error('The PNG artwork is incomplete.')
    },
  })
}
let sample = (seed: number) => {
  let width = 2400,
    height = 3040,
    data = new Uint8Array(width * height).fill(255)
  let stroke = (left: number, right: number, y: number) => {
    data.fill(
      0,
      y * width + Math.max(0, Math.floor(left)),
      y * width + Math.min(width, Math.ceil(right)),
    )
  }
  let ellipse = (cx: number, cy: number, rx: number, ry: number) => {
    for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
      let dy = y - cy,
        outer = rx * Math.sqrt(Math.max(0, 1 - dy * dy / (ry * ry)))
      let inner = Math.abs(dy) >= ry - 12
        ? 0
        : (rx - 12) * Math.sqrt(1 - dy * dy / ((ry - 12) * (ry - 12)))
      stroke(cx - outer, cx - inner, y)
      stroke(cx + inner, cx + outer, y)
    }
  }
  ellipse(1200, 1380, 640, 650)
  ellipse(760 + seed % 700, 1140, 132, 135)
  for (let y = 2328; y < 2340; y++) stroke(240, 2160, y)
  return encode({ width, height, data, channels: 1, depth: 8 })
}
export let generation = (
  db: Store,
  app: Binding,
  caller: Who,
  runtime: Runtime,
): Generator => ({
  request(job, prompt, refs) {
    let entries: Bundle[] = refs.map((ref, index) => ({
      entity: { eid: crypto.randomUUID() },
      entry: { session: job, seq: index + 1 },
      content: { body: ref.label },
      attachment: { artifact: ref.blob, audience: 'model' },
    }))
    return [...entries, {
      entity: { eid: crypto.randomUUID() },
      entry: { session: job, seq: refs.length + 1 },
      content: { body: prompt },
      ...(!runtime.preview
        ? {
          using: { provider: 'openai', model: runtime.model },
          sending: {
            input: {
              size: '2400x3040',
              quality: 'medium',
              output_format: 'png',
            },
          },
        }
        : {}),
    }]
  },
  async result(job) {
    if (runtime.preview) {
      let [row] = await db.query(`.entity.eid=${job}&?page_job`)
      let input = String((row?.page_job as { input: string }).input)
      return {
        artwork: await put(
          app,
          caller,
          sample(parseInt(sha256(input).slice(0, 6), 16)),
          'image/png',
        ),
      }
    }
    let [session] = await db.query(`.entity.eid=${job}&?session&?failed`)
    if (session?.failed) {
      return {
        error: String(
          (session.failed as { reason?: string }).reason ??
            'This artwork attempt failed. Your completed pages are kept.',
        ),
      }
    }
    let rows = await db.query(
      `.entry.session=${job}&?attachment&?refusal&?output&?failed&?interrupted`,
    )
    // A model call the store's restart cut off (a deploy reaching it) fails
    // its transcript at an entry; it was never the person's to see.
    let cut = rows.find((row) => row.failed)
    if (cut) {
      return {
        error:
          'This artwork attempt was interrupted. Your completed pages are kept.',
        ...cut.interrupted ? { interrupted: true } : {},
      }
    }
    let declined = rows.find((row) => row.refusal)
    if (declined) {
      return {
        error: String(
          (declined.refusal as { message?: string }).message ??
            'The artwork could not be drawn. Your completed pages are kept.',
        ),
      }
    }
    let output = rows.find((row) => row.output && row.attachment)
    if (!output) return {}
    let artifact = String((output.attachment as { artifact: string }).artifact)
    let bytes = await app.fetch('/blob/' + artifact)
    if (!bytes.ok) {
      throw new Error('Completed artwork could not be read: ' + bytes.status)
    }
    if (!bytes.body) throw new Error('Completed artwork has no body.')
    let completed = bytes.body.pipeThrough(sized('2400x3040'))
    return {
      artwork: await put(
        app,
        caller,
        completed,
        bytes.headers.get('content-type') ?? 'image/png',
      ),
    }
  },
})
export let puzzle =
  (app: Binding, caller: Who, runtime: Runtime) =>
  async (activity: string, age: string, text: string, seed: number) => {
    if (!runtime.font) {
      throw new Error(
        'The CrayonBloom typography font has not been provisioned.',
      )
    }
    let font = await app.fetch('/pay/artifacts/' + runtime.font)
    if (!font.ok) {
      throw new Error(
        'The saved typography font could not be read: ' + font.status,
      )
    }
    let bytes = await puzzlePdf(
      activity,
      age,
      text,
      seed,
      new Uint8Array(await font.arrayBuffer()),
    )
    return await put(app, caller, bytes, 'application/pdf')
  }
