import { holding } from '@yaks/blob/stream'
import { Busy, CallError } from '@yaks/tools/errors'
import {
  ALIGNMENT_FAILURE,
  CROP_LIMIT,
  FACE_LIMIT,
  type Found,
  INDEX_RECORD,
  INFERENCE_TIMEOUT,
  type Photo,
  photoInput,
  type Photos,
  VECTOR_BYTES,
} from './protocol.ts'

export type Fetch = (request: Request) => Promise<Response>

export let busyAfter = (response: Response): number | undefined => {
  let seconds = Number(response.headers.get('retry-after'))
  return response.status == 503 && Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000
    : undefined
}

let call = async (fetch: Fetch, path: string, photo: Photo, box?: string) => {
  let { headers, body } = photoInput(photo)
  let req = new Request('http://onnx' + path, {
    method: 'POST',
    headers: {
      ...headers,
      ...box ? { 'x-yak-face-box': box } : {},
    },
    body,
    signal: AbortSignal.timeout(INFERENCE_TIMEOUT),
  })
  let res = await fetch(req)
  let delay = busyAfter(res)
  if (delay) {
    await res.body?.cancel()
    throw new Busy(
      `Face inference is busy. Retry in ${Math.ceil(delay / 1000)} seconds.`,
      delay,
    )
  }
  if (res.status == 422) {
    let why = (await res.text()).slice(0, 200)
    if (
      path == '/embed' && (why == ALIGNMENT_FAILURE ||
        why ==
          'Could not align the selected face. Try a clearer photo of the face.')
    ) {
      throw new CallError(
        'alignment',
        ALIGNMENT_FAILURE,
        'This can happen when the face is too small, side-on or blurred. Skip this face, or set the photo aside from review with faces_set_aside{}.',
      )
    }
    throw new CallError('photo', why)
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel()
    throw new Error(`ONNX service returned ${res.status}`)
  }
  return res.body
}

let lines = async function* (
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Found> {
  let rest = '', count = 0
  let decoder = new TextDecoder('utf-8', { fatal: true })
  for await (let part of body) {
    rest += decoder.decode(part, { stream: true })
    let end: number
    while ((end = rest.indexOf('\n')) >= 0) {
      if (++count > FACE_LIMIT || end > CROP_LIMIT) {
        throw new Error('ONNX scan response exceeded its bounds')
      }
      yield JSON.parse(rest.slice(0, end)) as Found
      rest = rest.slice(end + 1)
    }
    if (rest.length > CROP_LIMIT) {
      throw new Error('ONNX scan response is oversized')
    }
  }
  if (rest || decoder.decode()) {
    throw new Error('ONNX scan response ended mid-record')
  }
}

let into = async (stream: ReadableStream<Uint8Array>, limit: number) => {
  let value = await holding({ stream }, limit)
  if (value instanceof Uint8Array) return value
  await value.stream.cancel()
  throw new Error('ONNX returned an oversized response')
}

/** An app host's client for the private inference service. */
export let photos = (fetch: Fetch): Photos => ({
  scan: async function* (photo, crop) {
    yield* lines(await call(fetch, '/scan?crop=' + crop, photo))
  },
  crop: async (photo, box) =>
    await into(
      await call(fetch, '/crop', photo, JSON.stringify(box)),
      CROP_LIMIT,
    ),
  embed: async (photo, box) => {
    let bytes = await into(
      await call(fetch, '/embed', photo, JSON.stringify(box)),
      VECTOR_BYTES,
    )
    if (bytes.byteLength != VECTOR_BYTES) {
      throw new Error('Invalid AuraFace vector size')
    }
    return new Float32Array(bytes.buffer)
  },
  index: async (photo, boxes) => {
    let size = boxes.length * INDEX_RECORD
    let bytes = await into(
      await call(fetch, '/index', photo, JSON.stringify(boxes)),
      size,
    )
    if (bytes.byteLength != size) throw new Error('Invalid face index size')
    return boxes.map((_, i) => {
      let offset = i * INDEX_RECORD
      let status = bytes[offset]
      if (status == 0) return null
      if (status != 1) throw new Error('Invalid face index record')
      return new Float32Array(
        bytes.slice(offset + 1, offset + INDEX_RECORD).buffer,
      )
    })
  },
})
