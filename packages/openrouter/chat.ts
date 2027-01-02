/** Chat Completions for generated media and Alibaba explicit-cache models. */
import { anySignal } from '@yaks/fp'
import {
  acknowledged,
  began,
  cacheExpiry,
  type MediaReceipt,
  type MediaReceipts,
  mediaRoom,
  type MediaStore,
  ModelError,
  observePrefix,
  receivedMedia,
  type Reply,
  type Request,
  submitted,
} from '@yaks/model'
import { asking, type Observe } from '@yaks/model/asking'
import { jsonFrames } from '@yaks/model/sse'
import { Stalled, stallMs, watched } from '@yaks/model/stall'
import { chatTools, messages } from './prompt.ts'
import { deliver, type Output } from './media.ts'

// A media answer that went quiet. Not asked again: the provider may already
// have made what it was paid for.
let stalled = (error: Stalled) =>
  new ModelError('stalled', `OpenRouter media stalled — ${error.message}`)

export type MediaOptions = MediaStore & {
  /** Audio settings vary by model; Lyria uses MP3 without a voice. */
  audio?: {
    format: 'mp3' | 'wav' | 'flac' | 'opus' | 'pcm16'
    voice?: string
  }
}

type Data = Record<string, unknown>
let isData = (v: unknown): v is Data =>
  v != null && typeof v == 'object' && !Array.isArray(v)
let obj = (v: unknown): Data => isData(v) ? v : {}
let str = (v: unknown) => typeof v == 'string' ? v : ''
let list = (v: unknown): unknown[] => Array.isArray(v) ? v : []

let retryAfter = (value: string | null) => {
  if (!value) return 0
  let ms = /^\d+(\.\d+)?$/.test(value)
    ? Number(value) * 1000
    : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.min(60_000, Math.max(0, ms)) : 0
}

let usage = (raw: unknown) => {
  let u = obj(raw)
  let counts = {
    input_tokens: u.prompt_tokens,
    output_tokens: u.completion_tokens,
    total_tokens: u.total_tokens,
    cached_tokens: obj(u.prompt_tokens_details).cached_tokens,
    reasoning_tokens: obj(u.completion_tokens_details).reasoning_tokens,
  }
  let entries = Object.entries(counts).filter(([, v]) =>
    typeof v == 'number' && Number.isSafeInteger(v) && v >= 0
  )
  // OpenRouter reports what every request cost, in dollars.
  let cost = u.cost
  return {
    ...entries.length ? { usage: Object.fromEntries(entries) } : {},
    ...typeof cost == 'number' && Number.isFinite(cost) && cost >= 0
      ? { cost }
      : {},
  }
}

let image = (v: unknown) => {
  let url = str(obj(obj(v).image_url).url)
  let match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
    url,
  )
  if (!match) {
    throw new ModelError('media_format', 'Unsupported generated image URL')
  }
  return { data: match[2], mediaType: match[1] }
}

/** The chat door streams text/tools, or decodes generated media to artifacts. */
export let chat = async (
  req: Request,
  options: {
    key: () => string | Promise<string>
    fetch?: typeof fetch
    signal?: AbortSignal
    media?: MediaOptions
    receipts?: MediaReceipts
    observe?: Observe
  },
): Promise<Reply> => {
  if (req.questions) {
    throw new ModelError(
      'questions',
      'Chat Completions answers no typed questions',
    )
  }
  let media = req.modalities?.some((m) => m == 'audio' || m == 'image')
  if (media && !options.media) {
    throw new ModelError(
      'media_storage',
      'Media output requires artifact storage',
    )
  }
  let audio = req.modalities?.includes('audio') ?? false
  let format = options.media?.audio?.format ?? 'mp3'
  let mediaType = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    opus: 'audio/opus',
    pcm16: 'audio/pcm',
  }[format]
  let key = await options.key()
  let body = {
    model: req.model,
    messages: messages(req),
    ...req.conversation ? { session_id: req.conversation } : {},
    ...!media ? { tools: chatTools(req) } : {},
    ...req.effort ? { reasoning: { effort: req.effort } } : {},
    modalities: req.modalities,
    ...audio ? { audio: { format, ...options.media?.audio } } : {},
    stream: !media || audio,
    ...!media || audio ? { stream_options: { include_usage: true } } : {},
    ...req.tokens ? { max_tokens: req.tokens } : {},
  }
  let init: RequestInit = {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + key,
      'content-type': 'application/json',
      ...req.conversation ? { 'x-session-id': req.conversation } : {},
    },
    body: JSON.stringify(body),
    signal: req.signal && options.signal
      ? anySignal([req.signal, options.signal])
      : req.signal ?? options.signal,
  }
  if (media) await mediaRoom(options.media)
  await submitted(req)
  let attempt: Awaited<ReturnType<typeof observePrefix>>
  let open = async (signal: AbortSignal): Promise<Response> => {
    attempt = await observePrefix(req, init.body as string, 'chat')
    let response: Response
    try {
      // The answer streams through a fetch that fails once it goes quiet.
      response = await watched(options.fetch ?? fetch, stallMs(req))(
        'https://openrouter.ai/api/v1/chat/completions',
        { ...init, signal },
      )
    } catch (error) {
      if (
        req.signal?.aborted || options.signal?.aborted ||
        (error instanceof Error && error.name == 'AbortError')
      ) throw error
      if (error instanceof Stalled) throw stalled(error)
      throw new ModelError(
        'transport',
        'OpenRouter media connection failed',
        { after: 0 },
      )
    }
    if (!response.ok) {
      let fault = obj(await response.json().catch(() => undefined))
      let error = obj(fault.error)
      throw new ModelError(
        str(error.code) || 'http_' + response.status,
        str(error.message).slice(0, 512) || 'OpenRouter media request failed',
        response.status == 429 || response.status >= 500
          ? { after: retryAfter(response.headers.get('retry-after')) }
          : undefined,
      )
    }
    return response
  }
  let id = '', model = req.model, text = '', chunks: string[] = []
  let images: unknown[] = [], reported: unknown
  let finished = false
  let cacheExpiresAt: string | null | undefined
  let calls = new Map<number, { id: string; name: string; args: string }>()
  let receive = async (value: Data) => {
    let next = str(value.id)
    if (next && next != id) {
      await acknowledged(req, { openrouter: { response_id: next } })
      id = next
    }
    if (value.error) {
      let error = obj(value.error)
      throw new ModelError(
        str(error.code) || 'stream',
        str(error.message).slice(0, 512) || 'OpenRouter stream failed',
      )
    }
    model = str(value.model) || model
    reported = value.usage ?? reported
    if (value.cache_expires_at !== undefined) {
      cacheExpiresAt = cacheExpiry(value.cache_expires_at) ?? null
    }
    let choice = obj(list(value.choices)[0])
    if (choice.finish_reason != null) finished = true
    let delta = obj(choice.delta ?? choice.message)
    let audioPart = obj(delta.audio)
    let said = str(delta.content) || str(audioPart.transcript)
    if (
      said || delta.reasoning || list(delta.tool_calls).length ||
      audioPart.data || list(delta.images).length
    ) began(req)
    if (said) {
      req.onText?.({ index: 0, text: said })
      text += said
    }
    for (let raw of list(delta.tool_calls)) {
      let tool = obj(raw), fn = obj(tool.function)
      let index = typeof tool.index == 'number' ? tool.index : calls.size
      let call = calls.get(index) ?? { id: '', name: '', args: '' }
      call.id += str(tool.id)
      call.name += str(fn.name)
      call.args += str(fn.arguments)
      calls.set(index, call)
    }
    if (audioPart.data) chunks.push(str(audioPart.data))
    images.push(...list(delta.images))
    if (id && (audioPart.data || list(delta.images).length)) {
      await receivedMedia(req, receipt(false), options.receipts)
    }
  }
  let receipt = (complete: boolean): MediaReceipt => {
    let billed = usage(reported)
    let output: Output = {
      kind: 'chat',
      reply: {
        id,
        model,
        items: [
          ...text || !calls.size ? [{ kind: 'assistant' as const, text }] : [],
          ...[...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => ({
            kind: 'call' as const,
            ...c,
          })),
        ],
        ...billed,
        ...cacheExpiresAt !== undefined ? { cacheExpiresAt } : {},
      },
      audio: chunks.join(''),
      mediaType,
      images: images.map(image),
      lookupCost: audio,
    }
    return {
      provider: 'openrouter',
      call: req.call ?? id,
      id,
      model,
      input: body,
      response: output,
      complete,
      ...billed.cost != null ? { cost: billed.cost, costReported: true } : {},
    }
  }
  // Sent once: what it generates is paid for.
  await asking(
    { service: 'openrouter', name: 'chat', stream: true },
    async (signal) => {
      let response = await open(signal)
      if (!media || audio) {
        if (!response.body) {
          throw new ModelError(
            'media_stream',
            'OpenRouter returned no media stream',
          )
        }
        for await (
          let frame of jsonFrames(
            response.body,
            (kind, reason) => new ModelError(kind, reason),
            undefined,
            () => {
              finished = true
            },
          )
        ) await receive(frame)
        if (audio && !finished) {
          throw new ModelError(
            'media_incomplete',
            'OpenRouter audio stream ended before completion',
          )
        }
      } else {
        await receive(obj(
          await response.json().catch((error) => {
            throw error instanceof Stalled ? stalled(error) : error
          }),
        ))
      }
    },
    { signal: init.signal ?? undefined, observe: options.observe },
  )
  if (!id) {
    throw new ModelError('media_response', 'OpenRouter returned no response ID')
  }
  let complete = receipt(true)
  await receivedMedia(req, complete, options.receipts)
  let reply = await deliver(complete, {
    ...options,
    signal: req.signal && options.signal
      ? anySignal([req.signal, options.signal])
      : req.signal ?? options.signal,
  })
  await options.receipts?.save({ ...complete, cost: reply.cost, reply })
  if (attempt) Object.assign(attempt, { message: reply.id, usage: reply.usage })
  return reply
}
