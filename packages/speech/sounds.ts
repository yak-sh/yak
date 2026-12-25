// ElevenLabs' sound effects as a portable model: a description in, one MP3
// out. A clip is billed by its length, 30 seconds at most, so a request that
// leaves the length to the model is held at that and charged for what it got.
// https://elevenlabs.io/docs/api-reference/text-to-sound-effects/convert
// https://elevenlabs.io/pricing/api ($0.12 a minute, 2026-12-22)
import { toBase64 } from '@yaks/fp'
import {
  acknowledged,
  began,
  generatedMedia,
  type Lent,
  type Listed,
  type MediaReceipt,
  mediaRoom,
  message,
  type Model,
  ModelError,
  receivedMedia,
  recoveredMedia,
  type Reply,
  type Request,
  submitted,
  UNANCHORED,
} from '@yaks/model'
import { Stalled, stallMs, watched } from '@yaks/model/stall'
import { AttemptFailure, call, CallFailed, type Observe } from '@yaks/outside'
import { ELEVENLABS } from './elevenlabs.ts'

const PER_SECOND = 0.12 / 60
const LONGEST = 30
// The bytes in a second of mp3_44100_128, whose rate is constant.
const BYTES = 128_000 / 8

/** The sound-effects model asked unless another is named. */
export const SOUND_EFFECTS = 'eleven_text_to_sound_v3'

let models: Listed[] = [{
  name: SOUND_EFFECTS,
  label: 'ElevenLabs SFX v3',
  modalities: ['audio'],
  price: { input: 0, output: 0 },
}]

/** The host's fetch, store and receipts, and its ElevenLabs key. */
export type Options = Pick<Lent, 'fetch' | 'store' | 'receipts'> & {
  key: () => string | undefined
  /** hears how ElevenLabs answers (@yaks/outside) */
  observe?: Observe
}

type Clip = { duration?: number; loop?: boolean; prompt_influence?: number }

let clipOf = (input: Record<string, unknown> = {}): Clip => {
  let { duration, loop, prompt_influence, ...extra } = input
  let refuse = (said: string) => {
    throw new ModelError('input', said)
  }
  if (Object.keys(extra).length) {
    refuse('Unsupported sound option: ' + Object.keys(extra).join(', '))
  }
  let within = (value: unknown, low: number, high: number) =>
    value == null ||
    typeof value == 'number' && value >= low && value <= high
  if (!within(duration, 0.5, LONGEST)) {
    refuse('A sound duration is 0.5 to 30 seconds')
  }
  if (!within(prompt_influence, 0, 1)) {
    refuse('A sound prompt_influence is 0 to 1')
  }
  if (loop != null && typeof loop != 'boolean') {
    refuse('A sound loop is true or false')
  }
  return { duration, loop, prompt_influence } as Clip
}

let textOf = (req: Request): string => {
  if (req.anchor) {
    throw new ModelError(UNANCHORED, 'ElevenLabs requires the conversation')
  }
  if (req.questions) {
    throw new ModelError('questions', 'A sound answers no typed questions')
  }
  if (req.modalities?.some((m) => m != 'audio' && m != 'text')) {
    throw new ModelError('input', 'This model makes sounds only')
  }
  let said = req.items.map((item) => message(item))
    .findLast((item) => item.kind == 'user')
  if (said?.kind != 'user' || !said.text.trim()) {
    throw new ModelError('input', 'A sound needs a description')
  }
  return said.text
}

/** A model that makes a sound effect of the latest message. Its `input` takes
 * `duration` in seconds, `loop` and `prompt_influence`. */
export let sounds = (options: Options): Model => {
  let deliver = async (receipt: MediaReceipt): Promise<Reply> => ({
    id: receipt.id,
    model: receipt.model,
    items: [],
    cost: receipt.cost,
    costReported: false,
    artifacts: [
      await generatedMedia(
        (receipt.response as { audio: string }).audio,
        'audio/mpeg',
        receipt.call,
        { store: options.store },
      ),
    ],
  })
  let model: Model = async (req) => {
    req.signal?.throwIfAborted()
    if (!models.some((m) => m.name == req.model)) {
      throw new ModelError(
        'model',
        'ElevenLabs has no listed model ' + req.model,
      )
    }
    let { duration, ...clip } = clipOf(req.input)
    let text = textOf(req)
    let key = options.key()
    if (!key) throw new ModelError('no_credential', 'ElevenLabs needs a key')
    await mediaRoom({ store: options.store })
    await submitted(req)
    // Whether the failure was told to an observer, so no reporter adds it.
    let counted = false
    let told = (error: ModelError) =>
      counted ? Object.assign(error, { counted }) : error
    let failed = (error: unknown): never => {
      req.signal?.throwIfAborted()
      throw told(
        error instanceof Stalled
          ? new ModelError('stalled', 'ElevenLabs ' + error.message)
          : new ModelError('transport', 'ElevenLabs connection failed'),
      )
    }
    // A sound is paid for, so it is asked for once.
    let res = await call(
      {
        service: ELEVENLABS.name,
        name: 'POST sound-generation',
        transient: () => true,
      },
      async (signal) => {
        let got = await watched(options.fetch, stallMs(req))(
          ELEVENLABS.api + '/v1/sound-generation?output_format=mp3_44100_128',
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              [ELEVENLABS.header!]: ELEVENLABS.authorization(key),
            },
            body: JSON.stringify({
              text,
              model_id: req.model,
              ...duration == null ? {} : { duration_seconds: duration },
              ...clip,
            }),
            // The caller's own signal goes with the answer, to stop its body.
            signal: req.signal ? AbortSignal.any([signal, req.signal]) : signal,
            redirect: 'manual',
          },
        )
        if (got.status != 429 && got.status < 500) return got
        throw new AttemptFailure({ response: got })
      },
      { signal: req.signal, observe: options.observe },
    ).catch((error) => {
      if (!(error instanceof CallFailed)) throw error
      counted = error.counted
      return error.raw instanceof Response ? error.raw : failed(error.raw)
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw told(
        new ModelError(
          res.status == 401 || res.status == 403
            ? 'no_credential'
            : 'http_' + res.status,
          `ElevenLabs refused the sound (HTTP ${res.status})`,
          res.status == 429 || res.status >= 500 ? { after: 0 } : undefined,
        ),
      )
    }
    await acknowledged(req, {})
    let bytes = new Uint8Array(await res.arrayBuffer().catch(failed))
    began(req)
    let id = res.headers.get('request-id') ?? req.call ?? crypto.randomUUID()
    let receipt: MediaReceipt = {
      provider: ELEVENLABS.name,
      call: req.call ?? id,
      id,
      model: req.model,
      input: req.input,
      response: { audio: toBase64(bytes) },
      cost: PER_SECOND * (duration ?? Math.min(bytes.length / BYTES, LONGEST)),
      costReported: false,
    }
    await receivedMedia(req, receipt, options.receipts)
    let reply = await deliver(receipt)
    await options.receipts?.save({ ...receipt, response: undefined, reply })
    return reply
  }
  return Object.assign(model, {
    list: () => Promise.resolve(models),
    info: (name: string) => Promise.resolve(models.find((m) => m.name == name)),
    quote: (req: Request, remaining: number) => {
      let dollars = PER_SECOND * (clipOf(req.input).duration ?? LONGEST)
      return dollars <= remaining ? { dollars, tokens: 0 } : null
    },
    recover: (call: string) => recoveredMedia(call, options.receipts, deliver),
  })
}
