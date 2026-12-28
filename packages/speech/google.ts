// Google, on Vertex AI: Gemini Transcribe 1 hears a recording and tells its
// speakers apart, Gemini Transcribe Live 1 hears a call's turns, Gemini 3.8
// Flash TTS and its Flash-Lite speak, and Gemini 3.8 Live hears and speaks at
// once, taking its own turns. All of them answer in the `us` multi-region,
// the quickest to first audio, in the Google Cloud project of the service
// account whose short-lived token is the key (`placed`): a project is part
// of every path and of a stream's model. Prices are Vertex AI's list from
// 2027-01-01 (until then a promotion halves the voices' audio).
// https://cloud.google.com/model-garden/pricing
// https://docs.cloud.google.com/gemini/platform/models/text-to-speech
// https://docs.cloud.google.com/gemini/platform/models/gemini/transcribe-1
// https://docs.cloud.google.com/gemini/platform/models/live-api
// https://docs.cloud.google.com/gemini/platform/models/gemini/3-8-live
//
// The Gemini API's own Live models (gemini-live-1, gemini-live-duplex-1) are
// in gemini.ts; gemini-live-1 talks in the same wording (`liveTalker`).
import {
  type Cue,
  type Format,
  type Provider,
  type Raw,
  type Said,
  type Setup,
  SpeechError,
  type Talker,
  type Voice,
} from './mod.ts'
import { base64, recoded, unbase64, wav } from './audio.ts'

// The prebuilt voices every model here speaks in, as Google describes each.
let VOICES: Voice[] = ([
  ['Charon', 'masculine, informative'],
  ['Kore', 'feminine, firm'],
  ['Achird', 'masculine, friendly'],
  ['Sulafat', 'feminine, warm'],
  ['Puck', 'masculine, upbeat'],
  ['Aoede', 'feminine, breezy'],
  ['Zephyr', 'feminine, bright'],
  ['Fenrir', 'masculine, excitable'],
  ['Leda', 'feminine, youthful'],
  ['Orus', 'masculine, firm'],
  ['Callirrhoe', 'feminine, easy-going'],
  ['Autonoe', 'feminine, bright'],
  ['Enceladus', 'masculine, breathy'],
  ['Iapetus', 'masculine, clear'],
  ['Umbriel', 'masculine, easy-going'],
  ['Algieba', 'masculine, smooth'],
  ['Despina', 'feminine, smooth'],
  ['Erinome', 'feminine, clear'],
  ['Algenib', 'masculine, gravelly'],
  ['Rasalgethi', 'masculine, informative'],
  ['Laomedeia', 'feminine, upbeat'],
  ['Achernar', 'feminine, soft'],
  ['Alnilam', 'masculine, firm'],
  ['Schedar', 'masculine, even'],
  ['Gacrux', 'feminine, mature'],
  ['Pulcherrima', 'feminine, forward'],
  ['Zubenelgenubi', 'masculine, casual'],
  ['Vindemiatrix', 'feminine, gentle'],
  ['Sadachbia', 'masculine, lively'],
  ['Sadaltager', 'masculine, knowledgeable'],
] as const).map(([id, about]) => ({ id, name: id, about }))

// The multi-region every model here answers in.
let REGION = 'us'
let HOST = `aiplatform.${REGION}.rep.googleapis.com`

// Audio is counted 25 tokens a second.
let TOKENS = 25

// Live's audio: 16-bit PCM heard at 16 kHz and said at 24 kHz.
export let HEARS: Raw = { encoding: 'linear16', rate: 16000 }
export let SAYS: Raw = { encoding: 'linear16', rate: 24000 }

// What a minute of Gemini 3.8 Live costs per million tokens, by modality;
// its thought is text out.
let LIVE = {
  in: { TEXT: 0.75, AUDIO: 3, IMAGE: 1, VIDEO: 1 } as Record<string, number>,
  out: { TEXT: 4.5, AUDIO: 12 } as Record<string, number>,
}

type Count = { modality?: string; tokenCount?: number }
type Usage = {
  promptTokensDetails?: Count[]
  candidatesTokensDetails?: Count[]
  // the Gemini API's name for them
  responseTokensDetails?: Count[]
  cacheTokensDetails?: Count[]
  thoughtsTokenCount?: number
}

let priced = (counts: Count[] = [], rates: Record<string, number>) =>
  counts.reduce(
    (sum, c) => sum + (c.tokenCount ?? 0) * (rates[c.modality ?? ''] ?? 0),
    0,
  )

// What a Live turn cost: the whole session so far is heard again each turn.
// What is cached is among it, at `cached` of the price.
let liveCost = (u: Usage, cached: number) =>
  (priced(u.promptTokensDetails, LIVE.in) -
    priced(u.cacheTokensDetails, LIVE.in) * (1 - cached) +
    priced(u.responseTokensDetails ?? u.candidatesTokensDetails, LIVE.out) +
    (u.thoughtsTokenCount ?? 0) * LIVE.out.TEXT) / 1e6

type Message = {
  setupComplete?: object
  voiceActivity?: { type?: string }
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { data?: string } }[] }
    inputTranscription?: { text?: string }
    interimInputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
    interrupted?: boolean
    turnComplete?: boolean
  }
  toolCall?: {
    functionCalls?: { id?: string; name?: string; args?: object }[]
  }
  usageMetadata?: Usage
  error?: { message?: string }
}

let parsed = (data: unknown): Message => {
  try {
    return JSON.parse(
      typeof data == 'string' ? data : new TextDecoder().decode(
        data instanceof ArrayBuffer ? data : data as Uint8Array,
      ),
    )
  } catch {
    return {}
  }
}

// What the caller hands over: a talking model's tool, which is whoever runs
// the call (`Said.delegated`).
export let DELEGATE = {
  name: 'delegate',
  description:
    'Hand to your backend, the Operator’s own work, what the caller wants done, found, remembered or changed, or a question you cannot answer yourself. It answers in a while; say what it answers in your own voice.',
  parameters: {
    type: 'object',
    properties: {
      request: {
        type: 'string',
        description: 'what they asked, in their words',
      },
    },
  },
}

// What Gemini Live is asked for as its session opens.
export let greet = (text: string) =>
  `Say exactly this to the caller now, word for word: "${text}" Then pause and listen.`

let realtime = (input: object) => JSON.stringify({ realtimeInput: input })

/**
 * What one message from a Gemini Live session means: its audio and the words
 * each side said as they come, a hand-over (`delegate`), a turn that ended,
 * and what it cost. `start` is what Gemini Transcribe Live says too.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { GOOGLE } from '@yaks/speech'
 * let live = GOOGLE.talk![0].reader()
 * let read = (m: object) => live(JSON.stringify(m), 'gemini-3.8-live')
 * equal(read({ setupComplete: {} }), [{ ready: true }])
 * equal(read({ serverContent: { inputTranscription: { text: 'Hi' } } }), [{ hearing: 'Hi' }])
 * equal(read({ toolCall: { functionCalls: [{ id: 'c1', name: 'delegate' }] } }), [{ delegated: 'c1' }])
 * equal(read({ serverContent: { interrupted: true } }), [{ interrupted: true }])
 * equal(read({
 *   serverContent: { turnComplete: true },
 *   usageMetadata: { candidatesTokensDetails: [{ modality: 'AUDIO', tokenCount: 1e6 }] },
 * }), [{ done: true }, { spent: 12 }])
 * ```
 */
let heard = (cached = 1) => (data: unknown): Said[] => {
  let m = parsed(data)
  let said: Said[] = []
  if (m.setupComplete) said.push({ ready: true })
  let c = m.serverContent ?? {}
  if (c.inputTranscription?.text) {
    said.push({ hearing: c.inputTranscription.text })
  }
  for (let part of c.modelTurn?.parts ?? []) {
    if (part.inlineData?.data) {
      said.push({ audio: unbase64(part.inlineData.data) })
    }
  }
  if (c.outputTranscription?.text) {
    said.push({ saying: c.outputTranscription.text })
  }
  if (c.interrupted) said.push({ interrupted: true })
  for (let f of m.toolCall?.functionCalls ?? []) {
    if (f.id) said.push({ delegated: f.id })
  }
  if (c.turnComplete) said.push({ done: true })
  if (m.usageMetadata) said.push({ spent: liveCost(m.usageMetadata, cached) })
  if (m.error) said.push({ error: String(m.error.message) })
  return said
}

/**
 * What one message from a Gemini Transcribe Live stream means: a caller's
 * words so far, the turn they ended, or that they started one.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { GOOGLE } from '@yaks/speech'
 * let read = GOOGLE.turns[0].reader()
 * equal(read('{"voiceActivity":{"type":"ACTIVITY_START"}}'), { start: true })
 * equal(
 *   read('{"serverContent":{"interimInputTranscription":{"text":"Book"}}}'),
 *   { hearing: { text: 'Book' } },
 * )
 * equal(
 *   read('{"serverContent":{"inputTranscription":{"text":" Book it "}}}'),
 *   { ended: [{ speaker: 0, text: 'Book it' }] },
 * )
 * ```
 */
let transcribed = () => (data: unknown): Cue => {
  let m = parsed(data)
  let c = m.serverContent ?? {}
  if (m.setupComplete) return { ready: true }
  if (m.voiceActivity?.type == 'ACTIVITY_START') return { start: true }
  if (c.inputTranscription) {
    return {
      ended: [{ speaker: 0, text: c.inputTranscription.text?.trim() ?? '' }],
    }
  }
  if (c.interimInputTranscription?.text) {
    return { hearing: { text: c.interimInputTranscription.text } }
  }
  if (m.error) return { error: String(m.error.message) }
  return {}
}

// A JSON body whose `data` is the recording as base64, read as it is sent:
// `before` and `after` are the JSON around it.
let inlined = (audio: BodyInit, before: string, after: string): BodyInit => {
  let encode = new TextEncoder()
  let reader = new Response(audio).body!.getReader()
  let left = new Uint8Array(0)
  return new ReadableStream<Uint8Array>({
    start: (out) => out.enqueue(encode.encode(before)),
    pull: async (out) => {
      let next = await reader.read()
      if (next.done) {
        out.enqueue(encode.encode(base64(left) + after))
        return out.close()
      }
      let bytes = new Uint8Array(left.length + next.value.length)
      bytes.set(left)
      bytes.set(next.value, left.length)
      let whole = bytes.length - bytes.length % 3
      left = bytes.slice(whole)
      if (whole) out.enqueue(encode.encode(base64(bytes.subarray(0, whole))))
    },
    cancel: (reason) => reader.cancel(reason),
  })
}

type Transcribed = {
  candidates?: {
    content?: {
      parts?: {
        text?: string
        audioTranscription?: {
          text?: string
          speakerLabel?: string
          words?: { startOffset?: string; endOffset?: string }[]
        }
      }[]
    }
  }[]
  usageMetadata?: Usage
}

// "1.250s" as seconds.
let offset = (s?: string) => s == undefined ? undefined : parseFloat(s)

// The audio a voice is asked for in `format`: what Gemini speaks itself (μ-law
// at 8 kHz, PCM at 24 or 48 kHz), else 24 kHz PCM turned into it.
let asked = (format: Format) =>
  format.encoding == 'mulaw' && format.rate == 8000
    ? { mimeType: 'AUDIO_MULAW', sampleRate: 8000 }
    : format.encoding == 'linear16' && [24000, 48000].includes(format.rate)
    ? { mimeType: 'AUDIO_L16', sampleRate: format.rate }
    : { mimeType: 'AUDIO_L16', sampleRate: 24000 }

// The audio a voice's server-sent events carry, each base64 in its JSON.
let unsent = () => {
  let decode = new TextDecoder(), line = ''
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      let lines = (line + decode.decode(chunk, { stream: true })).split('\n')
      line = lines.pop()!
      for (let l of lines) {
        if (!l.startsWith('data:')) continue
        let e = parsed(l.slice(5)) as Transcribed & {
          error?: { message?: string }
        }
        if (e.error) {
          throw new SpeechError(
            `Google could not speak: ${e.error.message}`,
            502,
          )
        }
        for (let p of e.candidates?.[0]?.content?.parts ?? []) {
          let data = (p as { inlineData?: { data?: string } }).inlineData?.data
          if (data) out.enqueue(unbase64(data))
        }
      }
    },
  })
}

// What changes a stream of raw samples a chunk at a time.
let changing = (change: (bytes: Uint8Array) => Uint8Array) =>
  new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      let bytes = change(chunk)
      if (bytes.length) out.enqueue(bytes)
    },
  })

/** A model that talks over Gemini's Live wording (`BidiGenerateContent`), on
 * Vertex AI or the Gemini API: `named` is a model as its setup names it, and
 * `cached` the share of its price a token heard again from cache costs. It
 * ends its turns itself, so it is a `Duplex` here even where Google calls it
 * turn-based. */
export let liveTalker = (o: {
  models: string[]
  voice: string
  voices: Voice[]
  path: string
  named: (model: string) => string
  cached?: number
}): Talker => ({
  models: o.models,
  duplex: true,
  // Priced by the tokens each turn reports (`spent`), not the minute.
  perMinute: 0,
  voice: o.voice,
  voices: o.voices,
  speeds: { min: 1, max: 1 },
  wire: { hears: HEARS, says: SAYS },
  path: () => o.path,
  opening: (setup: Setup) => [JSON.stringify({
    setup: {
      model: o.named(setup.model),
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: setup.voice } },
        },
      },
      systemInstruction: { parts: [{ text: setup.instructions }] },
      tools: [{ functionDeclarations: [DELEGATE] }],
      inputAudioTranscription: setup.words?.length
        ? { customVocabulary: setup.words }
        : {},
      outputAudioTranscription: {},
      // A session's audio fills its context in about 15 minutes; the
      // oldest of it then gives way.
      contextWindowCompression: { slidingWindow: {} },
    },
  })],
  audio: (bytes) =>
    realtime({ audio: { data: base64(bytes), mimeType: MIME } }),
  reader: () => heard(o.cached),
  answer: (call, output) => [answered(call, output)],
  result: (call, output) => [answered(call, output)],
  backends: [],
  say: (text) => [
    realtime({
      text: `Say this to the caller now, in your own words: ${text}`,
    }),
  ],
  opens: (text) => [realtime({ text: greet(text) })],
  // Words it knows from now on, with no answer asked for.
  tell: (text) => [JSON.stringify({
    clientContent: {
      turns: [{ role: 'user', parts: [{ text }] }],
      turnComplete: false,
    },
  })],
})

/** Google's speech models on Vertex AI in Google Cloud `project`. */
let google = (project: string): Provider => {
  let model = (name: string) => {
    if (!project) {
      throw new SpeechError(
        'Google speaks in a Google Cloud project: place it (`placed`)',
        400,
      )
    }
    return `projects/${project}/locations/${REGION}/publishers/google/models/${name}`
  }
  let json = (body: object) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  let live = '/ws/google.cloud.aiplatform.v1.LlmBidiService/BidiGenerateContent'
  return {
    name: 'google',
    title: 'Google',
    api: `https://${HOST}`,
    live: `wss://${HOST}`,
    authorization: (key) => `Bearer ${key}`,
    // A browser's socket offers no header, and Vertex AI takes the token in
    // no other: its streams open where sockets take headers.
    protocols: () => [],
    placed: google,
    hear: {
      model: 'gemini-transcribe-1',
      // Google's blended price: audio in at $1.25 and words out at $7.50
      // per million tokens.
      perMinute: 0.0032,
      speakers: true,
      // A recording longer than 15 minutes, or a speaker told apart past
      // them, is heard from Cloud Storage, not inline.
      bytes: 15 * 1024 ** 2,
      request: (audio, type, name) => ({
        path: `/v1/${model(name)}:generateContent`,
        init: {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: inlined(
            audio,
            `{"contents":[{"role":"user","parts":[{"inlineData":{"mimeType":${
              JSON.stringify(type)
            },"data":"`,
            `"}}]}],"generationConfig":{"audioTranscriptionConfig":{"diarization":true,"wordTimestamp":true}}}`,
          ),
          duplex: 'half',
        } as RequestInit,
      }),
      read: (said) => {
        let t = said as Transcribed
        let parts = t.candidates?.[0]?.content?.parts ?? []
        let turns = parts.flatMap(({ text, audioTranscription: a }) => {
          let words = a?.text ?? text ?? ''
          if (!words.trim()) return []
          let n = Number(a?.speakerLabel?.match(/\d+/)?.[0] ?? 0)
          let from = offset(a?.words?.[0]?.startOffset)
          let to = offset(a?.words?.at(-1)?.endOffset)
          return [{
            speaker: n,
            text: words.trim(),
            ...from == undefined ? {} : { from },
            ...to == undefined ? {} : { to },
          }]
        })
        let audio = t.usageMetadata?.promptTokensDetails?.find((c) =>
          c.modality == 'AUDIO'
        )?.tokenCount
        return {
          text: turns.map((turn) => turn.text).join(' '),
          turns,
          ...audio ? { seconds: audio / TOKENS } : {},
        }
      },
    },
    turns: [{
      model: 'gemini-transcribe-live-1',
      // Google's blended price: audio in at $2.50 and words out at $15 per
      // million tokens, partial words free.
      perMinute: 0.0064,
      speakers: false,
      wire: HEARS,
      // Audio sent before the session is set up can be dropped.
      held: true,
      path: () => live,
      opening: (_, name, words) => [JSON.stringify({
        setup: {
          model: model(name),
          generationConfig: { responseModalities: ['TEXT'] },
          inputAudioTranscription: {
            languageCodes: ['en-US'],
            ...words?.length ? { customVocabulary: words } : {},
          },
          // A turn ends after this much quiet: its default is near a second.
          realtimeInputConfig: {
            automaticActivityDetection: { silenceDurationMs: SILENCE },
          },
        },
      })],
      audio: (bytes) =>
        realtime({ audio: { data: base64(bytes), mimeType: MIME } }),
      reader: transcribed,
    }],
    speak: {
      voice: 'Charon',
      voices: VOICES,
      // It takes no speed: its pace is asked for in words, if at all.
      speeds: { min: 1, max: 1 },
      // Audio out at $12 (Flash-Lite) and $18 (Flash) per million tokens,
      // 1,500 a minute, in which about 1,150 characters are said; text in
      // at $1. Flash-Lite's first sound came in about 0.36 s from yaks.app's
      // box, Flash's in about 0.6 s (2026-12-16).
      models: [
        { model: 'gemini-3.8-flash-lite-tts', perThousand: 0.016 },
        { model: 'gemini-3.8-flash-tts', perThousand: 0.024 },
      ],
      request: (text, voice, format, _, name) => ({
        path: `/v1/${model(name)}:streamGenerateContent?alt=sse`,
        init: json({
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { voice } },
            responseFormat: [{ audio: asked(format) }],
          },
        }),
      }),
      // An MP3 asked for comes as a WAV of its 24 kHz PCM; raw samples Gemini
      // does not speak are turned into the format asked for.
      audio: (format) => {
        let events = unsent()
        let a = asked(format)
        let spoken: Raw = a.mimeType == 'AUDIO_MULAW'
          ? { encoding: 'mulaw', rate: 8000 }
          : { encoding: 'linear16', rate: a.sampleRate }
        return {
          writable: events.writable,
          readable: events.readable.pipeThrough(
            format.encoding == 'mp3'
              ? wav(24000)
              : changing(recoded(spoken, format)),
          ),
        }
      },
      media: (format) => format.encoding == 'mp3' ? 'audio/wav' : undefined,
    },
    talk: [
      liveTalker({
        models: ['gemini-3.8-live'],
        voice: 'Charon',
        voices: VOICES,
        path: live,
        named: model,
      }),
    ],
  }
}

// The quiet that ends a caller's turn on Gemini Transcribe Live, in ms.
let SILENCE = 400

// The caller's audio as Live hears it.
let MIME = `audio/pcm;rate=${HEARS.rate}`

// A hand-over's answer, which it says when it is next quiet.
let answered = (call: string, output: string) =>
  JSON.stringify({
    toolResponse: {
      functionResponses: [{
        id: call,
        name: DELEGATE.name,
        response: { output },
      }],
    },
  })

/** Google's speech models on Vertex AI, placed in a project once its key's
 * service account says which (`placed`). */
export let GOOGLE: Provider = google('')
