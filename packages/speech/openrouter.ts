// OpenRouter: Microsoft's MAI-Transcribe 2.5 hears a recording and tells its
// speakers apart. It hears no stream, and speaks and talks through none of
// this package's models. The price is OpenRouter's listing, 2026-12-06:
// $0.10 an hour heard.
// https://openrouter.ai/microsoft/mai-transcribe-2.5
// https://openrouter.ai/docs/guides/overview/multimodal/stt
import { audioForm, type Provider, type Turn } from './mod.ts'

type Segment = { text?: string; start?: number; end?: number; speaker?: number }

// Its segments as turns: each is one speaker's phrase.
let turnsOf = (segments: Segment[]): Turn[] =>
  segments.flatMap((s) => {
    let text = s.text?.trim()
    return text
      ? [{
        speaker: s.speaker ?? 0,
        text,
        ...s.start == null ? {} : { from: s.start },
        ...s.end == null ? {} : { to: s.end },
      }]
      : []
  })

/**
 * OpenRouter, which hears a recording through MAI-Transcribe 2.5: its
 * segments are turns, each one speaker's phrase.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { OPENROUTER } from '@yaks/speech'
 * equal(OPENROUTER.hear!.read({
 *   text: 'Hello there. Hi.',
 *   duration: 3.1,
 *   segments: [
 *     { start: 0, end: 1.2, text: ' Hello there.', speaker: 0 },
 *     { start: 1.5, end: 3.1, text: 'Hi.', speaker: 1 },
 *   ],
 * }), {
 *   text: 'Hello there. Hi.',
 *   seconds: 3.1,
 *   turns: [
 *     { speaker: 0, text: 'Hello there.', from: 0, to: 1.2 },
 *     { speaker: 1, text: 'Hi.', from: 1.5, to: 3.1 },
 *   ],
 * })
 * ```
 */
export let OPENROUTER: Provider = {
  name: 'openrouter',
  title: 'OpenRouter',
  api: 'https://openrouter.ai/api',
  live: 'wss://openrouter.ai/api',
  authorization: (key) => `Bearer ${key}`,
  protocols: () => [],
  hear: {
    model: 'microsoft/mai-transcribe-2.5',
    perMinute: 0.10 / 60,
    speakers: true,
    // Its transcriptions take OpenAI's form, and the same 25 MB.
    bytes: 25 * 1024 ** 2,
    request: (audio, type, model) => ({
      path: '/v1/audio/transcriptions',
      init: audioForm(
        { model, response_format: 'verbose_json', diarize: 'true' },
        audio,
        type,
      ),
    }),
    read: (said) => {
      let { text, duration, segments, usage } = said as {
        text?: string
        duration?: number
        segments?: Segment[]
        usage?: { seconds?: number }
      }
      let turns = turnsOf(segments ?? [])
      return {
        text: text ?? '',
        seconds: usage?.seconds ?? duration,
        ...turns.length ? { turns } : {},
      }
    },
  },
  turns: [],
}
