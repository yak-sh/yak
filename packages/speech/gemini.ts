// The Gemini API's Live models, which Google Cloud does not serve: Gemini Live
// 1 hears and speaks a turn at a time, over the wording Gemini 3.8 Live has on
// Vertex AI (google.ts `liveTalker`), and Gemini Live Duplex 1 hears and
// speaks at once, over the Live Interactions API alone. The key is an API key
// in a header of its own. Both speak as Fola, the default voice of each; the
// API lists 2,000 more. Prices are its list, 2026-12-28.
// https://aistudio.google.com/docs/pricing
// https://aistudio.google.com/docs/live-api/live-interactions
// https://aistudio.google.com/docs/live-api/duplex
import type { Provider, Said, Setup, Voice } from './mod.ts'
import { base64, unbase64 } from './audio.ts'
import { DELEGATE, greet, HEARS, liveTalker, SAYS } from './google.ts'

let VOICES: Voice[] = [{ id: 'Fola', name: 'Fola', about: '' }]

// What a million tokens of Duplex 1's thinking cost, its audio being billed by
// the minute.
let THINKING = { in: 1.5, cached: 0.075, out: 7.5 }

type Usage = {
  total_audio_seconds?: number
  total_audio_video_seconds?: number
  total_input_tokens?: number
  total_cached_tokens?: number
  total_output_tokens?: number
  total_thought_tokens?: number
}

type Event = {
  event_type?: string
  transcript_id?: string
  source?: string
  transcription_type?: string
  text?: string
  data?: string
  call_id?: string
  usage?: Usage
  interaction?: { usage?: Usage }
  error?: { code?: string | number; message?: string }
}

let parsed = (data: unknown): Event => {
  try {
    return JSON.parse(
      typeof data == 'string'
        ? data
        : new TextDecoder().decode(data as Uint8Array),
    )
  } catch {
    return {}
  }
}

let thought = (u: Usage) => {
  let cached = u.total_cached_tokens ?? 0
  return (((u.total_input_tokens ?? 0) - cached) * THINKING.in +
    cached * THINKING.cached +
    ((u.total_output_tokens ?? 0) + (u.total_thought_tokens ?? 0)) *
      THINKING.out) / 1e6
}

/**
 * What a Live Interactions stream says. A line's words name whose they are
 * only as the line starts, and usage is the session's so far, so each stream
 * has a reader of its own.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { GEMINI } from '@yaks/speech'
 * let duplex = GEMINI.talk![1].reader()
 * let read = (event_type: string, more = {}) =>
 *   duplex(JSON.stringify({ event_type, ...more }), 'gemini-live-duplex-1')
 * equal(read('interaction.created'), [{ ready: true }])
 * read('output.transcript.start', { transcript_id: 'u', source: 'user' })
 * let said = { transcript_id: 'u', text: 'Hi', transcription_type: 'final' }
 * equal(read('output.transcript.delta', said), [{ hearing: 'Hi' }])
 * equal(read('function_call', { call_id: 'c1' }), [{ delegated: 'c1' }])
 * let usage = { total_audio_seconds: 15, total_output_tokens: 1e6 }
 * equal(read('interaction.status_update', { usage }), [{ seconds: 15, spent: 7.5 }])
 * equal(read('interaction.status_update', { usage }), [{ seconds: 15, spent: 0 }])
 * ```
 */
let interacting = () => {
  let sources = new Map<string, string>()
  let spent = 0
  return (data: unknown): Said[] => {
    let e = parsed(data)
    let id = e.transcript_id ?? ''
    switch (e.event_type) {
      case 'interaction.created':
        return [{ ready: true }]
      case 'output.audio.append':
        return e.data ? [{ audio: unbase64(e.data) }] : []
      case 'output.transcript.start':
        sources.set(id, e.source ?? 'model')
        return []
      case 'output.transcript.delta': {
        // Interim words are said again once they are final.
        if (!e.text || e.transcription_type == 'interim') return []
        let source = sources.get(id) ?? e.source
        return [source == 'user' ? { hearing: e.text } : { saying: e.text }]
      }
      case 'output.transcript.stop':
        sources.delete(id)
        return []
      case 'function_call':
        return e.call_id ? [{ delegated: e.call_id }] : []
      case 'interaction.status_update':
      case 'interaction.completed':
      case 'interaction.cancelled': {
        let u = e.usage ?? e.interaction?.usage
        if (!u) return []
        let more = Math.max(0, thought(u) - spent)
        spent += more
        return [{
          seconds: (u.total_audio_seconds ?? 0) +
            (u.total_audio_video_seconds ?? 0),
          spent: more,
        }]
      }
      case 'error':
        return [{ error: String(e.error?.message ?? e.error?.code) }]
    }
    return []
  }
}

let event = (event_type: string, more: object = {}) =>
  JSON.stringify({ event_type, ...more })

// It takes no words once its session is on: its instructions say its greeting
// and the names it may hear.
let created = (setup: Setup) =>
  event('interaction.create', {
    model: setup.model,
    store: false,
    system_instruction: [
      setup.instructions,
      setup.words?.length
        ? `Names that may be said, spelled as written: ${
          setup.words.join(', ')
        }.`
        : '',
      setup.opens ? `As the session begins: ${greet(setup.opens)}` : '',
    ].filter(Boolean).join('\n\n'),
    tools: [{ type: 'function', ...DELEGATE }],
    generation_config: {
      thinking_level: 'low',
      speech_config: [{
        voice: setup.voice,
        ...setup.language ? { language: setup.language } : {},
      }],
      audio_config: { input_stream: `audio/pcm;rate=${HEARS.rate}` },
    },
  })

let result = (call: string, output: string) => [
  event('function_result', {
    call_id: call,
    name: DELEGATE.name,
    is_error: false,
    result: { output },
  }),
]

/** The Gemini API's Live models, on an API key. */
export let GEMINI: Provider = {
  name: 'gemini',
  title: 'Gemini',
  api: 'https://generativelanguage.googleapis.com',
  live: 'wss://generativelanguage.googleapis.com',
  header: 'x-goog-api-key',
  authorization: (key) => key,
  // A browser's socket offers no header: its streams open where sockets do.
  protocols: () => [],
  turns: [],
  talk: [
    liveTalker({
      models: ['gemini-live-1'],
      voice: 'Fola',
      voices: VOICES,
      path:
        '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent',
      named: (model) => `models/${model}`,
      cached: 0.05,
    }),
    {
      models: ['gemini-live-duplex-1'],
      duplex: true,
      perMinute: 0.09,
      voice: 'Fola',
      voices: VOICES,
      speeds: { min: 1, max: 1 },
      wire: { hears: HEARS, says: SAYS },
      path: () => '/v1beta/interactions/live',
      opening: (setup) => [created(setup)],
      audio: (bytes) => event('input.audio.append', { data: base64(bytes) }),
      reader: interacting,
      answer: result,
      result,
      backends: [],
      opens: () => [],
      tell: () => [],
      close: event('interaction.complete'),
    },
  ],
}
