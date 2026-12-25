import { type Scope, sharing } from '@yaks/fp'
import { type Catalogue, catalogue, speechModels } from './list.ts'
export { listed, listing } from './list.ts'
/** OpenRouter's stateless OpenResponses adapter. */
import {
  type CacheContext,
  type MediaReceipts,
  type Model,
  prefixCacheMark,
  recoveredMedia,
  type Reply,
  type Request,
} from '@yaks/model'
import {
  type Options as ResponsesOptions,
  responses as openResponses,
} from '@yaks/openai'
import { chat, type MediaOptions } from './chat.ts'
import { speech } from './speech.ts'
import { deliver } from './media.ts'
import { openrouterDoc } from './vocab.ts'
import { alibabaCache, responseBody, tools } from './prompt.ts'

export { openrouterDoc }
export type Options =
  & Pick<ResponsesOptions, 'fetch' | 'signal' | 'observe' | 'clock'>
  & {
    /** Obtain an OpenRouter API key. Never supply another provider's credentials. */
    key: () => string | Promise<string>
    media?: MediaOptions
    /** Private provider output used to resume delivery without purchasing again. */
    receipts?: MediaReceipts
    /** Models served by OpenRouter's byte-stream speech endpoint. */
    speech?: readonly string[]
    /** who may share a read under way (@yaks/model `Lent.scope`) */
    scope?: Scope
  }

/** Always sends complete context. OpenRouter rejects stored continuations. */
export let responses = (options: Options): Model => {
  let call = (req?: Request) =>
    openResponses({
      ...options,
      provider: 'openrouter',
      credential: async () => ({
        token: await options.key(),
        base: 'https://openrouter.ai/api/v1',
      }),
      store: false,
      web: false,
      shape: req ? (body) => responseBody(req, body) : undefined,
    })
  let speakers = new Map<'speech', string[]>()
  let catalogues = new Map<'models', Catalogue>()
  let speechNames = () =>
    sharing(
      speakers,
      'speech',
      () => speechModels(options.fetch, options),
      {
        scope: options.scope,
      },
    )
  let described = () =>
    sharing(
      catalogues,
      'models',
      () => catalogue(options.fetch, options),
      {
        scope: options.scope,
      },
    )
  let model: Model = async (request) => {
    await options.key()
    let audio = request.modalities?.includes('audio')
    let names = options.speech ??
      (audio ? await speechNames() : [])
    return names.includes(request.model)
      ? speech(request, options)
      : request.modalities?.some((m) => m == 'audio' || m == 'image')
      ? chat(request, options)
      : alibabaCache(request.model)
      ? chat(request, options)
      : call(request)({
        ...request,
        tools: tools(request.tools),
        anchor: undefined,
      })
  }
  return Object.assign(
    model,
    {
      list: async () => (await described()).models,
      reads: async (name: string) => (await described()).reads.get(name) ?? {},
      info: async (name: string) => {
        await options.key()
        return (await described()).models.find((m) => m.name == name)
      },
      vocab: openrouterDoc,
      recover: (id: string) =>
        recoveredMedia(id, options.receipts, (receipt) => {
          let response = receipt.response as { api?: string }
          return response.api == 'responses'
            ? call().recover!(id)
            : deliver(receipt, options)
        }),
      mark: (reply: Reply, cache?: CacheContext) => ({
        openrouter: { response_id: reply.id, ...prefixCacheMark(reply, cache) },
      }),
    },
  )
}
