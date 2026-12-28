// What a host offers for its calls, as data and pure functions told which
// providers are on: the voices, how fast they speak, the models that answer
// and that say the answers, who takes a hard request, and the setup a call
// has once some of them are picked. Whose keys and money are behind a
// provider is the host's.
import { CallError } from '@yaks/tools/errors'
import {
  DEEPGRAM,
  ELEVENLABS,
  GEMINI,
  GOOGLE,
  inTheirLanguage,
  OPENAI,
  openaiLiveBackend,
  type Provider,
  speakerOf,
  talkerOf,
  type Voice,
} from './mod.ts'
import type { Calls, Offer } from './ui.ts'

// Whether a provider hears a call's turns. A stream that tells speakers apart
// is a meeting's, and is too slow to end a turn for a call.
let callsOn = (p: Provider) => p.turns.some((t) => !t.speakers)

/** The providers a host may keep a key of its own for, in the order their
 * voices are listed. */
export let PROVIDERS: Provider[] = [
  DEEPGRAM,
  OPENAI,
  ELEVENLABS,
  GOOGLE,
  GEMINI,
]

/** Whether a provider is on here: its host holds a key for it. */
export type On = (provider: Provider) => boolean

/** What was picked for a call, each an id listed here or nothing. */
export type Picked = {
  voice?: string | null
  voice_model?: string | null
  voice_speed?: string | null
  voice_backend?: string | null
  voice_speaker?: string | null
}

/** How a call is heard, answered and spoken (`setupOf`). */
export type CallSetup = {
  provider: Provider
  voice: string
  hears: Provider
  /** the model that says its answers, empty where its provider only talks */
  speaker: string
  pace: string
  speed: number
  model: string
  talks: boolean
  duplex: boolean
  backend: string
}

/** A voice an Operator may speak in, with the provider it is one of. */
export type Voiced = Voice & { provider: Provider }

/** Every voice an Operator may speak in, provider by provider. */
export let VOICES: Voiced[] = PROVIDERS.flatMap((provider) =>
  [
    ...provider.speak?.voices ?? [],
    ...(provider.talk ?? []).flatMap((t) => t.voices),
  ].filter((v, i, all) => all.findIndex((w) => w.id == v.id) == i)
    .map((v) => ({ ...v, provider }))
)

/** Whether its provider says `voice` aloud for a model that does not talk:
 * a voice only a talking model speaks, as GPT-Live's own, it does not. */
export let aloud = (voice: Voiced): boolean =>
  !!voice.provider.speak?.voices.some((v) => v.id == voice.id)

/** The voices like a butler's: British, cool and professional. The picker
 * lists them first, and an Operator nobody has picked a voice for speaks in
 * the first when the way it answers is not a talking model, which speaks in
 * its provider's own voice. */
export let BUTLERS: string[] = ['aura-2-draco-en', 'aura-2-pandora-en']

/** The models that answer an Operator's calls besides a provider's own
 * talking ones: the Operator's own models, the fastest first, which the
 * platform's speech hears and speaks around. */
export let CALL_MODELS: string[] = [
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
// here asks for minimal reasoning (openai.ts `session`). Gemini 3.8
// Live's price is Vertex AI's list, and what a minute of it cost on a call
// from yaks.app's box, 2026-12-16 (google.ts). The Operator's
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
    model: 'gemini-live-1',
    about:
      'Google’s newest that takes turns: you can cut in, and it speaks 70+ languages. Audio $3 in, $12 out per 1M tokens, about $0.005 a minute heard and $0.018 spoken, more as the call goes on. Speaks as Fola, at its own pace.',
  },
  {
    model: 'gemini-live-duplex-1',
    about:
      'Google’s first that truly listens while it talks, and murmurs along as you speak. Best in English. $0.09 a minute, silence included, its thinking billed apart. It takes no words mid-call, so news that comes unasked waits for your next request. Speaks as Fola, at its own pace.',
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
 * Operator's tools. The Operator is what nobody picked. */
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
export let backendOf = (id: string): Backend => {
  let backend = BACKENDS.find((b) => b.id == openaiLiveBackend(id))
  if (!backend) {
    throw new CallError('arguments', 'Pick one of the ways listed.')
  }
  return backend
}

/** How fast an Operator speaks on a call, in the settings page's words: a
 * multiple of each provider's own pace, which each holds within the speeds
 * it has (`paced`). Normal is what nobody picked. */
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
export let paceOf = (id: string): Pace => {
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
  'Fola',
  'JBFqnCBsd6RMkjVDRZzb',
  'onwK4e9ZLuTAKqWW03F9',
  'Xb7hH8MSUJpSbSDYk0k2',
  'sd63ZkbzEI8aQTTWX7VK',
]

/** Whether `model` can speak in the voice `id`: the Operator's own models
 * every voice but those only a talking model speaks, a talking model only
 * its provider's own. */
export let speaks = (model: string, id: string): boolean =>
  CALL_MODELS.includes(model)
    ? !VOICES.some((v) => v.id == id && !aloud(v))
    : VOICES.some((v) =>
      v.id == id &&
      !!talkerOf(v.provider, model)?.voices.some((t) => t.id == id)
    )

/** What the settings page offers for `space`'s calls on the providers on
 * here (`VoiceCard`): a few voices, only those the platform's
 * way of answering speaks in where it picked one (`calls`), with the one it
 * speaks in now even where it is not among them, so a save never changes it
 * unasked, and the paces. The page puts those in the person's language
 * first (`byLanguage`). */
export let offered = (
  on: On,
  space: Picked,
): Offer & { setup: CallSetup } => {
  let setup = setupOf(on, space)
  let voices = VOICES.filter((v) =>
    v.id == setup.voice ||
    on(v.provider) && OFFERED.includes(v.id) &&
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
 * providers on here (`CallsCard`), given the platform's
 * choice (`speech{model, backend, speaker}` on the base persona): the ways
 * to answer, who takes a hard request, and the models that say answers in a
 * voice of a provider with several, each with the one picked now even where
 * it is not among them. */
export let calls = (
  on: On,
  platform: Picked,
): Calls => {
  let { model, backend } = setupOf(on, {
    ...platform,
    voice: null,
    voice_speed: null,
  })
  let ways = WAYS.filter((w) => answers(on, w.model))
  if (!ways.some((w) => w.model == model)) {
    ways.push({
      model,
      about: 'Not offered here now. Kept until you pick one of the others.',
    })
  }
  // A larger model on OpenAI's side only where OpenAI is on.
  let backends = BACKENDS.filter((b) => b.id == 'operator' || on(OPENAI))
  let speakers = SPEAKERS.filter((s) =>
    PROVIDERS.some((p) =>
      on(p) && !!p.speak?.models.some((m) => m.model == s.model)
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

/** What an Operator may set its call settings to, one line a property of
 * its persona's `speech{}`, in the ids it holds: the choices
 * its settings page offers. */
export let choices = (
  on: On,
  space: Picked,
): string => {
  let { voices, paces } = offered(on, space)
  let list = (xs: { id: string; name: string }[]) =>
    xs.map((x) => `${x.id} (${x.name})`).join(', ')
  return [`voice: ${list(voices)}`, `pace: ${list(paces)}`].join('\n')
}

/** The voice named `id`, refused when no provider has one by that id. */
export let voiceOf = (id: string): Voiced => {
  let voice = VOICES.find((v) => v.id == id)
  if (!voice) throw new CallError('arguments', 'Pick one of the voices listed.')
  return voice
}

/** Whether `model` answers calls on here: the Operator's own always, a
 * talking model where its provider is on. */
let answers = (on: On, model: string) =>
  CALL_MODELS.includes(model) ||
  VOICES.some((v) => on(v.provider) && talks(v.provider, model))

/** Whether `model` is one `provider` hears and speaks with itself. */
export let talks = (provider: Provider, model: string): boolean =>
  !!talkerOf(provider, model)

/** The model named `id` for a call in `voice`, refused when it neither
 * answers calls here nor talks in that voice: a provider may speak voices
 * its talking model does not. */
export let modelOf = (id: string, voice: string): string => {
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
  on: On,
  space: Picked,
  languages: readonly string[] = [],
): CallSetup => {
  let pace = PACES.find((p) => p.id == space.voice_speed) ?? paceOf('normal')
  let model = space.voice_model ??
    (WAYS.find((w) =>
      answers(on, w.model) && (!space.voice || speaks(w.model, space.voice))
    ) ?? WAYS.find((w) => answers(on, w.model)))!.model
  // A talking model speaks only in its own provider's voices: one of another
  // provider's gives way to its own, as the model is the platform's choice.
  let talker = VOICES.find((v) => talkerOf(v.provider, model))?.provider
  let own = talker && talkerOf(talker, model)!.voice
  // Nor does a voice only a talking model speaks answer for one that isn't.
  let picked = VOICES.find((v) =>
    v.id == space.voice && (!!talker || !!v.provider.speak)
  )
  let voice = (!talker || picked?.provider == talker ? picked : undefined) ??
    VOICES.find((v) => v.id == (own ?? BUTLERS[0])) ?? voiceOf(BUTLERS[0])
  // Nobody picked one: a voice in the person's language, where the model
  // speaks one.
  if (!space.voice) {
    voice = inTheirLanguage(
      VOICES.filter((v) => on(v.provider) && speaks(model, v.id)),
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
    hears: callsOn(provider)
      ? provider
      : PROVIDERS.find((p) => callsOn(p) && on(p)) ??
        provider,
    speaker: provider.speak
      ? speakerOf(
        provider,
        [space.voice_speaker, ...SPEAKERS.map((s) => s.model)].find((m) =>
          !!m && models.includes(m)
        ),
      ).model
      : '',
    pace: pace.id,
    speed: pace.speed,
    model,
    talks: !!talk,
    /** it hears and speaks at once, taking its own turns */
    duplex: !!talk?.duplex,
    // Who its talking model hands a hard request to, where it can hand one
    // to a larger model on its provider's side.
    backend:
      BACKENDS.find((b) => b.id == openaiLiveBackend(space.voice_backend ?? ''))
        ?.id ??
        'operator',
  }
}

/** The Operator's configured realtime voice, or the platform's quickest
 * available realtime voice when the phone answering mode uses separate speech. */
export let realtimeSetup = (
  on: On,
  space: Picked,
  languages: readonly string[] = [],
): CallSetup | undefined => {
  let picked = setupOf(on, space, languages)
  if (picked.talks && on(picked.provider)) return picked
  let model = WAYS.find((w) =>
    !CALL_MODELS.includes(w.model) && answers(on, w.model)
  )?.model
  if (!model) return
  return setupOf(on, {
    ...space,
    voice_model: model,
    voice: space.voice && speaks(model, space.voice) ? space.voice : null,
  }, languages)
}
