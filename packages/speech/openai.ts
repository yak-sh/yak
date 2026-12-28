// OpenAI: gpt-transcribe hears a recording and a call's turns,
// gpt-realtime-2.1-mini speaks text on a realtime stream, gpt-realtime-2.1
// and its mini hear and speak in one stream, answering as they go, and
// gpt-live-1.2 hears, sees and speaks at once, taking its own turns. Every model
// that speaks takes and speaks a telephone's μ-law itself. Prices are
// its list, 2026-11-05, and GPT-Live's 2026-12-18. Its transcription tells
// no speakers apart: only gpt-4o-transcribe-diarize does, deprecated and
// never on a stream. gpt-live-1.2 tells voices apart and hears when it is
// addressed, but says neither: its transcript deltas carry only words and
// times, and a delegation only its id.
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/speech-to-text
// https://developers.openai.com/api/docs/guides/realtime-conversations
// https://developers.openai.com/api/reference/resources/realtime/server-events
// https://developers.openai.com/api/reference/resources/live/primary-websocket
import { groupBy } from '@yaks/fp'
import { listPrice, weigh } from '@yaks/model'
import {
  audioForm,
  type Cue,
  type Format,
  type Provider,
  type Raw,
  type Said,
  type Setup,
  type Voice,
} from './mod.ts'
import { base64, unbase64, wav } from './audio.ts'

// The voices the realtime models speak, and GPT-Live too. OpenAI says
// nothing of how each sounds, beyond recommending Cedar and Marin for the
// best quality, and that they are optimized for English: `sounds` is what
// gpt-realtime-2.1 said of each, hearing it say the sample line beside the
// others (2026-12-18), leaving out the presentation where its listens
// disagreed. `heard` is a person's word after hearing one.
// https://developers.openai.com/api/docs/guides/text-to-speech#voice-options
let VOICES: Voice[] = [
  {
    id: 'cedar',
    name: 'Cedar',
    about: 'Recommended by OpenAI for the best quality',
    language: 'en',
    sounds: 'masculine, low, gravelly, steady',
  },
  {
    id: 'marin',
    name: 'Marin',
    about: 'GPT-Live’s default, recommended by OpenAI for the best quality',
    language: 'en',
    sounds: 'feminine, medium, smooth, measured, reassuring',
  },
  {
    id: 'alloy',
    name: 'Alloy',
    about: '',
    language: 'en',
    sounds: 'masculine, metallic, brisk, precise',
  },
  {
    id: 'ash',
    name: 'Ash',
    about: '',
    language: 'en',
    sounds: 'low, husky, unhurried',
  },
  {
    id: 'ballad',
    name: 'Ballad',
    about: '',
    language: 'en',
    sounds: 'feminine, airy, lyrical, gentle',
  },
  {
    id: 'coral',
    name: 'Coral',
    about: '',
    language: 'en',
    sounds: 'feminine, bright, crisp, upbeat',
    heard: {
      said: 'more clear and straightforward than Marin, not really friendly',
      by: 'Matt Yoder',
    },
  },
  {
    id: 'echo',
    name: 'Echo',
    about: '',
    language: 'en',
    sounds: 'masculine, resonant, even, formal',
  },
  {
    id: 'sage',
    name: 'Sage',
    about: '',
    language: 'en',
    sounds: 'low, mellow, thoughtful',
  },
  {
    id: 'shimmer',
    name: 'Shimmer',
    about: '',
    language: 'en',
    sounds: 'feminine, high, airy, quick, playful',
  },
  {
    id: 'verse',
    name: 'Verse',
    about: '',
    language: 'en',
    sounds: 'crisp, rhythmic, confident',
  },
]

// GPT-Live's own voices besides those, which no other model here speaks:
// `about` is OpenAI's table in its words (presentation, language and regional
// influence, and whether the voice is natural or generated), and `sounds` what
// gpt-realtime-2.1 said of each, hearing it beside those of its language
// (2026-12-18). Each speaks its language, and its sample says the line in it.
// https://developers.openai.com/api/docs/guides/live-conversations#voice-options
let LIVE_VOICES: Voice[] = ([
  [
    'yomna',
    'Yomna',
    'ar-EG',
    'Feminine, Arabic (Egyptian), natural',
    'high, smooth, warm',
  ],
  [
    'nader',
    'Nader',
    'ar-EG',
    'Masculine, Arabic (Egyptian), natural',
    'low, firm, measured',
  ],
  [
    'pearl',
    'Pearl',
    'en-AU',
    'Feminine, English (Australian), natural',
    'smooth, steady, polite',
  ],
  [
    'quartz',
    'Quartz',
    'en-AU',
    'Feminine, English (Australian), generated',
    'low, husky, measured',
  ],
  [
    'ripple',
    'Ripple',
    'en-AU',
    'Masculine, English (Australian), natural',
    'bright, brisk, upbeat',
  ],
  [
    'halo',
    'Halo',
    'en-GB',
    'Feminine, English (British), natural',
    'bright, steady, courteous',
  ],
  [
    'vesper',
    'Vesper',
    'en-GB',
    'Masculine, English (British), natural',
    'low, smooth, measured',
  ],
  [
    'aabha',
    'Aabha',
    'en-IN',
    'Feminine, English (Indian), natural',
    'high, clear, quick, upbeat',
  ],
  [
    'willow',
    'Willow',
    'en-IE',
    'Feminine, English (Irish), natural',
    'light, breathy, gentle',
  ],
  [
    'stone',
    'Stone',
    'en-IE',
    'Masculine, English (Irish), natural',
    'deep, gravelly, deliberate',
  ],
  [
    'gleam',
    'Gleam',
    'en-US',
    'Feminine, English (North American), natural',
    'bright, brisk, upbeat',
  ],
  [
    'meridian',
    'Meridian',
    'en-US',
    'Masculine, English (North American), natural',
    'resonant, steady, confident',
  ],
  [
    'bossa',
    'Bossa',
    'pt-BR',
    'Feminine, Portuguese (Brazilian), natural',
    'smooth, unhurried, soothing',
  ],
  [
    'tempo',
    'Tempo',
    'pt-BR',
    'Masculine, Portuguese (Brazilian), natural',
    'low, brisk, straightforward',
  ],
  [
    'beacon',
    'Beacon',
    'en-PH',
    'Masculine, English (Filipino), generated',
    'crisp, even, confident',
  ],
  [
    'delta',
    'Delta',
    'en-US',
    'Feminine, English (Southern U.S.), generated',
    'low, husky, assured',
  ],
  [
    'cinder',
    'Cinder',
    'en-US',
    'Masculine, English (Southern U.S.), generated',
    'gravelly, warm, casual',
  ],
  [
    'calandria',
    'Calandria',
    'es-AR',
    'Feminine, Spanish (Argentine), natural',
    'smooth, steady, reassuring',
  ],
  [
    'compas',
    'Compás',
    'es-AR',
    'Masculine, Spanish (Argentine), natural',
    'low, gravelly, measured',
  ],
  [
    'hornero',
    'Hornero',
    'es-AR',
    'Masculine, Spanish (Argentine), natural',
    'bright, brisk, upbeat',
  ],
  [
    'luciernaga',
    'Luciérnaga',
    'es-MX',
    'Feminine, Spanish (Mexican), natural',
    'high, airy, quick, playful',
  ],
  [
    'destello',
    'Destello',
    'es-MX',
    'Masculine, Spanish (Mexican), natural',
    'crisp, relaxed, confident',
  ],
  [
    'senda',
    'Senda',
    'es-ES',
    'Feminine, Spanish (Spain), natural',
    'low, warm, unhurried',
  ],
  [
    'lino',
    'Lino',
    'es-ES',
    'Masculine, Spanish (Spain), natural',
    'clean, even, precise',
  ],
  [
    'nuri',
    'Nuri',
    'de',
    'Feminine, German, natural',
    'clear, steady, reassuring',
  ],
  ['juni', 'Juni', 'de', 'Feminine, German, natural', 'soft, measured, gentle'],
  ['flitz', 'Flitz', 'de', 'Masculine, German, natural', 'low, crisp, brisk'],
  [
    'brise',
    'Brise',
    'fr',
    'Feminine, French, natural',
    'smooth, steady, courteous',
  ],
  [
    'sillage',
    'Sillage',
    'fr',
    'Masculine, French, natural',
    'low, measured, matter-of-fact',
  ],
  [
    'nira',
    'Nira',
    'hi',
    'Feminine, Hindi, natural',
    'smooth, measured, reassuring',
  ],
  [
    'harema',
    'Harema',
    'ja',
    'Feminine, Japanese, natural',
    'smooth, measured, polite',
  ],
  [
    'shida',
    'Shida',
    'ja',
    'Masculine, Japanese, natural',
    'grainy, steady, formal',
  ],
  [
    'noeul',
    'Noeul',
    'ko',
    'Feminine, Korean, natural',
    'smooth, steady, polite',
  ],
  [
    'sandeul',
    'Sandeul',
    'ko',
    'Masculine, Korean, natural',
    'low, warm, assured',
  ],
  [
    'bailin',
    'Bailin',
    'zh',
    'Feminine, Mandarin Chinese, natural',
    'smooth, steady, friendly',
  ],
  [
    'tanyang',
    'Tanyang',
    'zh',
    'Masculine, Mandarin Chinese, natural',
    'low, gruff, measured',
  ],
  [
    'yaz',
    'Yaz',
    'tr',
    'Feminine, Turkish, natural',
    'smooth, steady, courteous',
  ],
  [
    'orkun',
    'Orkun',
    'tr',
    'Masculine, Turkish, natural',
    'low, rough, confident',
  ],
] as const).map(([id, name, language, about, sounds]) => ({
  id,
  name,
  about,
  language,
  sounds,
}))

// What a line read aloud is asked to do with it.
let READ =
  'Read the user’s message aloud exactly as written, word for word, in a natural voice. Add nothing, leave nothing out, and never answer or comment on it.'

// The raw samples a line is spoken in: a playable file is made of 24 kHz PCM.
let rawOf = (format: Format): Raw =>
  format.encoding == 'mp3' ? { encoding: 'linear16', rate: 24000 } : format

// Audio on the realtime stream: a call's μ-law, or 24 kHz PCM.
let wire = (format: Raw) =>
  format.encoding == 'mulaw'
    ? { type: 'audio/pcmu' }
    : { type: 'audio/pcm', rate: format.rate }

// What a response cost, from its input, cached input and output tokens.
type Tokens = { audio_tokens?: number; text_tokens?: number }
type Usage = {
  input_token_details?: Tokens & { cached_tokens_details?: Tokens }
  output_token_details?: Tokens
}
let PRICES = {
  'gpt-realtime-2.1-mini': {
    audioIn: 10,
    audioCached: 0.3,
    audioOut: 20,
    textIn: 0.6,
    textCached: 0.06,
    textOut: 2.4,
  },
  'gpt-realtime-2.1': {
    audioIn: 32,
    audioCached: 0.4,
    audioOut: 64,
    textIn: 4,
    textCached: 0.4,
    textOut: 24,
  },
}
let TRANSCRIBE_MINUTE = 0.017

// GPT-6 Luna is the current low-cost model. Saved Sol selections use 6.2.
let BACKENDS = ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6-sol']
export let openaiLiveBackend = (model: string) =>
  model == 'gpt-6-sol' ? 'gpt-6.2-sol' : model

type Used = {
  input_tokens?: number
  output_tokens?: number
  input_tokens_details?: {
    cached_tokens?: number
    cache_write_tokens?: number
  }
}
let backendCost = (model: string, u: Used = {}) =>
  weigh(listPrice(model) ?? listPrice('gpt-6.2-sol')!, {
    input_tokens: u.input_tokens,
    output_tokens: u.output_tokens,
    cached_tokens: u.input_tokens_details?.cached_tokens,
    cache_write_tokens: u.input_tokens_details?.cache_write_tokens,
  })
let priceOf = (model: string) =>
  Object.entries(PRICES).find(([name]) =>
    model == name || model.startsWith(name + '-')
  )?.[1]

let inputCost = (tokens = 0, hit = 0, input: number, cached: number) => {
  let reused = Math.min(hit, tokens)
  return (tokens - reused) * input + reused * cached
}

let costOf = (model: string, usage: Usage = {}, named = '') => {
  let p = priceOf(named) ?? priceOf(model) ?? PRICES['gpt-realtime-2.1']
  let i = usage.input_token_details ?? {}, o = usage.output_token_details ?? {}
  let reused = i.cached_tokens_details ?? {}
  return (inputCost(
    i.audio_tokens,
    reused.audio_tokens,
    p.audioIn,
    p.audioCached,
  ) +
    inputCost(i.text_tokens, reused.text_tokens, p.textIn, p.textCached) +
    (o.audio_tokens ?? 0) * p.audioOut +
    (o.text_tokens ?? 0) * p.textOut) / 1e6
}

type Event = {
  type?: string
  delta?: string
  transcript?: string
  call_id?: string
  name?: string
  arguments?: string
  item_id?: string
  item?: { id?: string; phase?: string }
  response?: { usage?: Usage }
  usage?: { type?: string; seconds?: number }
  audio?: string
  error?: { message?: string; code?: string }
  start_ms?: number
  end_ms?: number
}

// Where a GPT-Live transcript fragment falls on its session's timeline.
let timed = (e: Event) =>
  typeof e.start_ms == 'number'
    ? { at: { start: e.start_ms, end: e.end_ms ?? e.start_ms } }
    : {}

let parsed = (data: unknown): Event => {
  try {
    return JSON.parse(String(data))
  } catch {
    return {}
  }
}

/**
 * What one message from a realtime transcription stream means.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { OPENAI } from '@yaks/speech'
 * let read = OPENAI.turns[0].reader()
 * equal(read('{"type":"input_audio_buffer.speech_started"}'), { start: true })
 * equal(
 *   read(JSON.stringify({
 *     type: 'conversation.item.input_audio_transcription.completed',
 *     transcript: ' Book it ',
 *   })),
 *   { ended: [{ speaker: 0, text: 'Book it' }] },
 * )
 * ```
 */
let listening = () => {
  let partials = new Map<string, string>()
  return (data: unknown): Cue => {
    let e = parsed(data)
    let key = e.item_id ?? ''
    if (e.type == 'input_audio_buffer.speech_started') return { start: true }
    if (
      e.type == 'conversation.item.input_audio_transcription.delta' && e.delta
    ) {
      let text = (partials.get(key) ?? '') + e.delta
      partials.set(key, text)
      return { hearing: { text, ...key ? { key } : {} } }
    }
    if (
      e.type == 'conversation.item.input_audio_transcription.completed' ||
      e.type == 'conversation.item.input_audio_transcription.failed'
    ) {
      partials.delete(key)
      return {
        ended: [{
          speaker: 0,
          text: e.transcript?.trim() ?? '',
          ...key ? { key } : {},
        }],
      }
    }
    if (e.type == 'error') return { error: String(e.error?.message) }
    return {}
  }
}

// The quickest turns: a speaker's turn ends after this much silence.
let TURN = {
  type: 'server_vad',
  threshold: 0.5,
  prefix_padding_ms: 300,
  silence_duration_ms: 300,
}

// The literal terms a transcription model is told to expect. OpenAI refuses a
// session whose keyword holds `<`, `>` or a line break.
// https://developers.openai.com/api/docs/guides/realtime-transcription
let keywords = (words?: readonly string[]) =>
  words?.length
    ? { keywords: words.map((w) => w.replace(/[<>\r\n]+/g, ' ')) }
    : {}

export let OPENAI: Provider = {
  name: 'openai',
  title: 'OpenAI',
  api: 'https://api.openai.com',
  live: 'wss://api.openai.com',
  authorization: (key) => `Bearer ${key}`,
  protocols: (key) => ['realtime', `openai-insecure-api-key.${key}`],
  hear: {
    model: 'gpt-transcribe',
    perMinute: 0.0045,
    speakers: false,
    // Its transcriptions' limit, a file sent in a form.
    bytes: 25 * 1024 ** 2,
    request: (audio, type, model) => ({
      path: '/v1/audio/transcriptions',
      init: audioForm({ model }, audio, type),
    }),
    read: (said) => {
      let { text, usage } = said as {
        text?: string
        usage?: { seconds?: number }
      }
      return { text: text ?? '', seconds: usage?.seconds }
    },
  },
  turns: [{
    // gpt-live-transcribe takes no turn detection, refusing the session, so
    // it cannot say when a caller's turn ends.
    model: 'gpt-transcribe',
    perMinute: 0.0045,
    speakers: false,
    path: () => '/v1/realtime?intent=transcription',
    opening: (format, model, words) => [JSON.stringify({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: wire(format),
            transcription: { model, language: 'en', ...keywords(words) },
            turn_detection: TURN,
          },
        },
      },
    })],
    audio: (bytes) =>
      JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: base64(bytes),
      }),
    reader: listening,
  }],
  speak: {
    voice: 'cedar',
    voices: VOICES,
    speeds: { min: 0.25, max: 1.5 },
    // gpt-4o-mini-tts shuts down 2027-01-06, and its successor speaks only
    // on a realtime stream: asked to read the text aloud, word for word.
    // Its audio out is $20 a million tokens, about 1,200 a minute, and about
    // a thousand characters are said a minute, with the text in besides.
    // https://developers.openai.com/api/docs/deprecations
    // https://developers.openai.com/api/docs/guides/text-to-speech
    models: [{ model: 'gpt-realtime-2.1-mini', perThousand: 0.025 }],
    stream: {
      path: (model) => `/v1/realtime?model=${encodeURIComponent(model)}`,
      opening: (text, voice, format, speed, model) => [
        JSON.stringify({
          type: 'session.update',
          session: {
            type: 'realtime',
            model,
            instructions: READ,
            output_modalities: ['audio'],
            reasoning: { effort: 'minimal' },
            audio: {
              input: { turn_detection: null },
              output: {
                format: wire(rawOf(format)),
                voice,
                ...speed == 1 ? {} : { speed },
              },
            },
          },
        }),
        JSON.stringify({
          type: 'conversation.item.create',
          item: {
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text }],
          },
        }),
        JSON.stringify({ type: 'response.create' }),
      ],
      read: (data) => {
        let e = parsed(data)
        if (e.type == 'response.output_audio.delta' && e.delta) {
          return { audio: unbase64(e.delta) }
        }
        if (e.type == 'response.done') return { done: true }
        if (e.type == 'error') return { error: String(e.error?.message) }
        return {}
      },
    },
    // An MP3 asked for comes as a WAV of its 24 kHz PCM; a call's μ-law and
    // other raw samples come as the stream speaks them.
    audio: (format) => format.encoding == 'mp3' ? wav(24000) : undefined,
    media: (format) => format.encoding == 'mp3' ? 'audio/wav' : undefined,
  },
  talk: [{
    models: ['gpt-realtime-2.1-mini', 'gpt-realtime-2.1'],
    voice: 'cedar',
    voices: VOICES,
    speeds: { min: 0.25, max: 1.5 },
    path: (model) => `/v1/realtime?model=${encodeURIComponent(model)}`,
    opening: (setup) => [JSON.stringify({
      type: 'session.update',
      session: session(setup),
    })],
    audio: (bytes) =>
      JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: base64(bytes),
      }),
    reader: () => (data, model) => {
      let e = parsed(data)
      let said: Said[] = []
      switch (e.type) {
        case 'input_audio_buffer.speech_started':
          said.push({ start: true })
          break
        case 'input_audio_buffer.speech_stopped':
          said.push({ stopped: true })
          break
        case 'conversation.item.input_audio_transcription.completed': {
          said.push({ heard: e.transcript?.trim() ?? '', key: e.item_id })
          let seconds = e.usage?.seconds
          if (e.usage?.type == 'duration' && seconds && seconds > 0) {
            said.push({ spent: seconds / 60 * TRANSCRIBE_MINUTE })
          }
          break
        }
        // Words not heard are none.
        case 'conversation.item.input_audio_transcription.failed':
          said.push({ heard: '', key: e.item_id })
          break
        case 'conversation.item.input_audio_transcription.delta':
          if (e.delta) said.push({ hearing: e.delta, key: e.item_id })
          break
        // What a response says before its answer is an item of its own.
        case 'response.output_item.added':
          if (e.item?.phase == 'commentary' && e.item.id) {
            said.push({ aside: e.item.id })
          }
          break
        case 'response.output_audio.delta':
          if (e.delta) said.push({ audio: unbase64(e.delta), of: e.item_id })
          break
        case 'response.output_audio_transcript.done':
          if (e.transcript?.trim()) {
            said.push({ said: e.transcript.trim(), of: e.item_id })
          }
          break
        case 'response.function_call_arguments.done':
          said.push({
            call: {
              id: e.call_id ?? '',
              name: e.name ?? '',
              args: e.arguments ?? '{}',
            },
          })
          break
        case 'output_audio_buffer.started':
          said.push({ plays: true })
          break
        case 'response.created':
          said.push({ begun: true })
          break
        case 'response.done': {
          let usage = e.response?.usage
          if (usage) said.push({ spent: costOf(model, usage, modelOf(e)) })
          said.push({ done: true })
          break
        }
        case 'error':
          // A stop that came as the response finished has nothing to stop,
          // and a turn ended as the model heard it end has nothing to end.
          if (
            e.error?.code == 'response_cancel_not_active' ||
            e.error?.code == 'input_audio_buffer_commit_empty'
          ) break
          said.push(
            e.error?.code == 'conversation_already_has_active_response'
              ? { busy: true }
              : { error: String(e.error?.message) },
          )
      }
      return said
    },
    answer: (call, output) => [
      JSON.stringify({
        type: 'conversation.item.create',
        item: { type: 'function_call_output', call_id: call, output },
      }),
    ],
    // Asked to say a message with its tools at hand, it sometimes asked to
    // listen instead and said nothing.
    respond: ({ text, tools, call, instructions } = {}) =>
      JSON.stringify({
        type: 'response.create',
        ...text == undefined && !tools ? {} : {
          response: {
            ...instructions && { instructions },
            ...text == undefined ? {} : {
              instructions:
                `Say only the message below, without reading its source label aloud:\n${text}`,
              tool_choice: 'none',
            },
            ...tools &&
              { tools: tools.map((t) => ({ type: 'function', ...t })) },
            ...call && { tool_choice: 'required' },
          },
        },
      }),
    cancel: JSON.stringify({ type: 'response.cancel' }),
    tell: (text) => [
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'system',
          content: [{ type: 'input_text', text }],
        },
      }),
    ],
    commit: JSON.stringify({ type: 'input_audio_buffer.commit' }),
    // A call sent to the project over SIP rings its webhook; once accepted
    // with the session, a stream joins it by its id. The line plays the
    // model's audio, and is told to stop.
    // https://developers.openai.com/api/docs/guides/voice-sip
    calls: {
      rang: (event) => {
        let e = event as {
          type?: string
          data?: {
            call_id?: string
            sip_headers?: { name?: string; value?: string }[]
          }
        }
        if (e?.type != 'realtime.call.incoming' || !e.data?.call_id) return
        return {
          id: e.data.call_id,
          // A header sent twice is one list, as SIP reads it, so neither
          // hides the other.
          headers: Object.fromEntries(
            [...groupBy(
              e.data.sip_headers ?? [],
              (h) => String(h.name).toLowerCase(),
            )].map(([name, all]) => [
              name,
              all.map((h) => String(h.value ?? '')).join(', '),
            ]),
          ),
        }
      },
      accept: (call, setup) =>
        posted(
          `/v1/realtime/calls/${encodeURIComponent(call)}/accept`,
          session(setup),
        ),
      reject: (call) =>
        posted(`/v1/realtime/calls/${encodeURIComponent(call)}/reject`, {
          status_code: 486,
        }),
      hangup: (call) =>
        posted(`/v1/realtime/calls/${encodeURIComponent(call)}/hangup`),
      join: (call) => `/v1/realtime?call_id=${encodeURIComponent(call)}`,
      hush: JSON.stringify({ type: 'output_audio_buffer.clear' }),
    },
  }, {
    // GPT-Live: hears and speaks at once and takes its own turns, and hands
    // what needs tools to the client, whoever runs the call (`delegated`),
    // whose answer it says in its own words. It has no speeds. Billed by
    // the second: $0.05 a minute of audio on each; gpt-live-1.2 also sees
    // a caller's camera or screen over WebRTC, $0.07 a minute while they
    // share it, and $0.02 a minute on standby. Its transcripts name no
    // speaker: it tells voices apart only inside the model (2026-12-18).
    // https://developers.openai.com/api/docs/pricing
    models: ['gpt-live-1.2', 'gpt-live-1.1', 'gpt-live-1'],
    duplex: true,
    perMinute: 0.05,
    rates: {
      'gpt-live-1.2': { audio: 0.05, video: 0.07, standby: 0.02 },
      'gpt-live-1.1': { audio: 0.05 },
      'gpt-live-1': { audio: 0.05 },
    },
    voice: 'cedar',
    voices: [...VOICES, ...LIVE_VOICES],
    speeds: { min: 1, max: 1 },
    path: () => '/v1/live/sessions',
    opening: (setup) => [
      JSON.stringify({ type: 'session.start', session: live(setup) }),
    ],
    // A browser's own connection: its offer makes a session, which a stream
    // attaches to beside it to hear it and steer it. Its microphone, camera
    // or screen, and the model's voice, go over WebRTC.
    // https://developers.openai.com/api/docs/guides/voice-webrtc
    // https://developers.openai.com/api/docs/guides/voice-server-controls
    webrtc: {
      connect: (setup, sdp) =>
        posted('/v1/live/sessions', {
          session: live(setup),
          transport: { type: 'webrtc', sdp },
        }),
      connected: (body) => {
        let b = body as {
          session?: { id?: string }
          transport?: { sdp?: string }
        }
        return { session: b.session?.id, sdp: b.transport?.sdp }
      },
      attach: (session) =>
        `/v1/live/sessions/${encodeURIComponent(session)}/attach`,
      close: JSON.stringify({ type: 'session.close' }),
    },
    audio: (bytes) =>
      JSON.stringify({
        type: 'session.input_audio.append',
        audio: base64(bytes),
      }),
    reader: () => (data, _, backend) => {
      let e = parsed(data) as Event & {
        delegation?: { id?: string; target?: string }
        event?: {
          type?: string
          item?: {
            type?: string
            call_id?: string
            name?: string
            arguments?: string
          }
          response?: { model?: string; usage?: Used }
        }
      }
      switch (e.type) {
        case 'session.started':
          return [{ ready: true }]
        case 'session.input_transcript.delta':
          return e.delta ? [{ hearing: e.delta, ...timed(e) }] : []
        case 'session.output_transcript.delta':
          return e.delta ? [{ saying: e.delta, ...timed(e) }] : []
        case 'session.output_audio.delta':
          return e.delta ? [{ audio: unbase64(e.delta) }] : []
        // A stream attached beside a browser's connection hears the
        // caller's audio reflected, 24 kHz PCM, and the seconds billed.
        case 'session.input_audio.append':
          return e.audio ? [{ input: unbase64(e.audio) }] : []
        case 'session.usage.updated':
          return e.usage?.seconds ? [{ seconds: e.usage.seconds }] : []
        // Work its backend does is no one's here but its tools'.
        case 'session.delegation.created':
          return e.delegation?.id && e.delegation.target != 'responses'
            ? [{ delegated: e.delegation.id }]
            : []
        // What the backend does, each of its events wrapped in one of these.
        case 'response.event': {
          let n = e.event ?? {}
          if (
            n.type == 'response.output_item.done' &&
            n.item?.type == 'function_call'
          ) {
            return [{
              call: {
                id: n.item.call_id ?? '',
                name: n.item.name ?? '',
                args: n.item.arguments ?? '{}',
              },
            }]
          }
          if (n.type == 'response.completed' && backend) {
            return [{
              spent: backendCost(
                n.response?.model ?? openaiLiveBackend(backend),
                n.response?.usage,
              ),
            }]
          }
          return []
        }
        case 'error':
          return [{ error: String(e.error?.message) }]
      }
      return []
    },
    // What it is asked to say, and a delegation's answer, it says in its
    // own words, as they come. Instructions appended stand for the rest of
    // the session, so asking it that way to say a line now has it say the
    // line again later, and only that.
    answer: (id, output) => appended('commentary', output, id),
    backends: BACKENDS,
    result: (call, output) => [
      JSON.stringify({
        type: 'response.item.create',
        item: { type: 'function_call_output', call_id: call, output },
      }),
      JSON.stringify({ type: 'response.create' }),
    ],
    say: (text) => appended('commentary', text),
    opens: (text) => appended('commentary', greet(text)),
    tell: (text) => appended('thinking', text),
  }],
}

// What a GPT-Live session is set up with, on its stream or a browser's own
// connection.
let live = (setup: Setup) => ({
  model: setup.model,
  // GPT-Live takes no list for what it hears: its instructions say the names.
  instructions: [
    setup.instructions,
    setup.words?.length
      ? `Names that may be said, spelled as written: ${setup.words.join(', ')}.`
      : '',
  ].filter(Boolean).join('\n\n'),
  ...setup.eagerness ? { speech_eagerness: setup.eagerness } : {},
  // Its first words are asked for from the start, and again once the
  // session started (`opens`), as OpenAI has a greeting asked for.
  // https://developers.openai.com/api/docs/guides/live-conversations#greet-before-the-caller-speaks
  ...setup.opens
    ? {
      input: [{
        type: 'message',
        role: 'developer',
        content: [{ type: 'input_text', text: greet(setup.opens) }],
      }],
    }
    : {},
  audio: {
    ...setup.format ? { format: wired(setup.format) } : {},
    output: { voice: setup.voice },
  },
  delegation: setup.backend
    ? {
      type: 'responses',
      responses: {
        model: openaiLiveBackend(setup.backend.model),
        instructions: setup.backend.instructions,
        tools: [
          ...setup.backend.tools.map((t) => ({
            type: 'function',
            ...t,
            strict: false,
          })),
          ...setup.backend.webSearch == false ? [] : [{ type: 'web_search' }],
        ],
        tool_choice: 'auto',
        // One call at a time, each answered before the next.
        parallel_tool_calls: false,
        reasoning: { effort: 'low' },
      },
    }
    : { type: 'client' },
})

// What GPT-Live is asked for as its stream opens.
let greet = (text: string) =>
  `Say exactly this to the caller now, word for word: "${text}" Then pause and listen.`

let posted = (path: string, body?: object) => ({
  path,
  init: {
    method: 'POST',
    ...body
      ? {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
      : {},
  },
})

// A realtime session as a stream is set up with, or a call accepted with,
// which says its own audio format.
let session = (setup: Setup) => ({
  type: 'realtime',
  model: setup.model,
  instructions: setup.instructions,
  output_modalities: ['audio'],
  // The least thought before the first word.
  reasoning: { effort: 'minimal' },
  audio: {
    input: {
      ...setup.format ? { format: wire(setup.format) } : {},
      // The names said on it, which a transcript would mishear.
      transcription: {
        model: 'gpt-live-transcribe',
        // ISO 639-1, as the transcription takes it: `es` of `es-AR`.
        language: (setup.language ?? 'en').split('-')[0].toLowerCase(),
        ...keywords(setup.words),
      },
      // A phone held to the ear. The model says when the caller is done, in
      // about a second when it is sure; unsure, it waits up to 4 s at medium
      // eagerness, and mod.ts `talk` ends the turn sooner and answers it.
      // High eagerness ends a turn at a thinking pause.
      noise_reduction: { type: 'near_field' },
      turn_detection: {
        type: 'semantic_vad',
        eagerness: 'medium',
        create_response: false,
        // The caller talking stops the model only once their words say
        // something (mod.ts `talk`), not at the first sound.
        interrupt_response: false,
      },
    },
    output: {
      ...setup.format ? { format: wire(setup.format) } : {},
      voice: setup.voice,
      ...setup.speed == 1 ? {} : { speed: setup.speed },
    },
  },
  tools: setup.tools.map((t) => ({ type: 'function', ...t })),
  tool_choice: 'auto',
})

// GPT-Live's audio: a call's μ-law, or 16-bit PCM at 16 or 24 kHz.
let wired = (format: Raw) =>
  format.encoding == 'mulaw'
    ? { type: 'audio/pcmu', rate: 8000 }
    : { type: 'audio/pcm', rate: format.rate }

// The most GPT-Live takes in one append is 500 tokens, and a token is at
// least a byte, so a part of at most this many UTF-8 bytes always fits.
let APPENDED = 500

/**
 * `text` appended to what GPT-Live knows, as `kind` (`instructions` it
 * follows, `thinking` it knows without saying, `commentary` it says), about a
 * delegation or the whole session, in parts each of at most `APPENDED`
 * UTF-8 bytes, split between paragraphs, else lines, else words.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { OPENAI } from '@yaks/speech'
 * let live = OPENAI.talk!.find((t) => t.duplex)!
 * equal(live.tell('A.').map((m) => JSON.parse(m)), [{
 *   type: 'session.thinking.append',
 *   delegation_id: null,
 *   content: 'A.',
 * }])
 * let long = ['a'.repeat(400), 'b'.repeat(400)].join('\n\n')
 * equal(live.tell(long).map((m) => JSON.parse(m).content.length), [400, 400])
 * let wide = '界'.repeat(400)
 * equal(live.tell(wide).map((m) => JSON.parse(m).content.length), [166, 166, 68])
 * ```
 */
let appended = (kind: string, text: string, id: string | null = null) =>
  parts(text, APPENDED).map((content) =>
    JSON.stringify({
      type: `session.${kind}.append`,
      delegation_id: id,
      content,
    })
  )

let utf8 = new TextEncoder()

// `text` in parts of at most `most` UTF-8 bytes, split at the widest break
// that fits.
let parts = (text: string, most: number): string[] => {
  let fit = fitting(text, most)
  if (fit == text.length) return [text]
  for (let gap of ['\n\n', '\n', ' ']) {
    let at = text.lastIndexOf(gap, fit)
    if (at > 0) {
      return [text.slice(0, at), ...parts(text.slice(at + gap.length), most)]
    }
  }
  return [text.slice(0, fit), ...parts(text.slice(fit), most)]
}

// How many of `text`'s UTF-16 units fit in `most` UTF-8 bytes, never
// splitting a character.
let fitting = (text: string, most: number) => {
  let bytes = 0, at = 0
  for (let c of text) {
    bytes += utf8.encode(c).length
    if (bytes > most) break
    at += c.length
  }
  return at
}

// The model a `response.done` was answered by, where it says: it reports
// none, so the session's own model prices it.
let modelOf = (e: Event) =>
  String((e.response as { model?: string } | undefined)?.model ?? '')
