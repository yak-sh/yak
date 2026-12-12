/** Google Cloud Vertex AI as a portable model. @module */
import { bodyOf, holding } from '@yaks/blob'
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
  type Request,
  submitted,
} from '@yaks/model'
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
import { quote } from './quote.ts'

export { catalogue, NANO_BANANA, PROVIDER } from './catalogue.ts'

export const VERTEX_HOST = 'aiplatform.googleapis.com'
const MAX_RESPONSE = 64 * 1024 * 1024

/** The host's fetch, store and vault-backed key reader. */
export type Options = Pick<Lent, 'fetch' | 'store' | 'receipts'> & {
  key: () => string | undefined
  now?: () => number
}

let fault = (code: string, message: string) =>
  new ModelError(code, 'Vertex AI ' + message)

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
    throw fault('transport', 'connection failed')
  }
}

let imageAnswer = async (
  res: Response,
  signal?: AbortSignal,
): Promise<Answer> => {
  if (!res.body) throw fault('transport', 'returned no response body')
  let bytes = await holding(bodyOf(res), MAX_RESPONSE).catch((error) => {
    signal?.throwIfAborted()
    if (error instanceof Stalled) throw fault('stalled', error.message)
    throw fault('transport', 'image response was interrupted')
  })
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw fault('media_payload', 'image response exceeds 64 MiB')
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as Answer
  } catch {
    throw fault('transport', 'returned invalid image JSON')
  }
}

/** A model serving Gemini text and image requests on the service account's project. */
export let vertex = (options: Options): Model => {
  let now = options.now ?? Date.now
  let auth = authorizing(options.fetch, options.key, now)
  let models = () => catalogue(now())
  let store = { store: options.store, maxBytes: MAX_RESPONSE }
  let model: Model = async (req) => {
    req.signal?.throwIfAborted()
    let info = req.listing ?? models().find((model) => model.name == req.model)
    if (!info?.price) {
      throw new ModelError(
        'model',
        'Vertex AI has no listed model ' + req.model,
      )
    }
    let image = info.modalities?.includes('image') ?? false
    let body = prompt(req, image)
    if (image) await mediaRoom(store)
    let { bearer, project } = await auth()
    req.signal?.throwIfAborted()
    let url =
      `https://${VERTEX_HOST}/v1/projects/${project}/locations/global/publishers/google/models/${req.model}`
    await submitted(req)
    let res = await posted(
      watched(options.fetch, stallMs(req)),
      url + (image ? ':generateContent' : ':streamGenerateContent?alt=sse'),
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + bearer,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: req.signal,
        redirect: 'manual',
      },
    )
    if (!res.ok) {
      await res.body?.cancel()
      throw refusal(res.status)
    }
    await acknowledged(req, {})
    if (!image) {
      if (!res.body) throw fault('transport', 'returned no response stream')
      return await textReply(req, jsonFrames(res.body, fault), info.price)
    }
    let response = await imageAnswer(res, req.signal)
    began(req)
    checked(response)
    let id = response.responseId ?? req.call ?? crypto.randomUUID()
    let receipt: MediaReceipt = {
      provider: PROVIDER,
      call: req.call ?? id,
      id,
      model: req.model,
      input: req.input,
      response,
      cost: imageCost(response, info.price),
      costReported: false,
    }
    await receivedMedia(req, receipt, options.receipts)
    let reply = await mediaReply(receipt, store)
    await options.receipts?.save({ ...receipt, response: undefined, reply })
    return reply
  }
  return Object.assign(model, {
    list: () => Promise.resolve(models()),
    info: (name: string) =>
      Promise.resolve(models().find((model) => model.name == name)),
    reads: mediaLimits,
    quote: (req: Request, remaining: number) => quote(req, remaining, now()),
    recover: (call: string) =>
      recoveredMedia(
        call,
        options.receipts,
        (receipt) => mediaReply(receipt, store),
      ),
  })
}
