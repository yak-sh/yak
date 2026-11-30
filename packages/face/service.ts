import { Buffer } from 'node:buffer'
import type { Run } from '@yaks/onnx'
import { InvalidImage, jpeg, pixels } from '@yaks/onnx/image'
import { run as native } from '@yaks/onnx/native'
import { clampBox, portrait, type Rect } from './geometry.ts'
import {
  FACE_LIMIT,
  type Found,
  INDEX_RECORD,
  PHOTO_BYTES,
  PHOTO_LIMIT,
  PHOTO_SIDE,
} from './protocol.ts'
import { detect } from './yunet.ts'
import { InvalidAlignment, recognizer, representations } from './auraface.ts'

let binary = (bytes: Uint8Array) =>
  new Response(
    bytes as Uint8Array<ArrayBuffer>,
    { headers: { 'content-type': 'application/octet-stream' } },
  )

class PhotoRefusal extends Error {}

let holding = async (req: Request) => {
  let size = Number(req.headers.get(PHOTO_BYTES))
  if (
    !req.body || !Number.isSafeInteger(size) || size < 1 || size > PHOTO_LIMIT
  ) {
    throw new PhotoRefusal(
      'The photo could not be read at this size. Upload a smaller JPEG or WebP and try again.',
    )
  }
  let data = new Uint8Array(size), at = 0
  for await (let chunk of req.body) {
    if (at + chunk.length > size) {
      throw new PhotoRefusal('The photo is incomplete. Upload it again.')
    }
    data.set(chunk, at)
    at += chunk.length
  }
  if (at != size) {
    throw new PhotoRefusal('The photo is incomplete. Upload it again.')
  }
  return data
}

let selection = () => new PhotoRefusal('Choose a face on the photo again.')

let requested = (req: Request): unknown => {
  try {
    return JSON.parse(req.headers.get('x-yak-face-box') ?? 'null')
  } catch {
    throw selection()
  }
}

let bounds = (value: unknown): Rect => {
  let box = clampBox(value as Rect | null)
  if (!box) throw selection()
  return box
}

let stream = (found: AsyncIterable<Found>) => {
  let rows = found[Symbol.asyncIterator](), encode = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      let next = await rows.next()
      if (next.done) out.close()
      else out.enqueue(encode.encode(JSON.stringify(next.value) + '\n'))
    },
    async cancel() {
      await rows.return?.()
    },
  })
}

/** Serve the model and image transformations used by the app-store tools.
 * The app host is responsible for access, storage and metering. */
export let service =
  (run: Run = native): (req: Request) => Promise<Response> => async (req) => {
    if (req.method == 'HEAD') return new Response(null)
    let { pathname, searchParams } = new URL(req.url)
    if (
      req.method != 'POST' ||
      !['/scan', '/crop', '/embed', '/index'].includes(pathname)
    ) {
      return new Response(null, { status: 404 })
    }
    try {
      let bytes = await holding(req)
      if (pathname == '/embed') {
        let box = bounds(requested(req))
        let vector = await recognizer(box, run).embed({
          bytes,
          mediaType: 'image/*',
        })
        return binary(
          new Uint8Array(
            vector.buffer,
            vector.byteOffset,
            vector.byteLength,
          ),
        )
      }
      let image = await pixels(bytes, PHOTO_SIDE)
      if (pathname == '/index') {
        let boxes = requested(req)
        if (!Array.isArray(boxes) || boxes.length > FACE_LIMIT) {
          throw new PhotoRefusal(
            `Send a list of up to ${FACE_LIMIT} face selections.`,
          )
        }
        let answer = new Uint8Array(boxes.length * INDEX_RECORD)
        let represent = representations(image, run)
        for (let [i, box] of boxes.map(bounds).entries()) {
          let vector = await represent(box)
          if (!vector) continue
          let offset = i * INDEX_RECORD
          answer[offset] = 1
          answer.set(
            new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength),
            offset + 1,
          )
        }
        return binary(answer)
      }
      if (pathname == '/crop') {
        let box = bounds(requested(req))
        let bytes = await jpeg(image, portrait(box, image))
        return new Response(bytes as Uint8Array<ArrayBuffer>, {
          headers: { 'content-type': 'image/jpeg' },
        })
      }
      let faces = await detect(image, run)
      let crop = searchParams.get('crop') == 'true'
      let found = async function* (): AsyncGenerator<Found> {
        for (let detection of faces.slice(0, FACE_LIMIT)) {
          yield crop
            ? {
              detection,
              jpeg: Buffer.from(
                await jpeg(image, portrait(detection.box, image)),
              ).toString('base64'),
            }
            : { detection }
        }
      }
      return new Response(stream(found()), {
        headers: { 'content-type': 'application/x-ndjson' },
      })
    } catch (error) {
      if (error instanceof PhotoRefusal) {
        return new Response(error.message, { status: 422 })
      }
      if (error instanceof InvalidAlignment) {
        return new Response(
          `${error.message}. Try a clearer photo of the face.`,
          {
            status: 422,
          },
        )
      }
      if (error instanceof InvalidImage) {
        return new Response(
          'The photo could not be decoded. Export a smaller JPEG or WebP and upload it again.',
          { status: 422 },
        )
      }
      throw error
    }
  }
