// ElevenLabs: v4 speaks unless another of its models is asked for (v4 Turbo,
// Flash v2.5 and v3 Conversational, quicker and half the price; Multilingual
// v2), Scribe v3 hears a recording and Scribe v3 Live a stream, each telling
// its speakers apart, and an account keeps voices of its own: the premade
// ones, voices designed from a description, and voices cloned from recordings.
// It has no model here that hears a call or talks. The key goes in its own
// header, `xi-api-key`. Prices are its API pay-as-you-go list, 2026-12-28:
// $0.08 per thousand characters spoken by v4 and Multilingual v2, $0.04 by the
// others, $0.20 an hour heard by Scribe v3 and $0.22 by Scribe v3 Live.
// https://elevenlabs.io/docs/api-reference/speech-to-text/v-1-speech-to-text-realtime
// https://elevenlabs.io/docs/overview/models
// https://elevenlabs.io/docs/api-reference/text-to-speech/convert
// https://elevenlabs.io/docs/api-reference/speech-to-text/convert
// https://elevenlabs.io/docs/api-reference/voices/search
// https://elevenlabs.io/docs/api-reference/text-to-voice/design
// https://elevenlabs.io/docs/api-reference/text-to-voice/create
// https://elevenlabs.io/docs/api-reference/voices/ivc/create
// https://elevenlabs.io/pricing/api
import {
  audioForm,
  type Cue,
  type Format,
  type Provider,
  type Turn,
  type Voice,
} from './mod.ts'
import { base64, unbase64 } from './audio.ts'
import { query } from './query.ts'

// The output format a request names: an MP3, μ-law at 8 kHz, or raw 16-bit
// PCM at a rate it speaks.
let output = (format: Format) =>
  format.encoding == 'mp3'
    ? 'mp3_44100_128'
    : format.encoding == 'mulaw'
    ? `ulaw_${format.rate}`
    : `pcm_${format.rate}`

type Listed = {
  voice_id: string
  name?: string
  category?: string | null
  description?: string | null
  labels?: Record<string, string> | null
  preview_url?: string | null
}

/**
 * A voice as the account lists it: its id, its name, how it sounds (its
 * description, else its labels), and the sample it plays.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ELEVENLABS } from '@yaks/speech'
 * equal(
 *   ELEVENLABS.voices!.read({
 *     voices: [{
 *       voice_id: 'v1',
 *       name: 'Ada',
 *       category: 'cloned',
 *       labels: { accent: 'british', gender: 'female' },
 *       preview_url: 'https://x/ada.mp3',
 *     }],
 *     has_more: true,
 *     next_page_token: 'p2',
 *   }),
 *   {
 *     voices: [{
 *       id: 'v1',
 *       name: 'Ada',
 *       about: 'british, female',
 *       sample: 'https://x/ada.mp3',
 *       custom: true,
 *     }],
 *     next: 'p2',
 *   },
 * )
 * ```
 */
let voiceOf = (v: Listed): Voice => ({
  id: v.voice_id,
  name: v.name ?? v.voice_id,
  about: v.description?.trim() ||
    Object.values(v.labels ?? {}).join(', '),
  ...v.preview_url ? { sample: v.preview_url } : {},
  ...v.category && v.category != 'premade' ? { custom: true } : {},
})

type Word = {
  text: string
  type?: string
  start?: number
  end?: number
  speaker_id?: string | null
}

// Scribe's words in a row, a turn each time the speaker changes; spacing
// joins words, and sounds such as (laughter) are left out.
let turnsOf = (words: Word[]): Turn[] =>
  words.reduce((turns: Turn[], w) => {
    if (w.type == 'audio_event') return turns
    let speaker = Number(w.speaker_id?.match(/\d+$/)?.[0] ?? 0)
    let last = turns.at(-1)
    if (w.type == 'spacing') {
      if (last) last.text += w.text
      return turns
    }
    if (last?.speaker == speaker) {
      last.text += w.text
      if (w.end != null) last.to = w.end
    } else {
      turns.push({
        speaker,
        text: w.text,
        ...w.start == null ? {} : { from: w.start },
        ...w.end == null ? {} : { to: w.end },
      })
    }
    return turns
  }, []).map((t) => ({ ...t, text: t.text.trim() }))

type Live = {
  message_type?: string
  text?: string
  words?: Word[]
  from_speaker_id?: string
  to_speaker_id?: string
  error?: string
}

// Answers to one commit, with the stream still open.
let PASSING = ['commit_throttled', 'insufficient_audio_activity']

/**
 * What reads one Scribe v3 Live stream: a committed stretch is told once its
 * speakers are known, a turn for each. Two speakers found to be one are one
 * from then on, and words of nobody known are the last speaker's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ELEVENLABS } from '@yaks/speech'
 * let read = ELEVENLABS.turns[0].reader()
 * let said = (text: string, speaker_id: string | null, start: number) =>
 *   JSON.stringify({
 *     message_type: 'diarized_transcript',
 *     text,
 *     words: [{ text, type: 'word', speaker_id, start, end: start + 1 }],
 *   })
 * equal(read('{"message_type":"committed_transcript","text":"Hi."}'), {})
 * equal(read(said('Hi.', 'speaker_1', 0)), {
 *   ended: [{ speaker: 1, text: 'Hi.', from: 0, to: 1 }],
 * })
 * read(JSON.stringify({
 *   message_type: 'speakers_merged',
 *   from_speaker_id: 'speaker_2',
 *   to_speaker_id: 'speaker_1',
 * }))
 * equal(read(said('Yes.', 'speaker_2', 2)).ended![0].speaker, 1)
 * equal(read(said('So.', null, 4)).ended![0].speaker, 1)
 * equal(read('{"message_type":"quota_exceeded","error":"None left"}'), {
 *   error: 'quota_exceeded: None left',
 * })
 * ```
 */
let listening = () => {
  let merged = new Map<string, string>()
  let last: string | undefined
  let who = (id?: string | null) => last = id ? merged.get(id) ?? id : last
  return (data: unknown): Cue => {
    let m: Live
    try {
      m = JSON.parse(String(data))
    } catch {
      return {}
    }
    let { message_type: type, from_speaker_id: from, to_speaker_id: to } = m
    if (type == 'session_started') return { ready: true }
    if (type == 'speakers_merged' && from && to) {
      for (let [id, now] of merged) if (now == from) merged.set(id, to)
      merged.set(from, to)
      if (last == from) last = to
      return {}
    }
    if (type == 'partial_transcript') return { hearing: { text: m.text ?? '' } }
    if (type == 'diarized_transcript') {
      return {
        ended: turnsOf(
          (m.words ?? []).map((w) => ({ ...w, speaker_id: who(w.speaker_id) })),
        ),
      }
    }
    return m.error && !PASSING.includes(type ?? '')
      ? { error: `${type}: ${m.error}` }
      : {}
  }
}

let chunk = (bytes: Uint8Array, commit = false) =>
  JSON.stringify({
    message_type: 'input_audio_chunk',
    audio_base_64: base64(bytes),
    commit,
    sample_rate: HEARS.rate,
  })
let HEARS = { encoding: 'linear16', rate: 16_000 } as const

// Premade voices every account has, as it lists them (GET /v1/voices).
let PREMADE: Voice[] = [
  ['JBFqnCBsd6RMkjVDRZzb', 'George', 'warm, captivating storyteller; British'],
  ['onwK4e9ZLuTAKqWW03F9', 'Daniel', 'steady broadcaster; British'],
  ['Xb7hH8MSUJpSbSDYk0k2', 'Alice', 'clear, engaging educator; British'],
  ['pFZP5JQG7iQjIQuC4Bku', 'Lily', 'velvety actress; British'],
  ['EXAVITQu4vr4xnSDxMaL', 'Sarah', 'mature, reassuring, confident; American'],
  ['CwhRBWXzGAHq8TQ4Fs17', 'Roger', 'laid-back, casual, resonant; American'],
  ['nPczCjzI2devNBz1zQrb', 'Brian', 'deep, resonant, comforting; American'],
  ['XrExE9yKIg1WjnnlVkGX', 'Matilda', 'knowledgeable, professional; American'],
  ['cjVigY5qzO86Huf0OWal', 'Eric', 'smooth, trustworthy; American'],
  ['SAz9YHcvj6GT2YYXdXww', 'River', 'relaxed, neutral, informative; American'],
  ['N2lVS1w4EtoT3dr4eOWO', 'Callum', 'husky trickster; American'],
  ['IKne3meq5aSn9XLyUdCD', 'Charlie', 'deep, confident, energetic; Australian'],
  ['pqHfZKP75CvOlQylNhV4', 'Bill', 'wise, mature, balanced; American'],
].map(([id, name, about]) => ({ id, name, about }))

// Voices of its library an account speaks in by id, as it does the premade.
// https://elevenlabs.io/voices/sd63ZkbzEI8aQTTWX7VK
let LIBRARY: Voice[] = [{
  id: 'sd63ZkbzEI8aQTTWX7VK',
  name: 'Jon',
  about: 'rich, expressive, natural and conversational; American',
}]

export let ELEVENLABS: Provider = {
  name: 'elevenlabs',
  title: 'ElevenLabs',
  api: 'https://api.elevenlabs.io',
  live: 'wss://api.elevenlabs.io',
  header: 'xi-api-key',
  authorization: (key) => key,
  protocols: () => [],
  hear: {
    model: 'scribe_v3',
    perMinute: 0.20 / 60,
    speakers: true,
    // Its limit is 5 GB, sent whole in a form.
    bytes: 5 * 1024 ** 3,
    request: (audio, type, model) => ({
      path: '/v1/speech-to-text',
      init: audioForm(
        {
          model_id: model,
          diarize: 'true',
          tag_audio_events: 'false',
        },
        audio,
        type,
      ),
    }),
    read: (said) => {
      let { text, words, audio_duration_secs } = said as {
        text?: string
        words?: Word[]
        audio_duration_secs?: number
      }
      return {
        text: text ?? '',
        seconds: audio_duration_secs ??
          words?.findLast((w) => w.end != null)?.end,
        ...words?.length ? { turns: turnsOf(words) } : {},
      }
    },
  },
  turns: [{
    model: 'scribe_v3_live',
    perMinute: 0.22 / 60,
    speakers: true,
    wire: HEARS,
    // It takes up to a second of audio at a time.
    most: HEARS.rate * 2,
    path: (_, model) =>
      `/v1/speech-to-text/realtime?${
        query({
          model_id: model,
          audio_format: `pcm_${HEARS.rate}`,
          commit_strategy: 'vad',
          vad_silence_threshold_secs: 1,
          diarize: 'true',
        })
      }`,
    opening: () => [],
    audio: (bytes) => chunk(bytes),
    reader: listening,
    closing: chunk(new Uint8Array(), true),
    // It leaves the stream open after its last words.
    quiet: 3000,
  }],
  speak: {
    voice: PREMADE[0].id,
    voices: [...PREMADE, ...LIBRARY],
    // https://elevenlabs.io/docs/api-reference/text-to-speech/convert
    // (voice_settings.speed)
    speeds: { min: 0.7, max: 1.2 },
    models: [
      { model: 'eleven_v4', perThousand: 0.08 },
      { model: 'eleven_multilingual_v2', perThousand: 0.08 },
      { model: 'eleven_flash_v2_5', perThousand: 0.04 },
      { model: 'eleven_v4_turbo', perThousand: 0.04 },
      { model: 'eleven_v3_conversational', perThousand: 0.04 },
    ],
    request: (text, voice, format, speed, model) => ({
      path: `/v1/text-to-speech/${encodeURIComponent(voice)}?${
        query({ output_format: output(format) })
      }`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text,
          model_id: model,
          ...speed == 1 ? {} : { voice_settings: { speed } },
        }),
      },
    }),
  },
  voices: {
    request: (page) => ({
      path: `/v2/voices?${
        query({
          page_size: 100,
          include_total_count: 'false',
          next_page_token: page,
        })
      }`,
      init: {},
    }),
    read: (said) => {
      let { voices, has_more, next_page_token } = said as {
        voices?: Listed[]
        has_more?: boolean
        next_page_token?: string | null
      }
      return {
        voices: (voices ?? []).map(voiceOf),
        ...has_more && next_page_token ? { next: next_page_token } : {},
      }
    },
  },
  make: {
    design: (description, text) => ({
      path: '/v1/text-to-voice/design?output_format=mp3_44100_128',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          voice_description: description,
          ...text ? { text } : { auto_generate_text: true },
        }),
      },
    }),
    designs: (said) =>
      ((said as {
        previews?: {
          generated_voice_id: string
          audio_base_64: string
          media_type?: string
          duration_secs?: number
        }[]
      }).previews ?? []).map((p) => ({
        id: p.generated_voice_id,
        audio: unbase64(p.audio_base_64),
        type: p.media_type ?? 'audio/mpeg',
        seconds: p.duration_secs ?? 0,
      })),
    keep: (design, name, description) => ({
      path: '/v1/text-to-voice',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          voice_name: name,
          voice_description: description,
          generated_voice_id: design,
        }),
      },
    }),
    clone: (name, samples, description) => {
      let form = new FormData()
      form.set('name', name)
      if (description) form.set('description', description)
      samples.forEach((s, n) => form.append('files', s, `sample-${n + 1}`))
      return { path: '/v1/voices/add', init: { method: 'POST', body: form } }
    },
    made: (said) => String((said as { voice_id?: string }).voice_id ?? ''),
  },
}
