// The account a host hears and speaks through, onto @yaks/speech's providers
// (Deepgram, OpenAI, ElevenLabs, OpenRouter, Google, Gemini): the keys they are asked
// with, what the pilot may spend, and what each space is charged, from its
// budget shared with models. An app's ./api/speech/ doors (app-speech.ts,
// app-listen.ts) and an Operator's calls both speak through it.
//
// Each provider's key is the host's own, read by the name in SECRETS; one with
// none is off. Google's is its service account, whose short-lived token is the
// key it is asked with, in the account's project (`MINTS`). While speech is a
// pilot, SPEECH_FLOOR is the credit left on an account that says its balance
// below which every request to it is refused: its balance at the start less
// what the pilot may spend. OpenAI's says none; its project holds it to $10 a
// month instead.
//
// A provider in OWN is also spoken through with a space's own credential,
// whose account pays, so nothing is charged here: the connection through the
// integration of the same name (@yaks/connections' `elevenlabs`, a pasted
// key), else the sign-in of the service's own MCP server the person
// connected (@yaks/connections/mcp `hostKey`), sent to the provider's API as
// a bearer token. Designing, keeping and cloning voices go through such a
// credential only: their price is not said before they are made, and a voice
// made is kept on the account that made it, which is never the platform's,
// as the account's own voices are listed beside the premade ones.
import { type Ledger, onHold } from '@yaks/billing/model-spend'
import type { Bucket } from '@yaks/blob'
import { patient } from '@yaks/blob/object'
import {
  CONNECTION,
  credential,
  type Ctx as Connecting,
  grantedTo,
  used,
} from '@yaks/connections'
import {
  type Asking,
  comp,
  type ConnectionEnv,
  type ConnectionReads,
} from '@yaks/connections/connection-reads'
import { hostKey, reachedIn } from '@yaks/connections/mcp'
import { vaulted } from '@yaks/connections/vault'
import type { Door } from '@yaks/durable-object/door'
import { expiring } from '@yaks/fp'
import type { Bundle } from '@yaks/graph'
import type { Scheme } from '@yaks/hook'
import { ModelError } from '@yaks/model'
import type { Observe } from '@yaks/outside'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { line } from '@yaks/query'
import {
  balance,
  DEEPGRAM,
  ELEVENLABS,
  type Format,
  GEMINI,
  GOOGLE,
  hear,
  type Heard,
  heard,
  type Open,
  OPENAI,
  OPENROUTER,
  type Provider,
  speak,
  type Spoken,
  spoken,
} from '@yaks/speech'
import {
  aloud,
  type On,
  paceOf,
  PROVIDERS,
  voiceOf,
} from '@yaks/speech/choices'
import { CallError } from '@yaks/tools/errors'
import { authorizing } from '@yaks/vertex-ai/auth'
import { caught, observed, observer } from '@yaks/workerd/defects'
import { refreshing } from '@yaks/workerd/shared'
import { upgrading } from '@yaks/workerd/socket'
import type { Asked } from './api-answers.ts'

/** The keys and limits speech runs on, by the names a host binds them. */
export type SpeechKeys = {
  DEEPGRAM_API_KEY?: string
  OPENAI_VOICE_KEY?: string
  ELEVENLABS_API_KEY?: string
  GOOGLE_VERTEX_SERVICE_ACCOUNT?: string
  GEMINI_API_KEY?: string
  /** what a provider's own line signs its webhook with, and whether its
   * carriers prove their attestation (`LINES`) */
  OPENAI_CALLS_SECRET?: string
  OPENAI_CALLS_ATTESTS?: string
  SPEECH_FLOOR?: string
  /** every provider's address, for a test */
  SPEECH_API?: string
}

/** The deployment speech answers in. */
export type SpeechEnv = SpeechKeys & ConnectionEnv & { BLOBS: Bucket }

/** What a host lends speech. */
export type SpeechHost<E> = {
  /** `env` with the host's own provider keys on it */
  keyed: (env: E) => Promise<E>
  /** the ledger a space's spending is written on */
  ledger: (env: E) => Ledger
  directory: (env: E) => Pick<Directory, 'appAt' | 'withBudget'>
  /** the door to an app's store */
  store: (env: E, space: Space, app: App) => Door
  connections: () => Promise<
    Pick<ConnectionReads<E & ConnectionEnv>, 'ctxOf' | 'ownConnection'>
  >
  /** why the caller may not ask the app's models, or null */
  denied: (asked: Asked<E>) => Promise<Response | null>
}

/** The providers yaks.app hears and speaks through, and the name its own
 * key for each is read by (a host's keys, `SpeechHost.keyed`). */
export let SECRETS: Map<Provider, keyof SpeechKeys> = new Map([
  [DEEPGRAM, 'DEEPGRAM_API_KEY'],
  [OPENAI, 'OPENAI_VOICE_KEY'],
  [ELEVENLABS, 'ELEVENLABS_API_KEY'],
  [GOOGLE, 'GOOGLE_VERTEX_SERVICE_ACCOUNT'],
  [GEMINI, 'GEMINI_API_KEY'],
])

/** What makes the key a provider asked in a place of its account's own
 * (@yaks/speech `Provider.placed`) is asked with, from its secret, the
 * account's credential: a short-lived token, and the place. */
type Mint = (secret: string) => Promise<{ key: string; place: string }>

// Google's service account, exchanged for an hour's token in its project and
// held until a minute before it ends (@yaks/vertex-ai `authorizing`).
let account: string | undefined
let vertex = authorizing(
  (input, init) => fetch(input, init),
  () => account,
  Date.now,
  { observe: observed },
)

/** The providers whose secret is an account a key is made from, by name. */
let MINTS = new Map<string, Mint>([
  [GOOGLE.name, async (secret) => {
    account = secret
    let { bearer, project } = await vertex()
    return { key: bearer, place: project }
  }],
])

/** The providers a space may speak through with a key of its own, by the
 * name of the integration its connection is through. OpenRouter is only
 * that: yaks.app keeps no key of its own for it. */
export let OWN: Map<string, Provider> = new Map(
  [ELEVENLABS, OPENROUTER].map((p) => [p.name, p]),
)

/** The providers whose own line carries calls sent to them over SIP
 * (an Operator's carried calls), the secret their webhook is signed with,
 * how, and the flag that says the line's carriers prove their attestation.
 * Until the flag is on, a call's headers vouch nobody (T-9003). */
export let LINES: Map<
  Provider,
  { secret: keyof SpeechKeys; scheme: Scheme; attests: keyof SpeechKeys }
> = new Map([
  [OPENAI, {
    secret: 'OPENAI_CALLS_SECRET',
    scheme: 'standard',
    attests: 'OPENAI_CALLS_ATTESTS',
  }],
])

/** The platform provider for reading text and hearing recordings. */
export let defaultSpeech = (env: SpeechKeys): Provider =>
  isOn(env, ELEVENLABS) ? ELEVENLABS : DEEPGRAM

/** The provider named by a speech API request. */
export let speechProvider = (name: string): Provider | undefined =>
  [...SECRETS.keys()].find((provider) => provider.name == name) ??
    OWN.get(name)

/** A provider and the key it is asked with: a space's own connection's
 * (`own`), whose account pays, or the platform's, charged to the space. */
export type Voicing = {
  provider: Provider
  key: string
  own: boolean
  observe?: Observe
}

/** A space's own credential for a provider: a pasted key, sent as the
 * provider sends one (no `header`), or what the service's MCP server took,
 * sent in the header it names or as a bearer token (null). */
export type Own = { key: string; header?: string | null }

// `provider` asked with `own` the way it is sent.
let sending = (provider: Provider, own: Own): Provider =>
  own.header === undefined ? provider : own.header == null
    ? {
      ...provider,
      header: 'authorization',
      authorization: (key) => `Bearer ${key}`,
    }
    : { ...provider, header: own.header, authorization: (key) => key }

/** `provider` asked with `own`, a space's own credential, else with the
 * platform's key, or null where neither is. */
export let voicing = async (
  env: SpeechKeys,
  provider: Provider = defaultSpeech(env),
  own?: Own,
): Promise<Voicing | null> => {
  if (own) {
    let sent = sending(provider, own)
    return {
      provider: env.SPEECH_API ? aimed(sent, env.SPEECH_API) : sent,
      key: own.key,
      own: true,
      observe: observer(),
    }
  }
  let on = await speechOf(env, provider)
  return on && { ...on, own: false }
}

// The host a provider's API is at, which a credential for it goes to.
let hostOf = (provider: Provider) => new URL(provider.api).host

let OWN_ONLY =
  'Designing, keeping and cloning voices needs your own ElevenLabs account: sign in to it, or paste its key, at your space’s connections, and the voices are kept there.'

/** `on`, where it is a space's own key: refused otherwise, since making a
 * voice is priced by nobody before it is made, and kept on the account. */
export let making = (on: Voicing | null): Voicing => {
  if (!on?.own) throw new ModelError('speech_own', OWN_ONLY)
  return on
}

// The secret yaks.app holds for `provider`, if any.
let secretOf = (env: SpeechKeys, provider: Provider) => {
  // By name: a copy of a provider aimed elsewhere (SPEECH_API) is the same.
  let name = [...SECRETS].find(([p]) => p.name == provider.name)?.[1]
  let secret = name && env[name]
  return typeof secret == 'string' && secret ? secret : undefined
}

/** Whether speech through `provider` is on here: yaks.app holds its key. */
export let isOn = (
  env: SpeechKeys,
  provider: Provider = defaultSpeech(env),
): boolean => !!secretOf(env, provider)

/** `provider` as it is asked here and the key it is asked with, or null
 * where it is off: one asked in its account's place has a key made from
 * the account's credential (`MINTS`), and is placed there. */
export let speechOf = async (
  env: SpeechKeys,
  provider: Provider = defaultSpeech(env),
): Promise<{ provider: Provider; key: string; observe?: Observe } | null> => {
  let secret = secretOf(env, provider)
  if (!secret) return null
  let mint = MINTS.get(provider.name)
  let minted = mint && await mint(secret)
  let placed = minted && provider.placed
    ? provider.placed(minted.place)
    : provider
  return {
    provider: env.SPEECH_API ? aimed(placed, env.SPEECH_API) : placed,
    key: minted ? minted.key : secret,
    observe: observer(),
  }
}

/** Which providers are on here, as @yaks/speech/choices asks. */
export let onHere = (env: SpeechKeys): On => (provider) => isOn(env, provider)

// Each provider's balance as last read, by name, and when. `fresh` lets one go
// after a minute; `last` keeps it, and answers while the next is read behind
// it, so only an isolate's first ask of a provider waits on its balance.
type Read = { at: number; dollars: number | undefined }
let fresh = expiring<string, Read>(60_000)
let last = new Map<string, Read>()
let PAUSED = 'Speech has spent what its pilot may, so it is paused for now.'

/** Why speech through `provider` is refused here, or null to go ahead:
 * switched off, or the pilot's spending reached (`SPEECH_FLOOR`). A balance
 * that can't be read is reported and lets speech go ahead. `env` holds the
 * host's keys (`SpeechHost.keyed`). */
export let paused = async (
  env: SpeechKeys,
  provider: Provider = defaultSpeech(env),
): Promise<string | null> => {
  if (!isOn(env, provider)) return 'Speech is unavailable on yaks.app.'
  let floor = Number(env.SPEECH_FLOOR)
  if (!provider.balance || !env.SPEECH_FLOOR || !Number.isFinite(floor)) {
    return null
  }
  let read = await refreshing(fresh, last, provider.name, async () => ({
    at: Date.now(),
    dollars: await balance((await speechOf(env, provider))!),
  }), 'speech balance').catch((error) => {
    caught(error, { request: 'speech balance', provider: provider.name })
    return undefined
  })
  return (read?.dollars ?? Infinity) < floor ? PAUSED : null
}

/** That speech through `provider` went ahead at `at` elsewhere (a call the
 * host let ring through): what this isolate says until its own reading of the
 * balance comes back. */
export let passed = (at: number, provider: Provider): void => {
  let newest = last.get(provider.name)
  if (!newest || newest.at < at) {
    last.set(provider.name, { at, dollars: undefined })
  }
}

/** Forget the balances read, for a test. */
export let unread = (): void => {
  for (let { name } of PROVIDERS) fresh.delete(name)
  last.clear()
}

// A provider aimed at `api` (SPEECH_API), its streams with it.
let aimed = (provider: Provider, api: string): Provider => ({
  ...provider,
  api,
  live: api.replace(/^http/, 'ws'),
})

// The MCP servers connected in `space` for everyone there by someone who
// owns it (@yaks/connections/mcp `sharing`).
let everyones = async (c: Pick<Connecting, 'graph'>, space: string) => {
  let owner = (r: Bundle) => String(comp(r, 'mcp_server').owner)
  let shared = await c.graph.read(
    line`.mcp_server.space=${space}&.mcp_server.everyone=true&*`,
  )
  if (!shared.length) return []
  let owning = new Set(
    (await c.graph.read(
      line`.member.space=${space}&.member.person=${[
        ...new Set(shared.map(owner)),
      ]}&.member.role=owner&*`,
    )).map((m) => String(comp(m, 'member').person)),
  )
  return shared.filter((r) => owning.has(owner(r)))
}

// What a failure in a socket's listener is reported with.
let SPEAK = { request: 'speech speak' }

// What every voice's sample says, kept by voice and pace. A new line needs a
// new SAMPLES prefix, so no voice keeps playing the old one.
let SAMPLE =
  'Hello, I’m your Operator. Tell me what you’d like changed, and I’ll get it done.'
let SAMPLES = 'speech/samples/1/'

/** What speaking takes besides its words. */
export type Speaking = {
  provider?: Provider
  /** a space's own key for `provider`, whose account pays, sent as
   * `provider` sends it (a `Voicing`'s) */
  key?: string
  /** the person whose work it is (@yaks/billing/model-spend `Paying`) */
  person?: string
  voice?: string
  format?: Format
  speed?: number
  /** one of `provider`'s `speak.models`, its first by default */
  model?: string
  signal?: AbortSignal
  /** what opens a provider's stream, where it speaks over one */
  open?: Open
}

/** Speech on a host's keys, charged on its ledger. */
export type SpeechAccount<E> = {
  appKey: (
    env: E,
    app: { eid: string },
    provider: Provider,
    person?: string | null,
    space?: string,
  ) => Promise<Own | undefined>
  ownKey: (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
    provider: Provider,
  ) => Promise<Own | undefined>
  speechOn: (
    env: E,
  ) => (name: string) => Promise<
    { provider: Provider; key: string; observe?: Observe } | null
  >
  speaking: (
    env: E,
    space: Space,
    text: string,
    o?: Speaking,
  ) => Promise<Spoken>
  hearing: (
    env: E,
    space: Space,
    audio: BodyInit,
    type: string,
    seconds?: number,
    person?: string,
    selected?: Voicing,
  ) => Promise<Heard>
  sampled: (
    env: E,
    space: Space,
    voice: string,
    pace?: string,
  ) => Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string }>
}

/** Speech for a host's spaces and their apps. */
export let speechAccount = <E extends SpeechEnv>(
  host: SpeechHost<E>,
): SpeechAccount<E> => {
  /** The credential `app` speaks through `provider` with: the key of the
   * connection through it that the app uses (@yaks/connections `used`), else
   * the sign-in of the service's MCP server that `person` granted the app,
   * else that of one connected in the app's `space` for everyone there by
   * someone who owns it, as the space's Operator uses one; undefined where it
   * has none. */
  let appKey = async (
    env: E,
    app: { eid: string },
    provider: Provider,
    person?: string | null,
    space?: string,
  ): Promise<Own | undefined> => {
    if (!vaulted(env)) return undefined
    let { ctxOf } = await host.connections()
    let c = ctxOf(env)
    let r = (await used(c, app.eid)).find((r) =>
      comp(r.connection, CONNECTION).integration == provider.name
    )
    let key = r && await credential(c, r.connection.entity.eid)
    if (key) return { key }
    let granted = person
      ? await grantedTo(c.graph.read, { app: app.eid, person })
      : []
    return await hostKey(c, granted, hostOf(provider)) ??
      (space
        ? await hostKey(c, await everyones(c, space), hostOf(provider))
        : undefined)
  }

  /** The credential the Operator speaks through `provider` with for `person`:
   * the key of the connection through it they hold, or their space's when
   * they own it (@yaks/connections/connection-reads `ownConnection`), else
   * the sign-in of the service's MCP server they connected in that space. */
  let ownKey = async (
    env: E,
    ctx: Asking,
    space: Pick<Space, 'eid'>,
    provider: Provider,
  ): Promise<Own | undefined> => {
    if (!vaulted(env) || !ctx.person) return undefined
    let { ctxOf, ownConnection } = await host.connections()
    let c = ctxOf(env)
    let b = await ownConnection(env, ctx, space, provider.name)
    let key = b && await credential(c, b.entity.eid)
    if (key) return { key }
    let servers = await c.graph.read(
      line`.mcp_server.owner=${ctx.person}&*`,
    )
    return await hostKey(
      c,
      servers.filter((r) => reachedIn(r, space.eid)),
      hostOf(provider),
    )
  }

  /** A provider by its name, placed and keyed as yaks.app's calls ask it. */
  let speechOn = (env: E) => async (name: string) => {
    let provider = speechProvider(name)
    return provider ? speechOf(await host.keyed(env), provider) : null
  }

  // Speech for `space` while the pilot lets it, on a hold of the most it can
  // cost: the space's budget refuses it in the directory's own transaction
  // (@yaks/billing/model-spend `onHold`), and it is charged what it cost,
  // kept under `person`, whose work it is, if anybody's.
  let charged = async <T extends { dollars: number }>(
    env: E,
    space: Space,
    most: number,
    provider: Provider | undefined,
    work: () => Promise<T>,
    person?: string,
  ) => {
    let why = await paused(env, provider)
    if (why) throw new ModelError('speech_off', why)
    return await onHold(
      host.ledger(env),
      space,
      most,
      'models',
      async (spent) => {
        let done = await work()
        spent(done.dollars)
        return done
      },
      { source: 'voice', person },
    )
  }

  /** `text` spoken for `space` through `provider` (the platform's by
   * default): the audio as it streams, charged to the space before it is asked
   * for, the work of `person`, if anybody's. */
  let speaking = async (
    env: E,
    space: Space,
    text: string,
    { provider, key, person, ...o }: Speaking = {},
  ) => {
    env = await host.keyed(env)
    o.open ??= upgrading(SPEAK)
    let on = await voicing(env, provider, key ? { key } : undefined)
    if (!on) {
      throw new ModelError('speech_off', 'Speech is unavailable on yaks.app.')
    }
    if (on.own) return await speak({ ...on, ...o, text })
    return await charged(
      env,
      space,
      spoken(on.provider, text, o.model),
      on.provider,
      () => speak({ ...on, ...o, text }),
      person,
    )
  }

  /** A recording heard for `space`, its minutes charged once heard, on a hold
   * of `seconds` of them (ten, unless the caller guesses longer) until the
   * provider says how long it was. `audio` may be a stream, sent as it is read.
   * Its dollars are kept under `person`, whose work it is, if anybody's. */
  let hearing = async (
    env: E,
    space: Space,
    audio: BodyInit,
    type: string,
    seconds = 10,
    person?: string,
    selected?: Voicing,
  ) => {
    env = await host.keyed(env)
    let on = selected ?? await voicing(env)
    if (!on) {
      throw new ModelError('speech_off', 'Speech is unavailable on yaks.app.')
    }
    let priced = on.provider.hear
    if (!priced) {
      throw new ModelError(
        'speech_off',
        `${on.provider.title} hears no recordings.`,
      )
    }
    let work = () => hear({ ...on, audio, type, seconds })
    if (on.own) return await work()
    return await charged(
      env,
      space,
      heard(priced, seconds),
      on.provider,
      work,
      person,
    )
  }

  /** `voice` saying the sample line at `pace`, as its provider's playable file
   * (an MP3, or OpenAI's WAV) and its media type: spoken once, charged
   * to the space that first asked, and kept in the bucket for every space
   * after. Relaxed is the voice's own pace, kept where samples always were. */
  let sampled = async (
    env: E,
    space: Space,
    voice: string,
    pace = 'relaxed',
  ) => {
    let found = voiceOf(voice)
    let { id, provider } = found
    // A voice only a talking model speaks has no speeds, and its sample, said
    // in its language, is kept beside the others when it is added.
    let { speed } = aloud(found) ? paceOf(pace) : { speed: 1 }
    let type = provider.speak?.media?.({ encoding: 'mp3' }) ?? 'audio/mpeg'
    let key = SAMPLES + id + (speed == 1 ? '' : `-${pace}`) +
      (type == 'audio/wav' ? '.wav' : '.mp3')
    let kept = await env.BLOBS.get(key)
    if (kept) return { bytes: new Uint8Array(await kept.arrayBuffer()), type }
    if (!aloud(found)) {
      throw new CallError('arguments', 'This voice has no sample to play yet.')
    }
    let said = await speaking(env, space, SAMPLE, { voice, provider, speed })
    let bytes = new Uint8Array(await new Response(said.body).arrayBuffer())
    await patient(() => env.BLOBS.put(key, bytes))
    return { bytes, type }
  }

  return { appKey, ownKey, speechOn, speaking, hearing, sampled }
}
