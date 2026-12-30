// A smaller copy of a picture, made by the image codec a host binds, without
// keeping it. Every call to the codec goes through @yaks/outside here.
import {
  asked,
  AttemptFailure,
  CallFailed,
  type Failure,
  NotAccepted,
  type Operation,
  type Options as Outside,
} from '@yaks/outside'
import { passing as failing } from '@yaks/outside/http'

export type { Outside }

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

/** The number Cloudflare's picture and video services gave a failure (9520, a
 * format it can't read), whether it is an error or an answer, or 0. An error
 * a Workflow step passed on keeps only its words, so they are read too. */
/// faultCode(Object.assign(new Error('no'), { code: 9520 })) -> 9520
/// faultCode(new Error('MEDIA_TRANSFORMATION_ERROR 9504: Request timed out')) -> 9504
/// faultCode(new Response(null, { headers: { 'cf-resized': 'err=9413' } })) -> 9413
/// faultCode(new Error('no')) -> 0
export let faultCode = (failure: unknown): number => {
  let said = failure instanceof CallFailed ? failure.raw : failure
  if (said instanceof Response) {
    return Number(
      said.headers.get('cf-media-error') ??
        /err=(\d+)/.exec(said.headers.get('cf-resized') ?? '')?.[1],
    ) || 0
  }
  return Number(Object(said).code) ||
    Number(/_ERROR (\d{4})\b/.exec(String(said))?.[1]) || 0
}

/** The numbers of Cloudflare's own failures, which may pass: an internal
 * error, an origin it could not reach, a processing limit, a timeout or a
 * data center too busy for a large picture (9531). */
export let PASSING: number[] = [
  9424,
  9504,
  9505,
  9510,
  9516,
  9517,
  9518,
  9522,
  9529,
  9531,
]

/** Whether a service failed on its own side: one of the numbers in `codes`,
 * else a 5xx, a 429 or a lost connection. Any other number refuses the
 * picture or video itself. */
/// passing(PASSING)({ error: { code: 9522 } }) -> true
/// passing(PASSING)({ error: new Error('IMAGES_TRANSFORM_ERROR 9531: busy') }) -> true
/// passing(PASSING)({ error: { code: 9520, status: 500 } }) -> false
/// passing([])({ error: { statusCode: 429 } }) -> true
/// passing([])({ error: new Error('Network connection lost.') }) -> true
/// passing([])({ error: new Error('no such video') }) -> false
export let passing =
  (codes: number[]) => ({ error, response }: Failure): boolean => {
    let said = error ?? response
    let code = faultCode(said)
    if (code >= 9400 && code < 9600) return codes.includes(code)
    let { status, statusCode, retryable, message } = Object(said)
    let http = Number(statusCode ?? status)
    return failing(http) || retryable === true ||
      /network connection lost/i.test(String(message))
  }

let held = <T>(answer: T, fails: (failure: Failure) => boolean): T => {
  if (answer instanceof Response && fails({ response: answer })) {
    throw new AttemptFailure({
      response: answer,
      cancel: () => answer.body?.cancel(),
    })
  }
  return answer
}

/** An address of Cloudflare's asked for through `send`: a request that got no
 * answer may pass as well as one it failed. */
export let fetched = (
  operation: Operation,
  send: () => Promise<Response>,
  options?: Outside,
): Promise<Response> => {
  let fails = operation.transient ?? passing(PASSING)
  return asked(
    { ...operation, transient: (f) => f.error != null || fails(f) },
    async () => held(await send(), fails),
    options,
  )
}

/** A picture to convert: a stream, which is read once, or what opens it. */
export type Source =
  | ReadableStream<Uint8Array>
  | (() => ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>)

/** How Cloudflare Images is asked: a read, sent once more when it fails on its
 * own side and the picture can be sent again. */
export let IMAGES: Omit<Operation, 'name'> = {
  service: 'cloudflare images',
  replay: { kind: 'read' },
  attempts: 2,
  retryDelay: () => 250,
  transient: passing(PASSING),
}

/** One call to the image codec, `ask`, given the picture. A stream already
 * read cannot be sent again, so only a picture `source` opens is. */
export let imaged = <T>(
  name: string,
  source: Source,
  ask: (picture: ReadableStream<Uint8Array>) => Promise<T>,
  options?: Outside,
): Promise<T> =>
  asked(
    {
      ...IMAGES,
      name,
      ...typeof source == 'function' ? {} : { replay: { kind: 'never' } },
    },
    async () => {
      let picture: ReadableStream<Uint8Array>
      try {
        picture = typeof source == 'function' ? await source() : source
      } catch (error) {
        // The picture did not open: nothing was sent to the codec.
        throw new NotAccepted(error)
      }
      try {
        return held(await ask(picture), IMAGES.transient!)
      } catch (error) {
        if (!picture.locked) await picture.cancel().catch(() => {})
        throw error
      }
    },
    options,
  )

export let transformImage = (
  source: Source,
  width: number,
  images: Images,
  output: string = FORMAT,
  trim?: Trim,
  options?: Outside,
): Promise<Response> =>
  imaged(
    'transform',
    source,
    async (picture) =>
      (await images.input(picture).transform({
        width,
        height: width,
        fit: 'scale-down',
        ...trim && { trim },
      }).output({ format: output, quality: QUALITY, anim: false })).response(),
    options,
  )
