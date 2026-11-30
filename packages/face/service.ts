import { Buffer } from 'node:buffer'
import type { Run } from '@yaks/onnx'
import { InvalidImage, jpeg, pixels } from '@yaks/onnx/image'
import { run as native } from '@yaks/onnx/native'
import { portrait, type Rect } from './geometry.ts'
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

let holding = async (req: Request) => {
  let size = Number(req.headers.get(PHOTO_BYTES))
  if (
    !req.body || !Number.isSafeInteger(size) || size < 1 || size > PHOTO_LIMIT
  ) {
    throw new InvalidImage('Unsupported photo size')
  }
  let data = new Uint8Array(size), at = 0
  for await (let chunk of req.body) {
    if (at + chunk.length > size) {
      throw new InvalidImage('Photo length mismatch')
    }
    data.set(chunk, at)
    at += chunk.length
  }
  if (at != size) throw new InvalidImage('Photo length mismatch')
  return data
}

let bounds = (value: unknown): Rect => {
  let box = value as Rect | null
  if (
    !box || [box.x, box.y, box.w, box.h].some((n) => !Number.isFinite(n)) ||
    box.x < 0 || box.y < 0 || box.w <= 0 || box.h <= 0 ||
    box.x + box.w > 1 + 1e-9 || box.y + box.h > 1 + 1e-9
  ) {
    throw new InvalidImage('Invalid portrait box')
  }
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
        let box = bounds(
          JSON.parse(req.headers.get('x-yak-face-box') ?? 'null'),
        )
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
        let boxes: unknown = JSON.parse(
          req.headers.get('x-yak-face-box') ?? 'null',
        )
        if (!Array.isArray(boxes) || boxes.length > FACE_LIMIT) {
          throw new InvalidImage('Invalid face list')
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
        let box = bounds(
          JSON.parse(req.headers.get('x-yak-face-box') ?? 'null'),
        )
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
      if (error instanceof InvalidAlignment) {
        return new Response(error.message, { status: 422 })
      }
      if (error instanceof InvalidImage) {
        return new Response(
          'Unsupported, damaged or oversized photo or invalid crop',
          { status: 422 },
        )
      }
      throw error
    }
  }
