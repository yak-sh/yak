// @yaks/openai as a provider a config names (@yaks/model `ProviderFacet`):
// `openai`, signed in with an API key the host keeps or the ChatGPT grant in the person's OpenAI connection, generating images into the host's
// artifact store and searching the web. A config may aim it at another
// OpenAI-compatible endpoint instead (`base`), or reach OpenAI through a
// Cloudflare AI Gateway (`gateway`), and pay with a key of its own (`key`).
// Its transport loads on the first ask. Its own door (`native`) answers the
// names a config aliases to OpenAI models, one Chat Completions call each.

import { Refused } from '@yaks/graph/errors'
import {
  accountEid,
  accountHome,
  deferredModel,
  type Lent,
  type Model,
  ModelError,
  type Native,
  type Spending,
} from '@yaks/model'
import {
  CODEX,
  type Credential,
  fromChatGPT,
  fromEnv,
  OPENAI,
} from './credential.ts'
import type { ImageGeneration, Images } from './images.ts'
import { generations, image, imageListed, imageQuote } from './generations.ts'
import type { TransportCredential } from './transport.ts'
import { openaiDoc, responseAnchor } from './vocab.ts'
import { marking } from './mark.ts'
import { native as door } from './native.ts'
import { reads } from './reads.ts'

/** How the harness signs in to OpenAI over what it was lent. */
export type SignedIn = {
  credential: () => Promise<Credential>
  refresh: (stale: TransportCredential) => Promise<Credential>
}

type Key = () => string | undefined

// The API key the host keeps, in its vault or its settings.
let hostKey = (lent: Pick<Lent, 'env' | 'secret'>) =>
  fromEnv(lent.secret ?? lent.env)

/** OpenAI's credential: `OPENAI_API_KEY`, else the person's ChatGPT grant,
 * refreshed through their connection when the Codex backend refuses it. */
export let signedIn = (
  lent: Pick<Lent, 'env' | 'secret' | 'key' | 'refresh'>,
  own?: string | Key,
): SignedIn => {
  let keyed = (): Credential | undefined => {
    let token = typeof own == 'function' ? own() : own
    return token ? { token, base: OPENAI } : hostKey(lent)
  }
  let credential = async (): Promise<Credential> => {
    let key = keyed()
    if (key) return key
    let token = await lent.key('openai')
    if (!token) {
      throw new Refused(
        'OpenAI is not connected. Authorize OpenAI or set OPENAI_API_KEY.',
      )
    }
    return fromChatGPT(token)
  }
  return {
    credential,
    refresh: async (stale) => {
      let key = keyed()
      if (key || stale.base != CODEX) return key ?? await credential()
      let token = await lent.refresh('openai', stale.token)
      if (!token) {
        throw new Refused('OpenAI is not connected. Authorize OpenAI again.')
      }
      return fromChatGPT(token)
    },
  }
}

// How a configured endpoint is opened (Options `base`, `gateway`).
let opened = (
  lent: Pick<Lent, 'env' | 'secret' | 'key'>,
  base: string,
  key: Key,
): Pick<SignedIn, 'credential'> => ({
  credential: async () => ({
    token: key() ?? hostKey(lent)?.token ?? await lent.key('openai') ?? '',
    base: base.replace(/\/+$/, ''),
  }),
})

/** The image tool's settings, or `false` for none. */
export type ImageOptions = { tool?: ImageGeneration; maxBytes?: number }

/** The plugin's options in a config. */
export type Options = {
  /** generate images (default on, unless `HARNESS_IMAGES=0`) */
  images?: ImageOptions | false
  /** offer hosted web search (default on, unless `HARNESS_WEB=0`) */
  web?: boolean
  /** Disable Responses storage, including continuation by response ID. */
  store?: false
  /** allow acknowledged Responses calls to be recovered after a disconnect */
  background?: boolean
  /** Reuse a Worker WebSocket for saved Responses continuations. */
  socket?: readonly string[]
  /** an OpenAI-compatible endpoint to call instead of OpenAI's own, opened
   * by `OPENAI_API_KEY`, else the lent `openai` key, else by nothing, which
   * leaves the endpoint to authenticate the call (an AI Gateway's own key) */
  base?: string
  /** headers every request carries */
  headers?: Record<string, string>
  /** a Cloudflare AI Gateway to reach OpenAI through, where no `base` is
   * given: its account and its id, and the token of a gateway that keeps
   * OpenAI's key itself (sent as `cf-aig-authorization`) */
  gateway?: { account?: string; id?: string; token?: string }
  /** the API key to call with, before `OPENAI_API_KEY` and the lent key */
  key?: string
  /** the API key for conversational models when images use a separate key */
  textKey?: string
  /** Whether a missing configured key can use an environment key or grant */
  credentialFallback?: boolean
  /** names its own door answers (`native`), each the OpenAI model that
   * answers it */
  aliases?: Record<string, string>
}

// The endpoint options aim at, or none for OpenAI's own.
let aimed = (options: Options): string | undefined => {
  let { account, id } = options.gateway ?? {}
  return options.base ||
    (account && id
      ? `https://gateway.ai.cloudflare.com/v1/${account}/${id}/openai`
      : undefined)
}

/** Where the models `providers` makes with `options` call, so a host may
 * send a credential it lends them there and nowhere else. */
export let hosts = (options: Options = {}): string[] => [
  new URL(aimed(options) ?? OPENAI).host,
]

/** A single request only needs the key of the model it calls. Keep it
 * under `key` so existing executors can read it. */
export let modelOptions = (options: Options, model: string): Options => {
  let { textKey, ...shared } = options
  return { ...shared, key: image(model) ? shared.key : textKey ?? shared.key }
}

/** Explicit options override the setting; otherwise images are on. */
export let configuredImages = (
  store: Lent['store'],
  options: ImageOptions | false | undefined,
  setting: string | undefined,
): Images | undefined => {
  if (options === false) return undefined
  if (options) return { ...options, store }
  if (setting == '0') return undefined
  if (setting != null && setting != '' && setting != '1') {
    throw new Error('HARNESS_IMAGES must be 0 (disabled) or 1 (enabled)')
  }
  return { store }
}

let configuredOnly = {
  env: () => undefined,
  key: () => Promise.resolve(undefined),
  refresh: () => Promise.resolve(undefined),
}

let authOf = (
  lent: Lent,
  options: Options,
): Pick<Lent, 'env' | 'secret' | 'key' | 'refresh'> =>
  options.credentialFallback === false ? configuredOnly : lent

/** Sign only with the Codex account named in the request. No API key,
 * gateway or fallback account can pick up the charge. */
export let subscription = (
  lent: Pick<Lent, 'accountFile' | 'fetch' | 'env' | 'observe' | 'clock'>,
  options: Pick<Options, 'web'>,
): Model => {
  let ask: Model = async (req) => {
    let raw = req.account && await lent.accountFile?.(req.account, 'auth.json')
    let saved: {
      auth_mode?: string
      tokens?: {
        access_token?: string
        account_id?: string
      }
    } | undefined
    try {
      if (raw) saved = JSON.parse(raw)
    } catch {
      throw new ModelError(
        'no_credential',
        'The selected Codex login is unreadable',
      )
    }
    let token = saved?.tokens?.access_token
    let credential = saved?.auth_mode == 'chatgpt' && typeof token == 'string'
      ? fromChatGPT(token)
      : undefined
    if (!credential || credential.account !== saved?.tokens?.account_id) {
      throw new ModelError(
        'no_credential',
        'The selected Codex login is unavailable',
      )
    }
    let { responses } = await import('./responses.ts')
    return responses({
      credential: () => credential,
      account: accountEid(req.account!),
      fetch: lent.fetch,
      observe: lent.observe,
      clock: lent.clock,
      redact: true,
      web: options.web ?? lent.env('HARNESS_WEB') != '0',
    })({ ...req, serviceTier: undefined })
  }
  // What it reads is known before a login is: a host asks before each step.
  // The backend documents no cache lifetime, so its provider row's
  // `cache_retention` says it, and the expiry is unknown without one.
  return Object.assign(ask, {
    reads,
    converts: true as const,
    vocab: openaiDoc,
    mark: marking('openai'),
  })
}

/** `openai`, served over what the host lends: a GPT Image model's name
 * answers with an image kept in the lent store (generations.ts), any other
 * with the Responses API. Where the host lends account files, `codex` too
 * (the Codex subscription). */
export let providers = (
  lent: Lent,
  options: Options = {},
): Record<string, Model> => {
  let images = configuredImages(
    lent.store,
    options.images,
    lent.env('HARNESS_IMAGES'),
  )
  let base = aimed(options), token = options.gateway?.token
  let auth = authOf(lent, options)
  let textKey = () => options.textKey ?? options.key
  let imageKey = () => options.key
  // OpenAI can count input tokens whether or not responses are stored.
  // A custom endpoint or ChatGPT grant offers neither capability here.
  let counts = () => !options.base && !!(base || textKey() || hostKey(auth))
  // The host's key can be written or removed while this runs, and the Codex
  // backend a grant then reaches stores nothing, so each request is served as
  // the credential of that moment allows.
  let stores = () => counts() && options.store !== false
  let signing = (key: Key) =>
    base
      ? {
        ...opened(auth, base, key),
        ...options.credentialFallback === false
          ? {}
          : { authentication: 'optional' as const },
      }
      : signedIn(auth, key)
  let headers = {
    ...options.headers,
    ...token ? { 'cf-aig-authorization': `Bearer ${token}` } : {},
  }
  // A ChatGPT grant spends the plan Codex reports, which this machine keeps
  // under the account the Codex CLI signs in with.
  let dir = accountHome('codex', lent.env)
  let served = (store: boolean, count: boolean) => {
    // OpenAI's own API keeps a cached prefix for at least its documented
    // model's retention, so each reply records when its prefix expires, and a
    // session sends the instructions it cached until then. Nothing documents a
    // lifetime for the Codex backend or another endpoint: unknown there.
    let retention = store ? 'openai-default' as const : undefined
    return deferredModel(
      () =>
        import('./responses.ts').then(({ responses }) =>
          responses({
            ...signing(textKey),
            account: dir ? accountEid(dir) : undefined,
            headers,
            fetch: lent.fetch,
            redact: true,
            images,
            web: options.web ?? lent.env('HARNESS_WEB') != '0',
            background: options.background,
            socket: options.socket,
            receipts: lent.receipts,
            observe: lent.observe,
            clock: lent.clock,
            scope: lent.scope,
            hold: lent.hold,
            store,
            count,
            retention,
          })
        ),
      {
        vocab: openaiDoc,
        mark: marking('openai', retention),
        anchor: (comps) => store ? responseAnchor(comps) : undefined,
        lateResults: true,
        converts: true,
        ...options.socket?.length ? { warm: true } : {},
        recover: true,
        ...options.background ? { retrieve: true } : {},
        info: true,
        // OpenAI's own API counts a request's input, anchored history and all.
        ...count ? { count: true as const } : {},
        reads,
      },
    )
  }
  let stored = served(true, true), replayed = served(false, counts())
  let current = () => stores() ? stored : replayed
  let text = current()
  let pictures = generations({
    credential: signing(imageKey).credential,
    headers,
    fetch: lent.fetch,
    media: { store: lent.store, maxBytes: images?.maxBytes },
    receipts: lent.receipts,
    observe: lent.observe,
    clock: lent.clock,
  })
  return {
    openai: Object.assign(
      (req: Parameters<Model>[0]) =>
        image(req.model) ? pictures(req) : current()(req),
      text,
      {
        mark: ((...args) => current().mark!(...args)) as Model['mark'],
        anchor: ((comps) => current().anchor!(comps)) as Model['anchor'],
        quote: (req: Parameters<Model>[0], remaining: number) =>
          image(req.model) ? imageQuote(req, remaining) : undefined,
        info: (name: string) =>
          image(name) ? Promise.resolve(imageListed(name)) : text.info!(name),
        recover: async (call: string) =>
          image(String((await lent.receipts?.read(call))?.model))
            ? pictures.recover(call)
            : text.recover!(call),
      },
    ),
    // The Codex plan, reached as the Codex CLI reaches it: the ChatGPT
    // backend, signed in with the account a step names and nothing else.
    ...lent.accountFile && { codex: codex(lent, options) },
  }
}

/** `codex`, the Codex subscription: every step on the account its request
 * names (`using{account}`, a Codex login's directory), which a graded step
 * is given by the plan with the most room under its pace. */
let codex = (
  lent: Pick<Lent, 'accountFile' | 'fetch' | 'env' | 'observe' | 'clock'>,
  options: Pick<Options, 'web'>,
): Model => {
  let model = subscription(lent, options)
  return Object.assign(model, { subscription: { plan: 'codex', model } })
}

/** Its own door (native.ts): one Chat Completions call for each name
 * `aliases` gives an OpenAI model, on the key and endpoint `providers` calls
 * with, held to what `spending` affords. */
export let native = (
  lent: Lent,
  options: Options,
  spending: Spending,
): Native => {
  let token = options.gateway?.token
  return door(lent, {
    aliases: options.aliases,
    base: aimed(options),
    key: options.textKey ?? options.key ??
      hostKey(authOf(lent, options))?.token,
    headers: {
      ...options.headers,
      ...token ? { 'cf-aig-authorization': `Bearer ${token}` } : {},
    },
  }, spending)
}
