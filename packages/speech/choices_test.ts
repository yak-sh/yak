// What a host offers for its calls, told which providers are on: an Operator's
// setup, what its settings page offers for it, and the admin's calls card.
import { assertThrows } from '@std/assert'
import { equal, test } from '@yaks/testing'
import {
  CALL_MODELS,
  calls,
  modelOf,
  offered,
  type On,
  setupOf,
} from './choices.ts'

let [HAIKU, SONNET, OPUS] = CALL_MODELS

// The providers on, by name.
let on = (...names: string[]): On => (p) => names.includes(p.name)

// What the settings page offers, by the names a person reads.
let offer = (
  voice?: string,
  voice_model?: string,
  env: On = on('deepgram', 'openai'),
  voice_speed?: string,
) => offered(env, { voice, voice_model, voice_speed })
let names = (xs: { name: string }[]) => xs.map((x) => x.name)
let onlyDeepgram = on('deepgram')

// What the admin's calls card offers, given the platform's choice.
let bothOn = on('deepgram', 'openai')
let call = (voice_model?: string, env: On = bothOn) =>
  calls(env, { voice_model, voice_backend: null })

test('Google’s voices, Gemini 3.8 Live and its voice models are offered where its service account is', () => {
  let google = on('google')
  let c = call(undefined, google)
  equal(c.ways.map((w) => w.model), [
    'gemini-3.8-live',
    HAIKU,
    SONNET,
    OPUS,
  ])
  equal(c.speakers.map((s) => s.model), [
    'gemini-3.8-flash-lite-tts',
    'gemini-3.8-flash-tts',
  ])
  equal(names(offer(undefined, undefined, google).voices), ['Charon', 'Kore'])
  let s = offer('Kore', HAIKU, google).setup
  equal([s.provider.name, s.hears.name, s.speaker, s.talks], [
    'google',
    'google',
    'gemini-3.8-flash-lite-tts',
    false,
  ])
  let live = offer(undefined, undefined, google).setup
  equal([live.model, live.voice, live.duplex], [
    'gemini-3.8-live',
    'Charon',
    true,
  ])
})

test('Gemini’s two talkers are offered where its key is, and their voice gives way to one an Operator’s own model speaks', () => {
  let gemini = on('gemini', 'deepgram')
  equal(call(undefined, gemini).ways.map((w) => w.model), [
    'gemini-live-1',
    'gemini-live-duplex-1',
    HAIKU,
    SONNET,
    OPUS,
  ])
  let of = (voice_model: string) => {
    let s = setupOf(gemini, { voice: 'Fola', voice_model })
    return [s.provider.name, s.voice, s.hears.name, s.speaker, s.duplex]
  }
  equal(of('gemini-live-duplex-1'), ['gemini', 'Fola', 'deepgram', '', true])
  equal(of(HAIKU), ['deepgram', 'aura-2-draco-en', 'deepgram', 'aura-2', false])
})

test('an Operator’s setup: its voice names the provider, its pace how fast it speaks, and its model whether that provider talks', () => {
  let of = (
    voice?: string,
    voice_model?: string,
    voice_speed?: string,
    env = bothOn,
  ) => {
    let { provider, hears, ...rest } = setupOf(env, {
      voice,
      voice_model,
      voice_speed,
    })
    return { provider: provider.name, hears: hears.name, ...rest }
  }
  // Nothing picked is Normal and the quickest way, in its own voice.
  equal(of(), {
    provider: 'openai',
    voice: 'cedar',
    hears: 'openai',
    speaker: 'gpt-realtime-2.1-mini',
    pace: 'normal',
    speed: 1.15,
    model: 'gpt-realtime-2.1-mini',
    talks: true,
    duplex: false,
    backend: 'operator',
  })
  // Where its provider is off, the next way, in a butler's voice.
  equal(
    of(undefined, undefined, undefined, onlyDeepgram),
    {
      provider: 'deepgram',
      voice: 'aura-2-draco-en',
      hears: 'deepgram',
      speaker: 'aura-2',
      pace: 'normal',
      speed: 1.15,
      model: HAIKU,
      talks: false,
      duplex: false,
      backend: 'operator',
    },
  )
  // A voice the quickest way can't speak keeps its voice, answered the next.
  equal(of('aura-2-draco-en').model, HAIKU)
  equal(of('marin').model, 'gpt-realtime-2.1-mini')
  equal(of('cedar', 'gpt-realtime-2.1-mini', 'relaxed'), {
    provider: 'openai',
    voice: 'cedar',
    hears: 'openai',
    speaker: 'gpt-realtime-2.1-mini',
    pace: 'relaxed',
    speed: 1,
    model: 'gpt-realtime-2.1-mini',
    talks: true,
    duplex: false,
    backend: 'operator',
  })
  equal(of('aura-2-draco-en', SONNET, 'brisk').pace, 'brisk')
  equal(of(undefined, undefined, 'gone').pace, 'normal')
  equal(of('fable', SONNET).talks, false)
  equal(of('fable', 'gpt-realtime-2.1').voice, 'cedar')
  // GPT-Live hears and speaks at once, in the realtime model's voices.
  equal(
    [of('marin', 'gpt-live-1'), of('fable', 'gpt-live-1')].map((
      o,
    ) => [o.voice, o.talks, o.duplex]),
    [['marin', true, true], ['cedar', true, true]],
  )
  // A voice of a provider the talking model is not gives way to its own.
  equal(
    [
      of('aura-2-pandora-en', 'gpt-live-1.1'),
      of('aura-2-draco-en', 'gpt-realtime-2.1'),
    ]
      .map((o) => [o.provider, o.voice, o.talks]),
    [['openai', 'cedar', true], ['openai', 'cedar', true]],
  )
  // Who its talking model hands hard requests to: the Operator, unless a
  // larger model on its provider's side was picked.
  equal(setupOf(bothOn, { voice_backend: 'gpt-6-sol' }).backend, 'gpt-6.2-sol')
  equal(setupOf(bothOn, { voice_backend: 'gpt-2' }).backend, 'operator')
})

test('an ElevenLabs voice is said by the platform’s ElevenLabs model while another provider hears the call', () => {
  let all = on('deepgram', 'openai', 'elevenlabs')
  let jon = 'sd63ZkbzEI8aQTTWX7VK'
  let of = (voice_model: string, voice_speaker?: string) => {
    let s = setupOf(all, { voice: jon, voice_model, voice_speaker })
    return [s.provider.name, s.voice, s.hears.name, s.speaker, s.talks]
  }
  let said = (
    speaker: string,
  ) => ['elevenlabs', jon, 'deepgram', speaker, false]
  // The quickest that keeps the pace, unless the platform picked another.
  equal(of(HAIKU), said('eleven_flash_v2_5'))
  equal(of(HAIKU, 'eleven_v4'), said('eleven_v4'))
  equal(of(HAIKU, 'aura-2'), said('eleven_flash_v2_5'))
  // A talking model speaks in its own voice instead.
  equal(of('gpt-live-1'), [
    'openai',
    'cedar',
    'openai',
    'gpt-realtime-2.1-mini',
    true,
  ])
  // Nothing picked answers it the quickest way that speaks it.
  equal(setupOf(all, { voice: jon }).model, HAIKU)
})

test('the butler-like voices are offered first, then every one of OpenAI’s, with the one picked', () => {
  let all = names(offer().voices)
  equal(all.slice(0, 6), ['Draco', 'Pandora', 'Cedar', 'Marin', 'Alloy', 'Ash'])
  // GPT-Live's own voices too, in their languages.
  equal(all.includes('Luciérnaga'), true)
  equal(offer().setup.voice, 'cedar')
  equal(
    offer(undefined, undefined, onlyDeepgram).setup.voice,
    'aura-2-draco-en',
  )
  equal(offer().voices[0].like, 'a butler')
  // Where the platform picked a talking model, only its voices.
  let talking = names(offer(undefined, 'gpt-realtime-2.1-mini').voices)
  equal(
    ['Cedar', 'Draco', 'Luciérnaga'].map((v) => talking.includes(v)),
    [true, false, false],
  )
  // GPT-Live speaks every one of them; the Operator's own models, through a
  // provider that says text aloud, none of GPT-Live's own.
  let live = names(offer(undefined, 'gpt-live-1.2').voices)
  equal(
    ['Cedar', 'Draco', 'Luciérnaga'].map((v) => live.includes(v)),
    [true, false, true],
  )
  equal(
    names(offer(undefined, HAIKU).voices).includes('Halo'),
    false,
  )
  // A voice picked before and not offered is still offered, picked.
  let zeus = offer('aura-2-zeus-en')
  equal(zeus.setup.voice, 'aura-2-zeus-en')
  equal(zeus.voices.some((v) => v.id == 'aura-2-zeus-en'), true)
  equal(names(offer(undefined, undefined, onlyDeepgram).voices), [
    'Draco',
    'Pandora',
  ])
  // ElevenLabs' where it is on and the Operator's own model answers.
  let eleven = on('deepgram', 'openai', 'elevenlabs')
  equal(names(offer(undefined, HAIKU, eleven).voices).includes('Jon'), true)
  equal(
    names(offer(undefined, 'gpt-live-1', eleven).voices).includes('Jon'),
    false,
  )
})

test('each way of answering is its model, the talking ones only where their provider is on', () => {
  let models = (c: ReturnType<typeof call>) => c.ways.map((w) => w.model)
  equal(models(call()), [
    'gpt-realtime-2.1-mini',
    'gpt-realtime-2.1',
    'gpt-live-1.2',
    'gpt-live-1.1',
    'gpt-live-1',
    HAIKU,
    SONNET,
    OPUS,
  ])
  let deepgram = call(undefined, onlyDeepgram)
  equal(models(deepgram), [
    HAIKU,
    SONNET,
    OPUS,
  ])
  equal(deepgram.backends.map((b) => b.id), ['operator'])
  equal(call().setup, {
    model: 'gpt-realtime-2.1-mini',
    backend: 'operator',
    speaker: '',
  })
  equal(call().speakers, [])
  equal(offer('aura-2-draco-en').setup.model, HAIKU)
  // One picked that its provider no longer offers here stays, picked.
  equal(models(call('gpt-live-1.1', onlyDeepgram)).at(-1), 'gpt-live-1.1')
})

test('the models that say answers are offered where a provider on has several, the quickest picked', () => {
  let eleven = on('deepgram', 'openai', 'elevenlabs')
  let c = calls(eleven, { voice_model: null, voice_backend: null })
  equal(c.speakers.map((s) => s.model), [
    'eleven_flash_v2_5',
    'eleven_v4_turbo',
    'eleven_v3_conversational',
    'eleven_multilingual_v2',
    'eleven_v4',
  ])
  equal(c.setup.speaker, 'eleven_flash_v2_5')
  let picked = calls(eleven, {
    voice_model: null,
    voice_backend: null,
    voice_speaker: 'eleven_v4',
  })
  equal(picked.setup.speaker, 'eleven_v4')
})

test('nobody having picked a voice, a call speaks in one of their language', () => {
  equal(
    setupOf(bothOn, { voice_model: 'gpt-live-1.2' }, ['es-AR']).voice,
    'calandria',
  )
  equal(
    setupOf(bothOn, { voice_model: 'gpt-live-1.2' }, ['en-US']).voice,
    'cedar',
  )
  equal(
    setupOf(bothOn, { voice_model: 'gpt-live-1.2', voice: 'cedar' }, ['ja'])
      .voice,
    'cedar',
  )
})

test('a few speeds are offered, Normal until another is picked', () => {
  equal(names(offer().paces), ['Relaxed', 'Normal', 'Brisk'])
  equal(offer().setup.pace, 'normal')
  equal(offer(undefined, undefined, undefined, 'relaxed').setup.pace, 'relaxed')
})

test('a talking model is picked only with one of its own voices', () => {
  equal(modelOf('gpt-realtime-2.1', 'cedar'), 'gpt-realtime-2.1')
  equal(
    modelOf(HAIKU, 'aura-2-draco-en'),
    HAIKU,
  )
  assertThrows(
    () => modelOf('gpt-realtime-2.1', 'aura-2-draco-en'),
    Error,
    'can’t speak in this voice',
  )
  assertThrows(
    () => modelOf('gpt-realtime-2.1', 'fable'),
    Error,
    'voices listed',
  )
  assertThrows(() => modelOf('gpt-9', 'cedar'), Error, 'ways listed')
})
