// A smaller copy of a picture, made by the image codec a host binds, without
// keeping it.

/** The largest picture a host's codec is given. */
export const IMAGE_INPUT_LIMIT: number = 20_000_000

/** The quality a copy is encoded at. */
export const QUALITY: number = 82

/** The media type a copy is encoded as, where the caller names none. */
export const FORMAT: string = 'image/webp'

/** Pixels cut from a picture before it is resized, as Cloudflare's `trim`. */
export type Trim = { left: number; top: number; width: number; height: number }

export type Images = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(
      options: {
        width: number
        height: number
        fit: 'scale-down'
        trim?: Trim
      },
    ): {
      output(
        options: { format: string; quality: number; anim: boolean },
      ): Promise<{
        response(): Response
      }>
    }
  }
  info?(stream: ReadableStream<Uint8Array>): Promise<
    { width: number; height: number } | { format: 'image/svg+xml' }
  >
}

export let transformImage = async (
  source: ReadableStream<Uint8Array>,
  width: number,
  images: Images,
  output: string = FORMAT,
  trim?: Trim,
): Promise<Response> =>
  (await images.input(source).transform({
    width,
    height: width,
    fit: 'scale-down',
    ...trim && { trim },
  }).output({ format: output, quality: QUALITY, anim: false })).response()
