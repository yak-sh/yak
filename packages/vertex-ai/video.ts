// Veo makes a video as a long-running prediction: `predictLongRunning` names
// an operation, and `fetchPredictOperation` answers it, with the video's bytes
// once it is done. Veo bills each second it makes, at a rate set by the
// resolution and whether the clip has sound, so a request's cost is known
// before it is made.
import { toBase64 } from '@yaks/fp'
import {
  type Affordable,
  generatedMedia,
  type Item,
  type MediaReceipt,
  type MediaStore,
  message,
  ModelError,
  type Reply,
  type Request,
  UNANCHORED,
} from '@yaks/model'
import { MAX_IMAGE, veoRates } from './catalogue.ts'
import { refusal } from './reply.ts'

type Video = { bytesBase64Encoded?: string; mimeType?: string }

/** A Veo operation as `fetchPredictOperation` answers it. */
export type Operation = {
  name?: string
  done?: boolean
  error?: { code?: number; message?: string }
  response?: {
    videos?: Video[]
    raiMediaFilteredCount?: number
    raiMediaFilteredReasons?: string[]
  }
}

/** The clip a request asks for. */
export type Shot = {
  seconds: number
  resolution: string
  audio: boolean
  aspect?: string
}

/** Whether a model makes video with Veo. */
export let filming = (model: string): boolean => Object.hasOwn(veoRates, model)

/** The clip `input` asks of `model`: 8 seconds at its first resolution, with
 * sound, unless it says otherwise. */
export let shotOf = (
  model: string,
  input: Record<string, unknown> = {},
): Shot => {
  let rates = veoRates[model]
  let {
    duration = 8,
    resolution = Object.keys(rates)[0],
    audio = true,
    aspect_ratio,
    ...extra
  } = input
  if (Object.keys(extra).length) {
    throw new ModelError(
      'input',
      'Unsupported Veo option: ' + Object.keys(extra).join(', '),
    )
  }
  if (![4, 6, 8].includes(duration as number)) {
    throw new ModelError('input', 'A Veo duration is 4, 6 or 8 seconds')
  }
  if (typeof resolution != 'string' || !Object.hasOwn(rates, resolution)) {
    throw new ModelError(
      'input',
      `${model} renders ${Object.keys(rates).join(', ')}`,
    )
  }
  if (typeof audio != 'boolean') {
    throw new ModelError('input', 'Veo audio is true or false')
  }
  if (
    aspect_ratio != null && aspect_ratio != '16:9' && aspect_ratio != '9:16'
  ) {
    throw new ModelError('input', 'A Veo aspect_ratio is 16:9 or 9:16')
  }
  return {
    seconds: duration as number,
    resolution,
    audio,
    ...aspect_ratio ? { aspect: String(aspect_ratio) } : {},
  }
}

/** What Veo bills for a clip of `model`. */
export let shotCost = (model: string, shot: Shot): number => {
  let rate = veoRates[model][shot.resolution]
  return shot.seconds * (shot.audio ? rate.audio : rate.silent)
}

/** The exact cost of a Veo request, held before it is made. */
export let videoQuote = (
  req: Request,
  remaining: number,
): Affordable | null => {
  let dollars = shotCost(req.model, shotOf(req.model, req.input))
  return dollars <= remaining ? { dollars, tokens: 0 } : null
}

// What this turn asked: the items after the model's last answer.
let turnOf = (items: Item[]) =>
  items.slice(
    items.findLastIndex((item) =>
      item.kind == 'assistant' || item.kind == 'call' || item.kind == 'result'
    ) + 1,
  )

/** The `predictLongRunning` body: the instructions and this turn's words as
 * the prompt, and its image, where it has one, as the first frame. */
export let videoBody = (req: Request, shot: Shot) => {
  if (req.anchor) {
    throw new ModelError(UNANCHORED, 'Vertex AI requires the conversation')
  }
  if (req.questions) {
    throw new ModelError('questions', 'Veo does not answer typed questions')
  }
  if (req.modalities?.some((m) => m != 'video')) {
    throw new ModelError('input', 'Veo writes video only')
  }
  let items = req.items.map((item) => message(item))
  let turn = turnOf(items)
  let said = turn.flatMap((item) => item.kind == 'user' ? [item.text] : [])
  if (!said.length) {
    throw new ModelError('input', 'A Veo request needs a prompt')
  }
  let words = [
    req.instructions,
    ...items.flatMap((item) => item.kind == 'instruction' ? [item.text] : []),
    ...said,
  ].filter(Boolean).join('\n\n')
  if (turn.some((item) => item.kind == 'document')) {
    throw new ModelError('input', 'Veo starts from an image, not a document')
  }
  let frames = turn.flatMap((item) => item.kind == 'image' ? [item] : [])
  if (frames.length > 1) {
    throw new ModelError('input', 'Veo starts from one image at most')
  }
  let [frame] = frames
  if (
    frame &&
    (!['image/png', 'image/jpeg'].includes(frame.mediaType) ||
      !frame.bytes.length || frame.bytes.length > MAX_IMAGE)
  ) {
    throw new ModelError('input', 'Veo starts from a PNG or JPEG of 14 MiB')
  }
  return {
    instances: [{
      prompt: words,
      ...frame
        ? {
          image: {
            bytesBase64Encoded: toBase64(frame.bytes),
            mimeType: frame.mediaType,
          },
        }
        : {},
    }],
    parameters: {
      sampleCount: 1,
      durationSeconds: shot.seconds,
      resolution: shot.resolution,
      generateAudio: shot.audio,
      ...shot.aspect ? { aspectRatio: shot.aspect } : {},
    },
  }
}

// An operation's error is a google.rpc.Status, coded as gRPC codes: said as
// the HTTP status each maps to.
let statuses: Record<number, number> = {
  3: 400,
  4: 504,
  5: 404,
  7: 403,
  8: 429,
  9: 400,
  13: 500,
  14: 503,
  16: 401,
}

/** Refuses an operation that failed, or that made no video. */
export let checkedVideo = (operation: Operation): void => {
  let { error, response } = operation
  if (error) {
    throw refusal(statuses[error.code ?? 0] ?? 500, error.message)
  }
  if (response?.videos?.some((video) => video.bytesBase64Encoded)) return
  let filtered = response?.raiMediaFilteredReasons ?? []
  if (filtered.length || response?.raiMediaFilteredCount) {
    throw new ModelError(
      'bad_request',
      'Vertex AI filtered the video' +
        (filtered.length ? ': ' + filtered.join(' ') : ''),
    )
  }
  throw new ModelError('media_missing', 'Vertex AI returned no video')
}

/** The reply a finished operation's receipt delivers: its videos, stored. */
export let videoReply = async (
  receipt: MediaReceipt,
  store: MediaStore,
): Promise<Reply> => {
  let videos = (receipt.response as Operation).response?.videos ?? []
  let artifacts = await Promise.all(
    videos.flatMap(({ bytesBase64Encoded, mimeType }) =>
      bytesBase64Encoded
        ? [
          generatedMedia(
            bytesBase64Encoded,
            mimeType ?? 'video/mp4',
            receipt.call,
            store,
          ),
        ]
        : []
    ),
  )
  return {
    id: receipt.id,
    model: receipt.model,
    items: [],
    cost: receipt.cost,
    costReported: false,
    artifacts,
  }
}
