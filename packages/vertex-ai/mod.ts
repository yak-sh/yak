/** Google Cloud Vertex AI as a portable model. @module */
import { bodyOf, holding } from '@yaks/blob'
import { sleep } from '@yaks/fp'
import {
  acknowledged,
  began,
  type Lent,
  type MediaReceipt,
  mediaRoom,
  type Model,
  ModelError,
  receivedMedia,
  recoveredMedia,
  type Reply,
  type Request,
  submitted,
} from '@yaks/model'
import { asking } from '@yaks/model/asking'
import { jsonFrames } from '@yaks/model/sse'
import { Stalled, stallMs, watched } from '@yaks/model/stall'
import { authorizing } from './auth.ts'
import { catalogue, mediaLimits, PROVIDER } from './catalogue.ts'
import { prompt } from './prompt.ts'
import {
  type Answer,
  checked,
  imageCost,
  mediaReply,
  refusal,
  textReply,
} from './reply.ts'
import {
  checkedSong,
  composing,
  songBody,
  songQuote,
  songReply,
} from './music.ts'
import { quote } from './quote.ts'
import {
  checkedVideo,
  filming,
  type Operation,
  shotCost,
  shotOf,
  videoBody,
  videoReply,
} from './video.ts'

export {
  catalogue,
  NANO_BANANA,
  NANO_BANANA_PIXELS,
  PROVIDER,
} from './catalogue.ts'

export const VERTEX_HOST = 'aiplatform.googleapis.com'
const MAX_RESPONSE = 64 * 1024 * 1024
// Veo makes a clip in seconds to minutes; one still running after ten won't.
const FILMING = 600_000

/** The host's fetch, store and vault-backed key reader. `poll` is the
 * milliseconds between asks after a video, 10 seconds unless set. */
export type Options =
  & Pick<Lent, 'fetch' | 'store' | 'receipts' | 'observe' | 'clock'>
  & {
    key: () => string | undefined
    now?: () => number
    poll?: number
  }

let fault = (code: string, message: string, cause?: unknown) =>
  new ModelError(code, 'Vertex AI ' + message, undefined, undefined, { cause })

let posted = async (
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
) => {
  try {
    return await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) throw init.signal.reason
    if (error instanceof Stalled) throw fault('stalled', error.message)
    throw fault('transport', 'connection failed', error)
  }
}

// A whole JSON answer, which can hold a generated image or video.
let answerOf = async <T>(res: Response, signal?: AbortSignal): Promise<T> => {
  if (!res.body) throw fault('transport', 'returned no response body')
  let bytes = await holding(bodyOf(res), MAX_RESPONSE).catch((error) => {
    signal?.throwIfAborted()
    if (error instanceof Stalled) throw fault('stalled', error.message)
    throw fault('transport', 'response was interrupted', error)
  })
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw fault('media_payload', 'response exceeds 64 MiB')
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } catch {
    throw fault('transport', 'returned invalid JSON')
  }
}

// Why Google refused, where it says: an error object, or a list of one.
let reasonOf = async (res: Response, signal?: AbortSignal) => {
  type Refused = { error?: { message?: string } }
  try {
    let said = await answerOf<Refused | Refused[]>(res, signal)
    return [said].flat()[0]?.error?.message
  } catch {
    signal?.throwIfAborted()
  }
}

/** A model serving Gemini text and image requests, Veo video requests and
 * Lyria music requests on the service account's project. */
export let vertex = (options: Options): Model => {
  let now = options.now ?? Date.now
  let auth = authorizing(options.fetch, options.key, now, options)
  let models = () => catalogue(now())
  let store = { store: options.store, maxBytes: MAX_RESPONSE }
  // One request and what `read` makes of its answer. It goes once: what it
  // generates is paid for.
  let ask = async <T>(
    req: Request,
    url: string,
    body: unknown,
    name: string,
    read: (res: Response, signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    let { bearer } = await auth()
    return await asking(
      { service: 'vertex-ai', name, stream: true },
      async (signal) => {
        let res = await posted(watched(options.fetch, stallMs(req)), url, {
          method: 'POST',
          headers: {
            authorization: 'Bearer ' + bearer,
            'content-type': 'application/json',
            // TODO: ask for gzip again once Deno reads it. Deno 2.9.8's fetch
            // fails a gzip body of some megabytes over HTTP/2 ("error reading a
            // body from connection"), the same body it reads over HTTP/1.1 and
            // that gunzips whole. Media is billed before it is read, so each such
            // failure is paid for. Base64 gains a quarter unzipped.
            'accept-encoding': 'identity',
          },
          body: JSON.stringify(body),
          signal,
          redirect: 'manual',
        })
        if (!res.ok) {
          // A 400 is about the caller's own request, so its reason is theirs to
          // read; any other names the platform's project.
          let said = res.status == 400
            ? await reasonOf(res, signal)
            : void await res.body?.cancel()
          throw refusal(res.status, said)
        }
        return await read(res, signal)
      },
      { signal: req.signal, observe: options.observe },
    )
  }
  let modelUrl = async (req: Request) =>
    `https://${VERTEX_HOST}/v1/projects/${
      (await auth()).project
    }/locations/global/publishers/google/models/${req.model}`
  let delivery = (receipt: MediaReceipt) =>
    (filming(receipt.model)
      ? videoReply
      : composing(receipt.model)
      ? songReply
      : mediaReply)(receipt, store)
  // Checkpoint the private receipt before storing and delivering its media.
  let delivered = async (req: Request, receipt: MediaReceipt) => {
    await receivedMedia(req, receipt, options.receipts)
    let reply = await delivery(receipt)
    await options.receipts?.save({ ...receipt, response: undefined, reply })
    return reply
  }
  let film = async (req: Request): Promise<Reply> => {
    let shot = shotOf(req.model, req.input)
    let body = videoBody(req, shot)
    await mediaRoom(store)
    let url = await modelUrl(req)
    await submitted(req)
    let started = await ask(
      req,
      url + ':predictLongRunning',
      body,
      'video',
      answerOf<Operation>,
    )
    if (!started.name) throw fault('transport', 'named no video operation')
    await acknowledged(req, {})
    // Asking after the operation is free, so an ask that fails on the way,
    // or that Vertex AI says may pass, is asked again: the video is paid for.
    let until = now() + FILMING
    let operation: Operation = {}
    while (!operation.done) {
      if (now() > until) throw fault('stalled', 'made no video in 10 minutes')
      await sleep(options.poll ?? 10_000, req.signal)
      req.signal?.throwIfAborted()
      operation = await ask(
        req,
        url + ':fetchPredictOperation',
        {
          operationName: started.name,
        },
        'video operation',
        answerOf<Operation>,
      ).catch((error) => {
        req.signal?.throwIfAborted()
        if (
          error instanceof ModelError &&
          (error.retry || error.code == 'transport' || error.code == 'stalled')
        ) return {}
        throw error
      })
    }
    began(req)
    checkedVideo(operation)
    let id = started.name.split('/').at(-1)!
    return await delivered(req, {
      provider: PROVIDER,
      call: req.call ?? id,
      id,
      model: req.model,
      input: req.input,
      response: operation,
      cost: shotCost(req.model, shot),
      costReported: false,
    })
  }
  let compose = async (req: Request): Promise<Reply> => {
    let body = songBody(req)
    await mediaRoom(store)
    let url = await modelUrl(req)
    await submitted(req)
    let response = await ask(
      req,
      url + ':generateContent',
      body,
      'music',
      async (res, signal) => {
        await acknowledged(req, {})
        return await answerOf<Answer>(res, signal)
      },
    )
    began(req)
    checkedSong(response)
    let id = response.responseId ?? req.call ?? crypto.randomUUID()
    return await delivered(req, {
      provider: PROVIDER,
      call: req.call ?? id,
      id,
      model: req.model,
      input: req.input,
      response,
      cost: songQuote(req, Infinity)!.dollars,
      costReported: false,
    })
  }
  let model: Model = async (req) => {
    req.signal?.throwIfAborted()
    let info = req.listing ?? models().find((model) => model.name == req.model)
    if (!info?.price) {
      throw new ModelError(
        'model',
        'Vertex AI has no listed model ' + req.model,
      )
    }
    if (filming(req.model)) return await film(req)
    if (composing(req.model)) return await compose(req)
    let image = info.modalities?.includes('image') ?? false
    let body = prompt(req, image)
    if (image) await mediaRoom(store)
    let url = await modelUrl(req)
    await submitted(req)
    if (!image) {
      let { price } = info
      return await ask(
        req,
        url + ':streamGenerateContent?alt=sse',
        body,
        'text',
        async (res) => {
          await acknowledged(req, {})
          if (!res.body) throw fault('transport', 'returned no response stream')
          return await textReply(req, jsonFrames(res.body, fault), price)
        },
      )
    }
    let response = await ask(
      req,
      url + ':generateContent',
      body,
      'image',
      async (res, signal) => {
        await acknowledged(req, {})
        return await answerOf<Answer>(res, signal)
      },
    )
    began(req)
    checked(response)
    let id = response.responseId ?? req.call ?? crypto.randomUUID()
    return await delivered(req, {
      provider: PROVIDER,
      call: req.call ?? id,
      id,
      model: req.model,
      input: req.input,
      response,
      cost: imageCost(response, info.price),
      costReported: false,
    })
  }
  return Object.assign(model, {
    list: () => Promise.resolve(models()),
    info: (name: string) =>
      Promise.resolve(models().find((model) => model.name == name)),
    reads: mediaLimits,
    quote: (req: Request, remaining: number) => quote(req, remaining, now()),
    recover: (call: string) => recoveredMedia(call, options.receipts, delivery),
  })
}
