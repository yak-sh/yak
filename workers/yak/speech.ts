// Speech: yaks.app's one door for hearing and speaking, onto @yaks/speech's
// providers, each given as data (Deepgram, OpenAI, ElevenLabs, OpenRouter,
// Google). The Operator's calls
// (operator-calls.ts) and every app's ./api/speech/ door hear and speak
// through it, and what each costs is charged to the space that asked, from
// its budget shared with models (meter.ts `models`).
//
// Each provider's key is yaks.app's own, read by the name in SECRETS: a
// connection of the platform's (platform-keys.ts), else a Worker secret of
// that name while it moves over; one with neither is off. Google's is its
// service account, whose short-lived token is the key it is asked with, in
// the account's project (`MINTS`). While speech is a pilot, SPEECH_FLOOR is the credit left on an account
// that says its balance below which every request to it is refused: its
// balance at the start less what the pilot may spend. OpenAI's says none; its
// project holds it to $10 a month instead.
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
import { patient } from '@yaks/blob/object'
import type { Scheme } from '@yaks/hook'
import { ModelError } from '@yaks/model'
import { CallError } from '@yaks/tools/errors'
import {
  balance,
  base64,
  clone,
  DEEPGRAM,
  design,
  ELEVENLABS,
  type Fired,
  type Format,
  GOOGLE,
  hear,
  heard,
  inTheirLanguage,
  keep,
  type Keyed,
  type Open,
  OPENAI,
  openaiLiveBackend,
  OPENROUTER,
  type Provider,
  type Socket,
  speak,
  speakerOf,
  SpeechError,
  speechFrom,
  spoken,
  talkerOf,
  type Voice,
  voices,
} from '@yaks/speech'
import type { Calls, Offer } from '@yaks/speech/ui'
import { BASE } from '@yaks/model/app-models'
import { ADMIN } from '@yaks/platform/routes'
import type { Ctx as Connecting } from '@yaks/connections'
import type { Bundle } from '@yaks/graph'
import type { Answer } from './apps.ts'
import type { Observe } from '@yaks/outside'
import { bound, caught, observed, observer } from '@yaks/workerd/defects'
import type { Space } from '@yaks/platform/directory-types'
import type { Ctx } from './tool.ts'
import type { Namespace } from '@yaks/durable-object/door'
import type { Env } from './env.ts'
import { onHold } from './model-spend.ts'
import { size } from '@yaks/fp'
import { modelAccess } from './models.ts'
import { keyed } from './platform-keys.ts'
import { authorizing } from '@yaks/vertex-ai/auth'

/** The providers yaks.app hears and speaks through, and the name its own
 * key for each is read by (platform-keys.ts). */
export let SECRETS = new Map<Provider, keyof Env>([
  [DEEPGRAM, 'DEEPGRAM_API_KEY'],
  [OPENAI, 'OPENAI_VOICE_KEY'],
  [ELEVENLABS, 'ELEVENLABS_API_KEY'],
  [GOOGLE, 'GOOGLE_VERTEX_SERVICE_ACCOUNT'],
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
export let OWN = new Map<string, Provider>(
  [ELEVENLABS, OPENROUTER].map((p) => [p.name, p]),
)

/** The providers whose own line carries calls sent to them over SIP
 * (operator-carried.ts), the secret their webhook is signed with, how, and
 * the flag that says the line's carriers prove their attestation. Until the
 * flag is on, a call's headers vouch nobody (T-9003). */
export let LINES = new Map<
  Provider,
  { secret: keyof Env; scheme: Scheme; attests: keyof Env }
>([
  [OPENAI, {
    secret: 'OPENAI_CALLS_SECRET',
    scheme: 'standard',
    attests: 'OPENAI_CALLS_ATTESTS',
  }],
])

/** The platform provider for reading text and hearing recordings. */
export let defaultSpeech = (env: Speaking): Provider =>
  isOn(env, ELEVENLABS) ? ELEVENLABS : DEEPGRAM

/** The provider named by a speech API request. */
export let speechProvider = (name: string): Provider | undefined =>
  [...SECRETS.keys()].find((provider) => provider.name == name) ??
    OWN.get(name)

/** A voice an Operator may speak in, with the provider it is one of. */
export type Voiced = Voice & { provider: Provider }

/** Every voice an Operator may speak in, provider by provider. */
export let VOICES: Voiced[] = [...SECRETS.keys()].flatMap((provider) =>
  [
    ...provider.speak?.voices ?? [],
    ...(provider.talk ?? []).flatMap((t) => t.voices),
  ].filter((v, i, all) => all.findIndex((w) => w.id == v.id) == i)
    .map((v) => ({ ...v, provider }))
)

// Whether its provider says `voice` aloud for a model that does not talk:
// a voice only a talking model speaks, as GPT-Live's own, it does not.
let aloud = (voice: Voiced) =>
  !!voice.provider.speak?.voices.some((v) => v.id == voice.id)

/** The voices like a butler's: British, cool and professional. The picker
 * lists them first, and an Operator nobody has picked a voice for speaks in
 * the first when the way it answers is not a talking model, which speaks in
 * its provider's own voice. */
export let BUTLERS = ['aura-2-draco-en', 'aura-2-pandora-en']

/** The models that answer an Operator's calls besides a provider's own
 * talking ones: the Operator's own models, the fastest first, which the
 * platform's speech hears and speaks around. */
export let CALL_MODELS = [
  'claude-haiku-5-5',
  'claude-sonnet-5-6',
  'claude-opus-5-6',
]

/** How a call may be answered: the model, and what choosing it means for
 * speed, quality and cost, as the admin's calls card says it under the id. */
export type Way = { model: string; about: string }

// The ways the admin's calls card offers, the quickest first. A model a
// provider talks with is offered only where that provider is on. The quickest
// on here is what nobody picked (`setupOf`). OpenAI's talking models and
// prices are its docs', 2026-12-04:
// https://developers.openai.com/api/docs/models/all
// https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini
// https://developers.openai.com/api/docs/models/gpt-realtime-2.1
// https://developers.openai.com/api/docs/models/gpt-live-1.2
// https://developers.openai.com/api/docs/models/gpt-live-1.1
// https://developers.openai.com/api/docs/models/gpt-live-1
// gpt-realtime-1.5 is left out: it does not reason, and a realtime session
// here asks for minimal reasoning (@yaks/speech/openai `session`). Gemini 3.8
// Live's price is Vertex AI's list, and what a minute of it cost on a call
// from yaks.app's box, 2026-12-16 (@yaks/speech/google). The Operator's
// models' prices are @yaks/model's list (prices.json).
let WAYS: Way[] = [
  {
    model: 'gpt-realtime-2.1-mini',
    about:
      'Replies almost at once, and is the cheapest that talks: audio $10 in, $20 out per 1M tokens. Hands hard requests to the backend. OpenAI’s voices only.',
  },
  {
    model: 'gpt-realtime-2.1',
    about:
      'The larger realtime model: a little slower than the mini, better with harder requests, letters and numbers, and noise. Audio $32 in, $64 out per 1M tokens. OpenAI’s voices only.',
  },
  {
    model: 'gpt-live-1.2',
    about:
      'Listens while it talks, so you can cut in or stop to think; tells several speakers apart, hears when it is addressed, and can see a shared camera or screen. $0.05 a minute, $0.07 while video is shared, the backend billed apart. OpenAI’s voices only, at its own pace.',
  },
  {
    model: 'gpt-live-1.1',
    about:
      'The GPT-Live before 1.2, priced the same for audio: hears and speaks at once, but sees nothing and tells no speakers apart.',
  },
  {
    model: 'gpt-live-1',
    about:
      'The first GPT-Live, as quick and priced the same as gpt-live-1.1. OpenAI has deprecated it, and it shuts down June 1, 2027.',
  },
  {
    model: 'gemini-3.8-live',
    about:
      'Google’s: listens while it talks, like GPT-Live, its first word as quick. About $0.015 a minute early in a call, more as the call goes on, since each reply hears the call so far again. Google’s voices only, at its own pace.',
  },
  {
    model: CALL_MODELS[0],
    about:
      'The Operator itself, quick: replies after a short pause, in any voice. $0.10 in, $0.50 out per 1M tokens, plus the platform’s hearing and speaking.',
  },
  {
    model: CALL_MODELS[1],
    about:
      'Pauses a few seconds before each reply, and handles harder requests better. Any voice. $2 in, $10 out per 1M tokens, plus hearing and speaking.',
  },
  {
    model: CALL_MODELS[2],
    about:
      'The largest: the longest pause before each reply, and the best at hard requests. Any voice. $4 in, $20 out per 1M tokens, plus hearing and speaking.',
  },
]

// The models that say the Operator's answers aloud, where its voice's
// provider has several, the quickest that keeps a person's pace first, which
// is what nobody picked. ElevenLabs' are its docs' and its price list's,
// 2026-12-04, and the first sound's wait as yaks.app's box heard it then:
// https://elevenlabs.io/docs/overview/models
// https://elevenlabs.io/pricing/api
let SPEAKERS: Way[] = [
  {
    model: 'eleven_flash_v2_5',
    about:
      'The quickest: its first sound about 0.2 s after a sentence is ready, at the pace each Operator picks. $0.04 per 1K characters. 32 languages.',
  },
  {
    model: 'eleven_v4_turbo',
    about:
      'As quick as Flash, more natural and expressive, in 90+ languages, but at its own pace: it ignores each Operator’s speed. $0.04 per 1K characters.',
  },
  {
    model: 'eleven_v3_conversational',
    about:
      'Made for conversation, expressive, a little slower to start than Flash. $0.04 per 1K characters.',
  },
  {
    model: 'eleven_multilingual_v2',
    about:
      'Steady and lifelike, about twice as slow to start as Flash: 0.4 s. $0.08 per 1K characters.',
  },
  {
    model: 'eleven_v4',
    about:
      'The most emotive, and the slowest to start: 0.5 s. $0.08 per 1K characters. What apps speak with.',
  },
  {
    model: 'gemini-3.8-flash-lite-tts',
    about:
      'Google’s quickest: its first sound about 0.36 s after a sentence is ready, at its own pace. About $0.016 per 1K characters.',
  },
  {
    model: 'gemini-3.8-flash-tts',
    about:
      'Google’s fuller voice, a little slower to start: 0.6 s. At its own pace. About $0.024 per 1K characters.',
  },
]

/** Who a talking model hands a hard request to on a call, as the admin's
 * calls card says it under the id: the Operator itself, through `ask`, or a
 * larger model run on the voice's own provider's side, offered the
 * Operator's tools (operator-calls.ts). The Operator is what nobody picked. */
export type Backend = { id: string; about: string }

export let BACKENDS: Backend[] = [
  {
    id: 'operator',
    about:
      'The Operator, with everything it knows of the space and every tool it has. The slowest to answer; costs its own model’s turn.',
  },
  {
    id: 'gpt-6-luna',
    about:
      'Answers on OpenAI’s side with the Operator’s tools, and hands bigger work to the Operator. Quick; $0.10 in, $0.50 out per 1M tokens.',
  },
  {
    id: 'gpt-6.2-sol',
    about:
      'Like gpt-6-luna, a little slower, and better at harder requests. $2 in, $10 out per 1M tokens.',
  },
]

/** The backend named `id`, refused when there is none by that id. */
export let backendOf = (id: string) => {
  let backend = BACKENDS.find((b) => b.id == openaiLiveBackend(id))
  if (!backend) {
    throw new CallError('arguments', 'Pick one of the ways listed.')
  }
  return backend
}

/** How fast an Operator speaks on a call, in the settings page's words: a
 * multiple of each provider's own pace, which each holds within the speeds
 * it has (@yaks/speech `paced`). Normal is what nobody picked. */
export type Pace = { id: string; name: string; about: string; speed: number }

export let PACES: Pace[] = [
  {
    id: 'relaxed',
    name: 'Relaxed',
    about: 'Unhurried, at the voice’s own pace.',
    speed: 1,
  },
  { id: 'normal', name: 'Normal', about: 'A little quicker.', speed: 1.15 },
  {
    id: 'brisk',
    name: 'Brisk',
    about: 'Quick and to the point, like an assistant on the move.',
    speed: 1.3,
  },
]

/** The pace named `id`, refused when there is none by that id. */
export let paceOf = (id: string) => {
  let pace = PACES.find((p) => p.id == id)
  if (!pace) throw new CallError('arguments', 'Pick one of the speeds listed.')
  return pace
}

// The voices the settings page offers, the butler-like ones first:
// Deepgram's, every one of OpenAI's, Google's, and ElevenLabs' George,
// Daniel, Alice and Jon.
let OFFERED = [
  ...BUTLERS,
  ...VOICES.filter((v) => v.provider == OPENAI).map((v) => v.id),
  'Charon',
  'Kore',
  'JBFqnCBsd6RMkjVDRZzb',
  'onwK4e9ZLuTAKqWW03F9',
  'Xb7hH8MSUJpSbSDYk0k2',
  'sd63ZkbzEI8aQTTWX7VK',
]

/** Whether `model` can speak in the voice `id`: the Operator's own models
 * every voice but those only a talking model speaks, a talking model only
 * its provider's own. */
export let speaks = (model: string, id: string) =>
  CALL_MODELS.includes(model)
    ? !VOICES.some((v) => v.id == id && !aloud(v))
    : VOICES.some((v) =>
      v.id == id &&
      !!talkerOf(v.provider, model)?.voices.some((t) => t.id == id)
    )

/** What the settings page offers for `space`'s calls on the providers on
 * here (@yaks/speech's `VoiceCard`): a few voices, only those the platform's
 * way of answering speaks in where it picked one (`calls`), with the one it
 * speaks in now even where it is not among them, so a save never changes it
 * unasked, and the paces. The page puts those in the person's language
 * first (@yaks/speech `byLanguage`). */
export let offered = (
  env: Speaking,
  space: Pick<Space, 'voice' | 'voice_model' | 'voice_speed' | 'voice_backend'>,
): Offer & { setup: ReturnType<typeof setupOf> } => {
  let setup = setupOf(env, space)
  let voices = VOICES.filter((v) =>
    v.id == setup.voice ||
    isOn(env, v.provider) && OFFERED.includes(v.id) &&
      (!space.voice_model || speaks(space.voice_model, v.id))
  ).toSorted((a, b) =>
    (OFFERED.indexOf(a.id) + 1 || 99) - (OFFERED.indexOf(b.id) + 1 || 99)
  ).map((v) => ({
    ...v,
    ...BUTLERS.includes(v.id) ? { like: 'a butler' } : {},
  }))
  return { setup, voices, paces: PACES }
}

/** What the admin's calls card offers for every Operator's calls on the
 * providers on here (@yaks/speech's `CallsCard`), given the platform's
 * choice (`speech{model, backend, speaker}` on the base persona): the ways
 * to answer, who takes a hard request, and the models that say answers in a
 * voice of a provider with several, each with the one picked now even where
 * it is not among them. */
export let calls = (
  env: Speaking,
  platform: Pick<Space, 'voice_model' | 'voice_backend' | 'voice_speaker'>,
): Calls => {
  let { model, backend } = setupOf(env, {
    ...platform,
    voice: null,
    voice_speed: null,
  })
  let ways = WAYS.filter((w) => answers(env, w.model))
  if (!ways.some((w) => w.model == model)) {
    ways.push({
      model,
      about: 'Not offered here now. Kept until you pick one of the others.',
    })
  }
  // A larger model on OpenAI's side only where OpenAI is on.
  let backends = BACKENDS.filter((b) => b.id == 'operator' || isOn(env, OPENAI))
  let speakers = SPEAKERS.filter((s) =>
    [...SECRETS.keys()].some((p) =>
      isOn(env, p) && !!p.speak?.models.some((m) => m.model == s.model)
    )
  )
  let speaker = platform.voice_speaker ?? speakers[0]?.model ?? ''
  if (speaker && !speakers.some((s) => s.model == speaker)) {
    speakers.push({
      model: speaker,
      about: 'Not offered here now. Kept until you pick one of the others.',
    })
  }
  return { setup: { model, backend, speaker }, ways, backends, speakers }
}

/** How every Operator's calls are answered now: the base persona's
 * `speech{model, backend}` in the directory (@yaks/operator/operator-persona), none
 * being the quickest on here and the Operator itself. */
export let platformCalls = async (
  env: Pick<Env, 'STORE' | 'META' | 'CLOCK'>,
): Promise<Pick<Space, 'voice_model' | 'voice_backend' | 'voice_speaker'>> => {
  let [{ bases }, { meta }] = await Promise.all([
    import('@yaks/operator/operator-persona'),
    import('./speaks.ts'),
  ])
  let said = speechFrom((await bases(meta(env)).get([BASE]))[0])
  return {
    voice_model: said.model ?? null,
    voice_backend: said.backend ?? null,
    voice_speaker: said.speaker ?? null,
  }
}

/** `GET /api/operator-calls` reads how every Operator's calls are answered,
 * and `POST` (`voice_model`, `voice_backend`, `voice_speaker`) sets it on the
 * base persona,
 * as `by` the admin who posted: gated as the fee is, to an owner of the
 * platform (sell.ts `platformOwner`). The admin desk's Calls page
 * (admin.ts) posts here, and is sent back there. */
export let callsDoor = async (req: Request, env: Env): Promise<Response> => {
  let { platformOwner } = await import('./sell.ts')
  let at = await platformOwner(req, env, 'calls are set')
  if (at instanceof Response) return at
  let now = await platformCalls(env)
  let refused = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
  if (req.method == 'POST') {
    let body = await req.formData()
    let { setup, ways, backends, speakers } = calls(await keyed(env), now)
    let model = String(body.get('voice_model') ?? setup.model)
    let backend = String(body.get('voice_backend') ?? setup.backend)
    let speaker = String(body.get('voice_speaker') ?? setup.speaker) || null
    if (!ways.some((w) => w.model == model)) {
      return refused(400, 'voice_model', `${model} is not a way listed here`)
    }
    if (!backends.some((b) => b.id == backend)) {
      return refused(400, 'voice_backend', `${backend} is not one listed here`)
    }
    if (speaker && !speakers.some((s) => s.model == speaker)) {
      return refused(400, 'voice_speaker', `${speaker} is not one listed here`)
    }
    let { stamp } = await import('./directory.ts')
    await stamp(env, {
      entities: [{
        entity: { eid: BASE },
        speech: { model, backend, speaker },
      }],
    }, { actor: { by: at.who.actor ?? at.who.person!, via: at.who.via } })
    if (req.headers.get('accept')?.includes('text/html')) {
      return new Response(null, {
        status: 303,
        headers: { location: `${ADMIN}/calls` },
      })
    }
    now = { voice_model: model, voice_backend: backend, voice_speaker: speaker }
  } else if (req.method != 'GET') {
    return refused(405, 'method_not_allowed', 'get the calls, or post them')
  }
  return Response.json(now)
}

/** What an Operator may set its call settings to, one line a property of
 * its persona's `speech{}` (@yaks/speech), in the ids it holds: the choices
 * its settings page offers. */
export let choices = (
  env: Speaking,
  space: Pick<Space, 'voice' | 'voice_model' | 'voice_speed' | 'voice_backend'>,
) => {
  let { voices, paces } = offered(env, space)
  let list = (xs: { id: string; name: string }[]) =>
    xs.map((x) => `${x.id} (${x.name})`).join(', ')
  return [`voice: ${list(voices)}`, `pace: ${list(paces)}`].join('\n')
}

/** The voice named `id`, refused when no provider has one by that id. */
export let voiceOf = (id: string) => {
  let voice = VOICES.find((v) => v.id == id)
  if (!voice) throw new CallError('arguments', 'Pick one of the voices listed.')
  return voice
}

/** Whether `model` answers calls on here: the Operator's own always, a
 * talking model where its provider is on. */
let answers = (env: Speaking, model: string) =>
  CALL_MODELS.includes(model) ||
  VOICES.some((v) => isOn(env, v.provider) && talks(v.provider, model))

/** Whether `model` is one `provider` hears and speaks with itself. */
export let talks = (provider: Provider, model: string) =>
  !!talkerOf(provider, model)

/** The model named `id` for a call in `voice`, refused when it neither
 * answers calls here nor talks in that voice: a provider may speak voices
 * its talking model does not. */
export let modelOf = (id: string, voice: string) => {
  voiceOf(voice)
  if (speaks(id, voice)) return id
  throw new CallError(
    'arguments',
    VOICES.some((v) => talks(v.provider, id))
      ? 'That way of answering can’t speak in this voice: pick another voice, or another way.'
      : 'Pick one of the ways listed.',
  )
}

/** How `space`'s Operator is on a call on here: the provider it speaks
 * through, its voice, how fast it speaks, and the model that answers, which
 * hears and speaks itself when it is one of the provider's own (`talks`).
 * Where it does not, the call is heard by a provider that hears a stream
 * (`hears`: its voice's, else the first on here that does), and its answers
 * are said by the voice's provider's model the platform picked (`speaker`),
 * else the quickest of them listed. Nothing picked is Normal, answered the
 * quickest way on here that speaks the voice picked, in its own voice when
 * none was, or in one of the first of the person's `languages` that speaks
 * it. */
export let setupOf = (
  env: Speaking,
  space:
    & Pick<Space, 'voice' | 'voice_model' | 'voice_speed' | 'voice_backend'>
    & Partial<Pick<Space, 'voice_speaker'>>,
  languages: readonly string[] = [],
) => {
  let pace = PACES.find((p) => p.id == space.voice_speed) ?? paceOf('normal')
  let model = space.voice_model ??
    (WAYS.find((w) =>
      answers(env, w.model) && (!space.voice || speaks(w.model, space.voice))
    ) ?? WAYS.find((w) => answers(env, w.model)))!.model
  // A talking model speaks only in its own provider's voices: one of another
  // provider's gives way to its own, as the model is the platform's choice.
  let talker = VOICES.find((v) => talkerOf(v.provider, model))?.provider
  let own = talker && talkerOf(talker, model)!.voice
  let picked = VOICES.find((v) => v.id == space.voice)
  let voice = (!talker || picked?.provider == talker ? picked : undefined) ??
    VOICES.find((v) => v.id == (own ?? BUTLERS[0])) ?? voiceOf(BUTLERS[0])
  // Nobody picked one: a voice in the person's language, where the model
  // speaks one.
  if (!space.voice) {
    voice = inTheirLanguage(
      VOICES.filter((v) => isOn(env, v.provider) && speaks(model, v.id)),
      voice,
      languages,
    )
  }
  let talk = talkerOf(voice.provider, model)
  let { provider } = voice
  let models = (provider.speak?.models ?? []).map((m) => m.model)
  return {
    provider,
    // A voice its talking model does not speak in gives way to its own.
    voice: !talk || talk.voices.some((v) => v.id == voice.id)
      ? voice.id
      : talk.voice,
    hears: provider.turns.length
      ? provider
      : [...SECRETS.keys()].find((p) => p.turns.length && isOn(env, p)) ??
        provider,
    speaker: speakerOf(
      provider,
      [space.voice_speaker, ...SPEAKERS.map((s) => s.model)].find((m) =>
        !!m && models.includes(m)
      ),
    ).model,
    pace: pace.id,
    speed: pace.speed,
    model,
    talks: !!talk,
    /** it hears and speaks at once, taking its own turns */
    duplex: !!talk?.duplex,
    // Who its talking model hands a hard request to, where it can hand one
    // to a larger model on its provider's side (operator-calls.ts).
    backend:
      BACKENDS.find((b) => b.id == openaiLiveBackend(space.voice_backend ?? ''))
        ?.id ??
        'operator',
  }
}

/** The Operator's configured realtime voice, or the platform's quickest
 * available realtime voice when the phone answering mode uses separate speech. */
export let realtimeSetup = (
  env: Speaking,
  space: Parameters<typeof setupOf>[1],
  languages: readonly string[] = [],
): ReturnType<typeof setupOf> | undefined => {
  let picked = setupOf(env, space, languages)
  if (picked.talks && isOn(env, picked.provider)) return picked
  let model = WAYS.find((w) =>
    !CALL_MODELS.includes(w.model) && answers(env, w.model)
  )?.model
  if (!model) return
  return setupOf(env, {
    ...space,
    voice_model: model,
    voice: space.voice && speaks(model, space.voice) ? space.voice : null,
  }, languages)
}

// What every voice's sample says, kept by voice and pace. A new line needs a
// new SAMPLES prefix, so no voice keeps playing the old one.
let SAMPLE =
  'Hello, I’m your Operator. Tell me what you’d like changed, and I’ll get it done.'
let SAMPLES = 'speech/samples/1/'

/** `voice` saying the sample line at `pace`, as its provider's playable file
 * (an MP3, or OpenAI's WAV) and its media type: spoken once, charged
 * to the space that first asked, and kept in the bucket for every space
 * after. Relaxed is the voice's own pace, kept where samples always were. */
export let sampled = async (
  env: Env,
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

export type Speaking =
  & Pick<Env, 'SPEECH_FLOOR' | 'SPEECH_API'>
  & Partial<Record<keyof Env, unknown>>

/** What speech is charged from: its keys, and the directory that holds the
 * space's budget. */
export type Charging = Speaking & { STORE: Namespace }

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
  env: Speaking,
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

/** The credential `app` speaks through `provider` with: the key of the
 * connection through it that the app uses (@yaks/connections `used`), else
 * the sign-in of the service's MCP server that `person` granted the app,
 * else that of one connected in the app's `space` for everyone there by
 * someone who owns it, as the space's Operator uses one; undefined where it
 * has none. */
export let appKey = async (
  env: Partial<Env> & Pick<Env, 'STORE'>,
  app: { eid: string },
  provider: Provider,
  person?: string | null,
  space?: string,
): Promise<Own | undefined> => {
  let { vaulted } = await import('@yaks/connections/vault')
  if (!vaulted(env)) return undefined
  let { CONNECTION, credential, grantedTo, used } = await import(
    '@yaks/connections'
  )
  let { ctxOf } = await import('./connections.ts')
  let { comp } = await import('@yaks/connections/connection-reads')
  let c = ctxOf(env)
  let r = (await used(c, app.eid)).find((r) =>
    comp(r.connection, CONNECTION).integration == provider.name
  )
  let key = r && await credential(c, r.connection.entity.eid)
  if (key) return { key }
  let { hostKey } = await import('@yaks/connections/mcp')
  let granted = person
    ? await grantedTo(c.graph.read, { app: app.eid, person })
    : []
  return await hostKey(c, granted, hostOf(provider)) ??
    (space
      ? await hostKey(c, await everyones(c, space), hostOf(provider))
      : undefined)
}

// The MCP servers connected in `space` for everyone there by someone who
// owns it (@yaks/connections/mcp `sharing`).
let everyones = async (c: Pick<Connecting, 'graph'>, space: string) => {
  let { line } = await import('@yaks/query')
  let { comp } = await import('@yaks/connections/connection-reads')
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

/** The credential the Operator speaks through `provider` with for `person`:
 * the key of the connection through it they hold, or their space's when
 * they own it (connections.ts `ownConnection`), else the sign-in of the
 * service's MCP server they connected in that space. */
export let ownKey = async (
  env: Env,
  ctx: Pick<Ctx, 'person' | 'dir'>,
  space: Pick<Space, 'eid'>,
  provider: Provider,
): Promise<Own | undefined> => {
  let { vaulted } = await import('@yaks/connections/vault')
  if (!vaulted(env) || !ctx.person) return undefined
  let { credential } = await import('@yaks/connections')
  let { hostKey, reachedIn } = await import('@yaks/connections/mcp')
  let { ctxOf, ownConnection } = await import('./connections.ts')
  let c = ctxOf(env)
  let b = await ownConnection(env, ctx, space, provider.name)
  let key = b && await credential(c, b.entity.eid)
  if (key) return { key }
  let { line } = await import('@yaks/query')
  let servers = await c.graph.read(
    line`.mcp_server.owner=${ctx.person}&*`,
  )
  return await hostKey(
    c,
    servers.filter((r) => reachedIn(r, space.eid)),
    hostOf(provider),
  )
}

let OWN_ONLY =
  'Designing, keeping and cloning voices needs your own ElevenLabs account: sign in to it, or paste its key, at your space’s connections, and the voices are kept there.'

/** `on`, where it is a space's own key: refused otherwise, since making a
 * voice is priced by nobody before it is made, and kept on the account. */
export let making = (on: Voicing | null): Voicing => {
  if (!on?.own) throw new ModelError('speech_own', OWN_ONLY)
  return on
}

// The secret yaks.app holds for `provider`, if any.
let secretOf = (env: Speaking, provider: Provider) => {
  // By name: a copy of a provider aimed elsewhere (SPEECH_API) is the same.
  let name = [...SECRETS].find(([p]) => p.name == provider.name)?.[1]
  let secret = name && env[name]
  return typeof secret == 'string' && secret ? secret : undefined
}

/** Whether speech through `provider` is on here: yaks.app holds its key. */
export let isOn = (
  env: Speaking,
  provider: Provider = defaultSpeech(env),
): boolean => !!secretOf(env, provider)

/** `provider` as it is asked here and the key it is asked with, or null
 * where it is off: one asked in its account's place has a key made from
 * the account's credential (`MINTS`), and is placed there. */
export let speechOf = async (
  env: Speaking,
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

/** A provider by its name, placed and keyed as yaks.app's calls ask it. */
export let speechOn = (env: Env) => async (name: string) => {
  let provider = speechProvider(name)
  return provider ? speechOf(await keyed(env), provider) : null
}

// Each provider's balance, read at most once a minute per isolate, and what
// the newest reading that came back said: whether speech through it was under
// the floor. A reading older than a minute answers at once while the next is
// read, so only an isolate's first ask of a provider waits on it. A reading
// that failed is null, and one the provider gives none for undefined: both
// let speech go ahead.
let read = new Map<
  string,
  { at: number; dollars: Promise<number | null | undefined> }
>()
let last = new Map<string, { at: number; under: boolean }>()
let PAUSED = 'Speech has spent what its pilot may, so it is paused for now.'
let MINUTE = 60_000

let reading = (env: Speaking, provider: Provider, now: number) => {
  let r: { at: number; dollars: Promise<number | null | undefined> } = {
    at: now,
    dollars: speechOf(env, provider).then((on) => balance(on!)).catch(
      (error) => {
        if (read.get(provider.name) == r) read.delete(provider.name)
        caught(error, { request: 'speech balance', provider: provider.name })
        return null
      },
    ),
  }
  read.set(provider.name, r)
  return r.dollars
}

/** Why speech through `provider` is refused here, or null to go ahead:
 * switched off, or the pilot's spending reached (`SPEECH_FLOOR`). A balance
 * that can't be read is reported and lets speech go ahead. */
export let paused = async (
  env: Speaking,
  provider: Provider | undefined = undefined,
  now = Date.now(),
): Promise<string | null> => {
  env = await keyed(env)
  provider ??= defaultSpeech(env)
  if (!isOn(env, provider)) return 'Speech is unavailable on yaks.app.'
  let floor = Number(env.SPEECH_FLOOR)
  if (!provider.balance || !env.SPEECH_FLOOR || !Number.isFinite(floor)) {
    return null
  }
  let under = (dollars: number | null | undefined) =>
    (dollars ?? Infinity) < floor
  let had = read.get(provider.name)
  if (had && now - had.at <= MINUTE) {
    return under(await had.dollars) ? PAUSED : null
  }
  let held = last.get(provider.name)
  let asked = reading(env, provider, now)
  asked.then((dollars) => {
    let newest = last.get(provider.name)
    if (dollars !== null && (!newest || newest.at <= now)) {
      last.set(provider.name, { at: now, under: under(dollars) })
    }
  })
  if (held) return held.under ? PAUSED : null
  return under(await asked) ? PAUSED : null
}

/** That speech through `provider` went ahead at `at` elsewhere (a call the
 * Worker let ring through, operator-calls.ts `reached`): what this isolate
 * says until its own reading of the balance comes back. */
export let passed = (at: number, provider: Provider) => {
  let newest = last.get(provider.name)
  if (!newest || newest.at < at) last.set(provider.name, { at, under: false })
}

/** Forget the balances read, for a test. */
export let unread = () => {
  read.clear()
  last.clear()
}

// Speech for `space` while the pilot lets it, on a hold of the most it can
// cost: the space's budget refuses it in the directory's own transaction
// (model-spend.ts `onHold`), and it is charged what it cost, kept under
// `person`, whose work it is, if anybody's.
let charged = async <T extends { dollars: number }>(
  env: Charging,
  space: Space,
  most: number,
  provider: Provider | undefined,
  work: () => Promise<T>,
  person?: string,
) => {
  let why = await paused(env, provider)
  if (why) throw new ModelError('speech_off', why)
  return await onHold(env, space, most, 'models', async (spent) => {
    let done = await work()
    spent(done.dollars)
    return done
  }, { source: 'voice', person })
}

/** `text` spoken for `space` through `provider` (the platform's by
 * default): the audio as it streams, charged to the space before it is asked
 * for, the work of `person`, if anybody's. */
export let speaking = async (
  env: Env,
  space: Space,
  text: string,
  { provider, key, person, ...o }: {
    provider?: Provider
    /** a space's own key for `provider`, whose account pays, sent as
     * `provider` sends it (a `Voicing`'s) */
    key?: string
    /** the person whose work it is (model-spend.ts `Paying`) */
    person?: string
    voice?: string
    format?: Format
    speed?: number
    /** one of `provider`'s `speak.models`, its first by default */
    model?: string
    signal?: AbortSignal
    /** what opens a provider's stream, where it speaks over one */
    open?: Open
  } = {},
) => {
  env = await keyed(env)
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
export let hearing = async (
  env: Charging,
  space: Space,
  audio: BodyInit,
  type: string,
  seconds = 10,
  person?: string,
  selected?: Voicing,
) => {
  env = await keyed(env)
  let on = selected ?? await voicing(env)
  if (!on) {
    throw new ModelError('speech_off', 'Speech is unavailable on yaks.app.')
  }
  let work = () => hear({ ...on, audio, type, seconds })
  if (on.own) return await work()
  return await charged(
    env,
    space,
    heard(on.provider.hear, seconds),
    on.provider,
    work,
    person,
  )
}

// A provider aimed at `api` (SPEECH_API), its streams with it.
let aimed = (provider: Provider, api: string): Provider => ({
  ...provider,
  api,
  live: api.replace(/^http/, 'ws'),
})

// What a failure in a socket's listener is reported with.
let SPEAK = { request: 'speech speak' }

type Tags = Record<string, string>

/** A socket the runtime hands a Worker, which carries frames once accepted. */
export type Upgraded = Socket & { accept: () => void }

/** `socket`, each of its listeners run, and reporting with `tags`, in the
 * invocation that opened it: its events come from the runtime after the
 * request was answered. */
export let tied = (socket: Socket, tags: Tags): Socket => ({
  send: (data) => socket.send(data),
  close: (code, reason) => socket.close(code, reason),
  addEventListener: (type, f) => socket.addEventListener(type, bound(f, tags)),
})

/**
 * A provider's stream as Workers open one: a fetch with `Upgrade`, which also
 * carries the key as the request's Authorization rather than subprotocols,
 * its events tied to the invocation with `tags`. What is sent before it opens
 * waits in @yaks/speech's stream.
 */
export let upgrading =
  (tags: Tags): Open => (url: string, { authorization }: Keyed) => {
    let on: Record<string, ((event: Fired) => void)[]> = {}
    let fire = (type: string, event: Fired = {}) =>
      on[type]?.forEach((f) => f(event))
    let ws: Upgraded | undefined
    // Closed before it opened: closed as it opens.
    let closed: [number?, string?] | undefined
    fetch(url.replace(/^wss:/, 'https:'), {
      headers: { upgrade: 'websocket', authorization },
    }).then(async (res) => {
      let socket = (res as Response & { webSocket?: Upgraded }).webSocket
      if (!socket) {
        let said = await res.text().catch(() => '')
        return fire('error', {
          status: res.status,
          reason: `it answered ${res.status} ${said.slice(0, 300)}`.trim(),
        })
      }
      socket.accept()
      if (closed) return socket.close(...closed)
      ws = socket
      for (let type of ['message', 'close', 'error'] as const) {
        socket.addEventListener(
          type,
          (event) => fire(type, event as Fired),
        )
      }
      fire('open')
    }).catch(() => fire('error'))
    return tied({
      send: (data) => ws?.send(data),
      close: (code, reason) =>
        ws ? ws.close(code, reason) : void (closed = [code, reason]),
      addEventListener: (type, f) => void (on[type] ??= []).push(f),
    }, tags)
  }

// What a recording posted past `most` bytes is told.
let posted = (most: number) =>
  `post a recording of up to ${size(most)}, or keep a longer one at ` +
  './api/blob and post {"blob": "<its url>"}'

let MAX_TEXT = 2000

// Each door under ./api/speech/: its method, and the provider it asks unless
// another is named (none: the platform's).
let DOORS = new Map<string, { method: string; provider?: string }>([
  ['/speech/speak', { method: 'POST' }],
  ['/speech/hear', { method: 'POST' }],
  ['/speech/voices', { method: 'GET' }],
  ['/speech/design', { method: 'POST', provider: ELEVENLABS.name }],
  ['/speech/voice', { method: 'POST', provider: ELEVENLABS.name }],
])

let OFF = 'speech is not switched on here'

// Why an app's ask has no provider, answered.
let refused = (json: Parameters<Answer>[0]['json'], why: string) =>
  why == OFF ? json(503, 'speech_off', why) : json(400, 'bad_request', why)

/** The provider an app asks, named or else the one `voice` is of, else the
 * platform's, with the key it asks it with: the app's own credential for it
 * (`appKey`, for `person` asking), else the platform's; or why there is
 * none. */
export let appVoicing = async (
  env: Env,
  app: { eid: string },
  space: string,
  person: string | null,
  name?: string,
  voice?: string,
): Promise<Voicing | string> => {
  let named = name ?? VOICES.find((v) => v.id == voice)?.provider.name ??
    (voice?.startsWith('aura-') ? DEEPGRAM.name : undefined)
  let provider = named == undefined ? defaultSpeech(env) : speechProvider(named)
  if (!provider) {
    return `no provider is called ${name}: name one of ${
      [...new Set([...SECRETS.keys(), ...OWN.values()].map((p) => p.name))]
        .join(', ')
    }`
  }
  let own =
    (named != undefined || !isOn(env, provider)) && OWN.has(provider.name)
      ? await appKey(env, app, provider, person, space)
      : undefined
  let on = await voicing(env, provider, own)
  if (on) return on
  return OWN.has(provider.name)
    ? `connect ${provider.title} at the space's connections and have this app use it, or sign in with your ${provider.title} account there for everyone in the space`
    : OFF
}
// The most of a recording posted to the door it reads whole, which a
// recording kept at ./api/blob is not (hearings.ts).
let MAX_AUDIO = 25 * 1024 * 1024

/**
 * `./api/speech/*` (and `./api/speech/listen`, listen.ts, beside it): an
 * app's page or worker speaks, hears and finds voices, asked by whoever may
 * ask the app's models.
 *
 * - `POST speak` turns `{"text", "voice"?, "provider"?}` into the audio,
 *   answered `audio/mpeg` (OpenAI's as `audio/wav`); posting that to
 *   ./api/blob keeps it.
 * - `POST hear` turns a recording into words: the audio posted as it is,
 *   answered `{"text", "turns", "seconds"}`, or `{"blob"}` the address of
 *   one the app keeps, heard in its store (hearings.ts `asking`).
 * - `GET voices?provider=` lists the voices it may speak in.
 * - `POST design` with `{"description", "text"?}` answers
 *   `{"designs": [{id, audio, type, seconds}]}`, each sample's audio base64.
 * - `POST voice` keeps a design, `{"design", "name", "description"}`, or
 *   clones one from recordings posted as a form (`name`, `description`?,
 *   `files`), answering `{"voice"}`, its id.
 *
 * A provider is the platform's (ElevenLabs) unless `provider` names another;
 * design and voice are ElevenLabs'. A provider in OWN is asked with the key
 * of the connection through it that the app uses, charged to that account,
 * else with the platform's, charged to the space; design and voice take the
 * app's own key only.
 */
export let speechDoor: Answer = async (asked) => {
  let { req, path, space, app, json } = asked
  let route = DOORS.get(path)
  if (!route) return null
  if (req.method != route.method) return json(405, 'method_not_allowed')
  let denied = await modelAccess(asked)
  if (denied) return denied
  let env = await keyed(asked.env)
  // Asked with a space's own key: what its provider refuses is its account's
  // to answer, said back rather than reported here.
  let own = false
  let named = path == '/speech/speak'
    ? undefined
    : new URL(req.url).searchParams.get('provider') ?? route.provider
  try {
    if (path == '/speech/speak') {
      let body = await req.json().catch(() => null) as
        | { text?: unknown; voice?: unknown; provider?: unknown }
        | null
      let text = typeof body?.text == 'string' ? body.text.trim() : ''
      if (!text || text.length > MAX_TEXT) {
        return json(
          400,
          'bad_request',
          `post {"text": "<up to ${MAX_TEXT} characters>"}, and a "voice" ` +
            'and "provider" if not the default',
        )
      }
      let voice = typeof body?.voice == 'string' ? body.voice : undefined
      let on = await appVoicing(
        env,
        app,
        space.eid,
        asked.who.person ?? null,
        typeof body?.provider == 'string' ? body.provider : undefined,
        voice,
      )
      if (typeof on == 'string') return refused(json, on)
      own = on.own
      let spoke = await speaking(env, space, text, {
        voice,
        provider: on.provider,
        ...on.own ? { key: on.key } : {},
        person: asked.who.person ?? undefined,
      })
      return new Response(spoke.body, {
        headers: { 'content-type': spoke.type },
      })
    }
    let on = await appVoicing(
      env,
      app,
      space.eid,
      asked.who.person ?? null,
      named,
    )
    if (typeof on == 'string') return refused(json, on)
    own = on.own
    if (path == '/speech/voices') {
      return Response.json({
        provider: on.provider.name,
        voices: (await voices(on)).filter((v) => on.own || !v.custom),
      })
    }
    if (path == '/speech/design') {
      let body = await req.json().catch(() => null) as
        | { description?: unknown; text?: unknown }
        | null
      let description = typeof body?.description == 'string'
        ? body.description.trim()
        : ''
      if (!description) {
        return json(
          400,
          'bad_request',
          'post {"description": "<how the voice sounds>"}, and the "text" ' +
            'its samples say (100 to 1000 characters) if not words it picks',
        )
      }
      let designs = await design({
        ...making(on),
        description,
        ...typeof body?.text == 'string' ? { text: body.text } : {},
      })
      return Response.json({
        designs: designs.map((d) => ({ ...d, audio: base64(d.audio) })),
      })
    }
    if (path == '/speech/voice') {
      let mine = making(on)
      let type = req.headers.get('content-type') ?? ''
      if (type.startsWith('multipart/form-data')) {
        let form = await req.formData()
        let name = String(form.get('name') ?? '').trim()
        let samples = form.getAll('files').filter((f) => f instanceof Blob)
        if (!name || !samples.length) {
          return json(
            400,
            'bad_request',
            'post a form with the voice\'s "name" and its recordings as "files"',
          )
        }
        let description = String(form.get('description') ?? '') || undefined
        return Response.json({
          voice: await clone({ ...mine, name, samples, description }),
        })
      }
      let body = await req.json().catch(() => null) as
        | { design?: unknown; name?: unknown; description?: unknown }
        | null
      let [d, name, description] = [body?.design, body?.name, body?.description]
      if (
        typeof d != 'string' || typeof name != 'string' ||
        typeof description != 'string' || !d || !name.trim()
      ) {
        return json(
          400,
          'bad_request',
          'post {"design", "name", "description"} to keep a design, or a ' +
            'form with "name" and "files" to clone a voice',
        )
      }
      return Response.json({
        voice: await keep({
          ...mine,
          design: d,
          name: name.trim(),
          description,
        }),
      })
    }
    let type = req.headers.get('content-type') ?? ''
    if (type.startsWith('application/json')) {
      let { asking } = await import('./hearings.ts')
      let body = await req.json().catch(() => null) as { blob?: unknown }
      return await asking(asked, body?.blob, on)
    }
    if (!type.startsWith('audio/') && !type.startsWith('video/')) {
      return json(400, 'bad_request', 'post the recording with its audio type')
    }
    let most = Math.min(MAX_AUDIO, on.provider.hear.bytes)
    if (Number(req.headers.get('content-length') ?? 0) > most) {
      return json(413, 'too_large', posted(most))
    }
    let audio = new Uint8Array(await req.arrayBuffer())
    if (audio.length > most) return json(413, 'too_large', posted(most))
    if (!audio.length) return json(400, 'bad_request', 'post a recording')
    let got = await hearing(
      env,
      space,
      audio,
      type,
      undefined,
      asked.who.person ?? undefined,
      on,
    )
    return Response.json({
      text: got.text,
      turns: got.turns,
      seconds: got.seconds,
    })
  } catch (error) {
    if (error instanceof ModelError) {
      return json(
        error.code == 'limit' ? 402 : error.code == 'speech_own' ? 403 : 503,
        error.code,
        error.message,
      )
    }
    // The provider refusing what was asked of it: its reason, said back.
    if (own && error instanceof SpeechError && !error.retry) {
      return json(
        error.status == 401 ? 403 : 400,
        'speech_refused',
        error.message,
      )
    }
    caught(error, {
      request: 'POST /api' + path,
      space: space.slug,
      app: app.slug,
    })
    return json(502, 'speech_failed', 'speech did not answer; try again')
  }
}
