import type { Detection, Rect } from './geometry.ts'

export const PHOTO_LIMIT: number = 32 * 1024 * 1024
export const PHOTO_SIDE: number = 1920
export const INFERENCE_TIMEOUT: number = 60_000
export const COPY_LIMIT: number = 12 * 1024 * 1024
export const CROP_LIMIT: number = 2 * 1024 * 1024
export const FACE_LIMIT: number = 100
export const VECTOR_BYTES: number = 512 * Float32Array.BYTES_PER_ELEMENT
/** One vector slot and one presence byte per requested box. */
export const INDEX_RECORD: number = VECTOR_BYTES + 1
export const ALIGNMENT_FAILURE: string =
  'The detector could not recover usable facial landmarks for the selected face in the crop or the full photo.'

export type Found = { detection: Detection; jpeg?: string }
export type Photo =
  & { size: number }
  & { source?: URL }
  & (
    | { bytes: ReadableStream<Uint8Array>; key?: never }
    | { key: string; bytes?: never }
  )

export const PHOTO_OBJECT: string = 'x-yak-photo-object'
export const PHOTO_SOURCE: string = 'x-yak-photo-source'
export const PHOTO_BYTES: string = 'x-yak-photo-bytes'

/** The private inference request carries a stored photo by reference. */
export let photoInput = (photo: Photo): {
  headers: Record<string, string>
  body?: ReadableStream<Uint8Array>
} => ({
  headers: {
    'content-type': 'application/octet-stream',
    [PHOTO_BYTES]: String(photo.size),
    ...photo.key ? { [PHOTO_OBJECT]: encodeURIComponent(photo.key) } : {},
    ...photo.source ? { [PHOTO_SOURCE]: photo.source.href } : {},
  },
  body: photo.bytes,
})

/** Resolve a photo reference at inference, where its stream is consumed. */
export let withPhoto = (
  read: (key: string) => Promise<
    {
      size: number
      body: ReadableStream<Uint8Array>
    } | null
  >,
  run: (request: Request) => Promise<Response>,
) =>
async (request: Request): Promise<Response> => {
  let key = request.headers.get(PHOTO_OBJECT)
  if (!key) return await run(request)
  let photo = await read(decodeURIComponent(key))
  if (!photo) {
    return new Response(
      'Upload the photo again to restore its missing bytes.',
      { status: 422 },
    )
  }
  if (photo.size != Number(request.headers.get(PHOTO_BYTES))) {
    await photo.body.cancel()
    return new Response('The photo is incomplete. Upload it again.', {
      status: 422,
    })
  }
  let headers = new Headers(request.headers)
  headers.delete(PHOTO_OBJECT)
  return await run(new Request(request, { headers, body: photo.body }))
}
export type Scan = (photo: Photo, crop: boolean) => AsyncIterable<Found>
export type Crop = (photo: Photo, box: Rect) => Promise<Uint8Array>
export type Photos = {
  scan: Scan
  crop: Crop
  embed: (photo: Photo, box: Rect) => Promise<Float32Array | null>
  index: (photo: Photo, boxes: Rect[]) => Promise<(Float32Array | null)[]>
}

export const FACE_MODEL: string = 'auraface-v1'
