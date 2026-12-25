/** GPT Image models over the Image API: one prompt in, one stored image out.
 * Binary persistence is injected; the price is OpenAI's published tariff. */
import { AttemptFailure } from '@yaks/outside'
import {
  acknowledged,
  type Affordable,
  generatedMedia,
  type Listed,
  type MediaReceipt,
  type MediaReceipts,
  mediaRoom,
  type MediaStore,
  ModelError,
  type Price,
  receivedMedia,
  recoveredMedia,
  type Reply,
  type Request,
  submitted,
} from '@yaks/model'
import { type Clock, system } from '@yaks/fp'
import { asking, type Observe } from '@yaks/model/asking'
import { encode, fixed, mediaTypeOf, sizeOf } from '@yaks/blob'
import { CODEX, type Credential } from './credential.ts'
import { backoff, transient, waitOf } from './retry.ts'

// Each family's output tokens per quality at a square of 2,000,000 pixels'
// weight, and GPT Image 2.6's own scale on them: OpenAI's cost calculator
// (developers.openai.com, guides/image-generation#calculating-costs).
let STEPS = { low: 16, medium: 24, high: 48, xhigh: 64, max: 96 }
let SCALE: Record<string, number> = { low: 4.2, medium: 3.3 }
// The tariff for pinned models without a catalogue entry on the request.
let PRICE: Price = { input: 5, image_input: 8, output: 30 }
// The largest image either family makes: 8,294,400 pixels, square.
let LARGEST = 2880
let FORMATS = ['png', 'jpeg', 'webp']
// How often a refusal that may pass is asked again.
let RETRIES = 2
let MAX_REFERENCE = 14 * 1024 * 1024
let OPTIONS = [
  'size',
  'quality',
  'background',
  'output_format',
  'output_compression',
  'moderation',
  'complexity',
]

let version = (model: string) =>
  /^gpt-image-(\d+(?:\.\d+)*)(?:-|$)/.exec(model)?.[1]

/** Whether `model` is a GPT Image model this adapter prices. */
export let image = (model: string): boolean =>
  Number(version(model)?.split('.')[0]) >= 2

/** What OpenAI's calculator says one image of `width` by `height` at
 * `quality` makes, in output tokens. */
export let imageTokens = (
  model: string,
  width: number,
  height: number,
  quality: string,
): number => {
  let base = STEPS[quality as keyof typeof STEPS]
  let long = Math.max(width, height), short = Math.min(width, height)
  let s = base / (long / short), whole = Math.floor(s)
  let side = s - whole == 0.5 ? whole + whole % 2 : Math.round(s)
  let tiles = width >= height ? base * side : side * base
  let tokens = Math.ceil(tiles * (2e6 + width * height) / 4e6)
  return version(model) != '2.5'
    ? Math.round(tokens * (SCALE[quality] ?? 1))
    : tokens
}

let prompt = (req: Request): string => {
  let input = req.items.findLast((item) => item.kind == 'user')
  if (!input || input.kind != 'user' || !input.text.trim()) {
    throw new ModelError('input', 'Image models need a text prompt')
  }
  return input.text
}

let references = (req: Request) => {
  let images = req.items.filter((item) => item.kind == 'image')
  if (images.length > 16 || req.items.some((item) => item.kind == 'document')) {
    throw new ModelError(
      'bad_request',
      'Image models take up to 16 reference images and no documents',
    )
  }
  for (let image of images) {
    if (
      !['image/png', 'image/jpeg', 'image/webp'].includes(image.mediaType) ||
      image.bytes.length > MAX_REFERENCE ||
      mediaTypeOf(image.bytes) != image.mediaType || !sizeOf(image.bytes)
    ) {
      throw new ModelError(
        'bad_request',
        'References must be PNG, JPEG or WebP images under 14 MiB',
      )
    }
  }
  return images
}

let imagePrompt = (req: Request, images: ReturnType<typeof references>) =>
  [
    ...images.map((item, i) => `Reference image ${i + 1}: ${item.label}`),
    prompt(req),
  ].join('\n\n')

let chunks = function* (parts: Uint8Array[]) {
  let size = 64 * 1024
  for (let part of parts) {
    for (let at = 0; at < part.length; at += size) {
      yield part.subarray(at, at + size)
    }
  }
}

// The Image Edits API accepts multiple binary image[] fields. Send views of
// the original bytes so concurrent edits do not build full base64 bodies.
let edits = (
  fields: Record<string, unknown>,
  images: ReturnType<typeof references>,
) => {
  let boundary = crypto.randomUUID()
  let begin = (name: string) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"`
  let parts = [
    ...Object.entries(fields).flatMap(([name, value]) =>
      value == null ? [] : [
        encode(`${begin(name)}\r\n\r\n${String(value)}\r\n`),
      ]
    ),
    ...images.flatMap(({ bytes, mediaType }, index) => [
      encode(
        `${begin('image[]')}; filename="reference-${index + 1}.${
          mediaType.slice(6)
        }"\r\n` +
          `Content-Type: ${mediaType}\r\n\r\n`,
      ),
      bytes,
      encode('\r\n'),
    ]),
    encode(`--${boundary}--\r\n`),
  ]
  let next = chunks(parts)
  let source = new ReadableStream<Uint8Array>({
    pull: (out) => {
      let part = next.next()
      if (part.done) out.close()
      else out.enqueue(part.value)
    },
    cancel: () => void next.return(),
  })
  return {
    ...fixed(source, parts.reduce((size, part) => size + part.length, 0)),
    type: `multipart/form-data; boundary=${boundary}`,
  }
}

// What a receipt keeps of an answer once its image is kept as an artifact the
// reply names: the answer without its base64.
let delivered = (answer: Answer): Answer => ({
  ...answer,
  data: answer.data?.map(({ b64_json: _, ...rest }) => rest),
})

let settings = (req: Request): Record<string, unknown> => {
  let input = req.input ?? {}
  let extra = Object.keys(input).filter((k) => !OPTIONS.includes(k))
  if (extra.length) {
    throw new ModelError(
      'bad_request',
      `Image models take ${OPTIONS.join(', ')}; not ${extra.join(', ')}`,
    )
  }
  let format = input.output_format ?? 'png'
  if (!FORMATS.includes(String(format))) {
    throw new ModelError(
      'bad_request',
      `Image models make ${FORMATS.join(', ')} here; not ${format}`,
    )
  }
  let quality = input.quality ?? 'auto'
  if (quality != 'auto' && !Object.hasOwn(STEPS, String(quality))) {
    throw new ModelError(
      'bad_request',
      `No ${quality} quality for ${req.model}`,
    )
  }
  let size = input.size ?? 'auto'
  if (size != 'auto' && !/^\d+x\d+$/.test(String(size))) {
    throw new ModelError('bad_request', 'An image size is auto or WIDTHxHEIGHT')
  }
  return { ...input, output_format: format, quality, size }
}

/** A reservation estimate: its prompt's bytes as text tokens, and twice
 * the calculator's output at its quality (at most `max`) and size (at most the
 * largest), plus a reference-input estimate at max-quality token weight. */
export let imageQuote = (
  req: Request,
  remaining: number,
): Affordable | null => {
  let sent = settings(req)
  let quality = sent.quality == 'auto' ? 'max' : String(sent.quality)
  let [width, height] = sent.size == 'auto'
    ? [LARGEST, LARGEST]
    : String(sent.size).split('x').map(Number)
  let images = references(req)
  let text = new TextEncoder().encode(imagePrompt(req, images)).length
  // There is no published input calculator for these families. Use the
  // existing max-quality token calculator as an estimate for each reference.
  // The meter settles the provider's measured usage, even above this estimate.
  let input = images.reduce((sum, item) => {
    let { w, h } = sizeOf(item.bytes)!
    return sum + imageTokens(req.model, w, h, 'max')
  }, 0)
  let price = req.listing?.price ?? PRICE
  let dollars = (text * price.input +
    2 * imageTokens(req.model, width, height, quality) *
      (price.image_output ?? price.output) +
    input * (price.image_input ?? price.input)) / 1e6
  return dollars <= remaining ? { dollars, tokens: 0 } : null
}

type Usage = {
  input_tokens_details?: { text_tokens?: number; image_tokens?: number }
  output_tokens?: number
}

/** What an Image API answer cost: its text and image input and all its
 * output, at the published rates. */
export let imageCost = (
  usage: Usage | undefined,
  price: Price = PRICE,
): number => {
  let { text_tokens = 0, image_tokens = 0 } = usage?.input_tokens_details ?? {}
  let output = usage?.output_tokens
  if (
    ![text_tokens, image_tokens, output].every((n) =>
      Number.isSafeInteger(n) && n! >= 0
    )
  ) {
    throw new ModelError('media_cost', 'The image answer reported no usage')
  }
  return (text_tokens * price.input +
    image_tokens * (price.image_input ?? price.input) +
    output! * (price.image_output ?? price.output)) / 1e6
}

/** How an image model is listed: image out, at its image rates. */
export let imageListed = (name: string): Listed => ({
  name,
  label: name,
  modalities: ['image'],
  price: PRICE,
})

export type Generations = {
  credential: () => Promise<Credential>
  headers?: Record<string, string>
  fetch?: typeof fetch
  media?: MediaStore
  receipts?: MediaReceipts
  /** hears how OpenAI fares (@yaks/model `Lent.observe`) */
  observe?: Observe
  /** the time a retry's wait keeps; default the runtime's */
  clock?: Clock
}

type Answer = {
  data?: { b64_json?: unknown }[]
  output_format?: string
  usage?: Usage
}

let deliver = async (
  receipt: MediaReceipt,
  media?: MediaStore,
): Promise<Reply> => {
  let answer = receipt.response as Answer
  let format = answer.output_format ?? 'png'
  if (!FORMATS.includes(format)) {
    throw new ModelError('image_format', 'Unsupported image format')
  }
  let artifact = await generatedMedia(
    answer.data?.[0]?.b64_json,
    'image/' + format,
    receipt.id,
    media,
  )
  return {
    id: receipt.id,
    model: receipt.model,
    items: [],
    artifacts: [artifact],
    cost: receipt.cost!,
    costReported: false,
  }
}

type Refusal = {
  error?: { code?: string; type?: string; param?: string; message?: string }
}

/** OpenAI's refusal in its own words: the status, its code, the parameter it
 * names and its message, so a caller can fix its request. */
let refusal = (status: number, body: unknown) => {
  let { code, param, message } = (body as Refusal)?.error ?? {}
  let head = [status, code, param && 'param ' + param].filter(Boolean)
  return `OpenAI refused the image (${head.join(', ')})` +
    (message ? ': ' + message : '')
}

/** The Image API as a model: the newest user text is the prompt, image items
 * its references, and `req.input` its settings. The answer is kept as a private
 * receipt before its bytes are stored, so a stored image is never bought twice. */
export let generations = (options: Generations) => {
  // One POST, its upload built afresh since a sent stream is spent.
  let post = async (
    req: Request,
    body: Record<string, unknown>,
    images: ReturnType<typeof references>,
    credential: Credential,
  ): Promise<Response> => {
    let upload = images.length ? edits(body, images) : undefined
    let init = {
      method: 'POST',
      headers: {
        ...options.headers,
        ...credential.token
          ? { authorization: 'Bearer ' + credential.token }
          : {},
        'content-type': upload?.type ?? 'application/json',
      },
      body: upload?.body ?? JSON.stringify(body),
      ...upload ? { duplex: 'half' as const, redirect: 'manual' as const } : {},
      signal: req.signal,
    }
    try {
      return await (options.fetch ?? fetch)(
        credential.base +
          (upload ? '/images/edits' : '/images/generations'),
        init,
      )
    } catch (error) {
      if (req.signal?.aborted) throw error
      throw new ModelError('transport', 'OpenAI image connection failed')
    } finally {
      await upload?.cancel()
    }
  }
  // The answer to a request, asked again where OpenAI refused it for a reason
  // that may pass: a refusal made no image. A dropped connection may have made
  // one, so it is not repeated, nor is a submission its caller guards.
  let answered = (
    req: Request,
    ...asked: Parameters<typeof post> extends [Request, ...infer Rest] ? Rest
      : never
  ): Promise<Answer> => {
    let clock = options.clock ?? system
    return asking(
      {
        service: 'openai',
        name: 'images',
        replay: { kind: 'read' },
        attempts: req.onSubmit ? 1 : RETRIES + 1,
        retryDelay: ({ error }, sent) => {
          let { retry } = error as ModelError
          return retry && Math.max(backoff(sent - 1), retry.after ?? 0)
        },
      },
      async (signal) => {
        let res = await post({ ...req, signal }, ...asked)
        if (res.ok) return await res.json() as Answer
        let { status } = res
        let said = await res.json().catch(() => undefined)
        let { code, type, message } = (said as Refusal)?.error ?? {}
        let passes = transient({
          kind: 'http_' + status,
          status,
          code: code ?? type,
        })
        let after = waitOf(
          res.headers.get('retry-after'),
          message ?? '',
          clock.now(),
        )
        throw new AttemptFailure({
          error: new ModelError(
            status == 400 ? 'bad_request' : 'http_' + status,
            refusal(status, said),
            passes ? { after } : undefined,
          ),
          response: res,
        })
      },
      { signal: req.signal, clock, observe: options.observe },
    )
  }
  let ask = async (req: Request): Promise<Reply> => {
    if (!options.media) {
      throw new ModelError(
        'media_storage',
        'Image output requires artifact storage',
      )
    }
    if (req.questions) {
      throw new ModelError(
        'questions',
        'Image models answer no typed questions',
      )
    }
    let images = references(req)
    let body = {
      model: req.model,
      prompt: imagePrompt(req, images),
      n: 1,
      ...settings(req),
    }
    let credential = await options.credential()
    if (credential.base == CODEX) {
      throw new ModelError('model', 'Image models need an OpenAI API key')
    }
    await mediaRoom(options.media)
    await submitted(req)
    let answer = await answered(req, body, images, credential)
    let id = req.call ?? crypto.randomUUID()
    await acknowledged(req, { openai: { response_id: id } })
    let receipt: MediaReceipt = {
      provider: 'openai',
      call: id,
      id,
      model: req.model,
      input: images.length
        ? {
          ...body,
          images: images.map(({ bytes, mediaType }) => ({
            media_type: mediaType,
            bytes: bytes.length,
          })),
        }
        : body,
      response: answer,
      cost: imageCost(answer.usage, req.listing?.price),
      costReported: false,
    }
    await receivedMedia(req, receipt, options.receipts)
    let reply = await deliver(receipt, options.media)
    await options.receipts?.save({
      ...receipt,
      response: delivered(answer),
      reply,
    })
    return reply
  }
  return Object.assign(ask, {
    recover: (call: string) =>
      recoveredMedia(
        call,
        options.receipts,
        (receipt) => deliver(receipt, options.media),
      ),
  })
}
