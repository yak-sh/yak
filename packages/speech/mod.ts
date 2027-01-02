// Speech to text, text to speech, and speech to speech. A provider is data:
// where it answers, which models hear and speak, what each costs, and how its
// requests and streams are worded, all in its own entry (deepgram.ts,
// openai.ts, elevenlabs.ts, openrouter.ts, google.ts). One implementation
// here calls any provider described so; the key is an argument, and nothing
// here reads the environment.

export { DEEPGRAM } from './deepgram.ts'
export { ELEVENLABS } from './elevenlabs.ts'
export { SpeechError } from './error.ts'
export { GEMINI } from './gemini.ts'
export { GOOGLE } from './google.ts'
export { OPENAI, openaiLiveBackend } from './openai.ts'
export { OPENROUTER } from './openrouter.ts'
export {
  base64,
  linearOf,
  mulawed,
  mulawOf,
  muted,
  recoded,
  sounds,
  trimmed,
  unbase64,
  wav,
} from './audio.ts'
export { query } from './query.ts'
export {
  byLanguage,
  byLanguageTag,
  inLanguage,
  inTheirLanguage,
  speaksIn,
} from './voices.ts'
export { type Speech, speechFrom } from './speech-from.ts'
import { SpeechError } from './error.ts'
import { message } from '@yaks/model'
import { AttemptFailure, call, CallFailed, type Observe } from '@yaks/outside'
import { anySignal, type Clock, system } from '@yaks/fp'
import { muted, recoded, sounds, trimmed } from './audio.ts'

/** How audio is encoded: an MP3, or raw samples at a rate (`mulaw` is the
 * telephone's 8 kHz μ-law; `linear16` is 16-bit PCM). */
export type Format =
  | { encoding: 'mp3' }
  | { encoding: 'mulaw' | 'linear16'; rate: number }

/** Raw samples at a rate, as a call streams them. */
export type Raw = Extract<Format, { rate: number }>

/** A voice a provider speaks in: the `id` a request names, what a person
 * calls it, how it sounds, and where a sample of it plays. A provider marks
 * a voice `custom` when it was made or added to the account's library. */
export type Voice = {
  id: string
  name: string
  /** how its provider describes it, in its own words; empty where it says
   * nothing */
  about: string
  /** the language it speaks, a BCP 47 tag (`es-AR`), where its provider
   * says; its sample says its line in it */
  language?: string
  /** how it sounds, in words we wrote: what an audio model said of it,
   * hearing its sample */
  sounds?: string
  sample?: string
  custom?: true
}

/** A voice designed from a description, not yet kept: the id `keep` takes,
 * and a sample of it. */
export type Design = {
  id: string
  audio: Uint8Array
  type: string
  seconds: number
}

/** The speeds a provider speaks at, as multiples of its own pace. */
export type Speeds = { min: number; max: number }

/** `speed` as near as `speeds` allows.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(paced({ min: 0.7, max: 1.5 }, 1.3), 1.3)
 * equal(paced({ min: 0.25, max: 1.5 }, 2), 1.5)
 * ```
 */
export let paced = ({ min, max }: Speeds, speed = 1): number =>
  Math.min(max, Math.max(min, speed))

/** A spoken line as prose. Apply after assembling transcript fragments,
 * which can split words and directions as well as sentences. A model that
 * settles a sentence late sends its full stop or comma with the next words
 * (`it`, ` .It's`), so each goes back to the word before it; one that opens
 * a line belongs to words of another. A name such as .NET or .env stays.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(spokenProse(" report it .It's not moving ,just"), "report it. It's not moving, just")
 * equal(spokenProse(' .Meter'), 'Meter')
 * equal(spokenProse('It runs on .NET and reads .env'), 'It runs on .NET and reads .env')
 * ```
 */
export let spokenProse = (text: string): string =>
  text.replace(
    /(?:[ \t]*\[[^[\]\r\n]+\])+[ \t]*([,.;:!?])?/g,
    (_, punctuation) => punctuation ?? ' ',
  ).replace(/^\s*(?:,|\.(?=\s|\p{Lu}(?!\p{Lu})))\s*/u, '')
    .replace(/[ \t]+,[ \t]*/g, ', ')
    .replace(/[ \t]+\.(?:[ \t]+|$|(?=\p{Lu}(?!\p{Lu})))/gu, '. ')
    .replace(/((?:[\p{L}\p{N}]{2}\.|[!?])["”’]?)(?=\p{Lu})/gu, '$1 ').trim()

/** A spoken line with its addresses written as addresses. A transcript says
 * how a name sounded ("yaks dot app"), so each of `words` with a dot in it is
 * written as given, and any name said before it with a dot joins it. Apply to
 * a whole line, as `spokenProse` is.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { written } from '@yaks/speech'
 * equal(written('Ask Yaks dot app.', ['yaks.app']), 'Ask yaks.app.')
 * equal(written('At jeff dot yaks dot app', ['yaks.app']), 'At jeff.yaks.app')
 * equal(written('A dot appears', ['yaks.app']), 'A dot appears')
 * ```
 */
export let written = (text: string, words: readonly string[]): string =>
  words.filter((w) => /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u.test(w))
    .toSorted((a, b) => b.length - a.length)
    .reduce((line, word) => {
      let said = word.split('.').join(' dot ')
      return line.replace(
        new RegExp(
          `(?<![\\p{L}\\p{N}-])(?:[\\p{L}\\p{N}-]+ dot )*${said}(?![\\p{L}\\p{N}-])`,
          'giu',
        ),
        (heard) =>
          heard.slice(0, -said.length).replace(/ dot /gi, '.').toLowerCase() +
          word,
      )
    }, text)

/** A request as a provider words it: the path under its API, and the rest. */
export type Asked = { path: string; init: RequestInit }

/** A multipart request with an audio file, including recordings read as a stream. */
export let audioForm = (
  fields: Record<string, string>,
  audio: BodyInit,
  type: string,
): RequestInit => {
  if (!(audio instanceof ReadableStream)) {
    let body = new FormData()
    for (let [name, value] of Object.entries(fields)) body.set(name, value)
    body.set('file', new Blob([audio as BlobPart], { type }), 'audio')
    return { method: 'POST', body }
  }
  let boundary = crypto.randomUUID()
  let encode = new TextEncoder()
  let parts = Object.entries(fields).map(([name, value]) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
  ).join('')
  let media = new Blob([], { type }).type || 'application/octet-stream'
  let header = parts + `--${boundary}\r\n` +
    'Content-Disposition: form-data; name="file"; filename="audio"\r\n' +
    `Content-Type: ${media}\r\n\r\n`
  let reader = audio.getReader()
  let body = new ReadableStream<Uint8Array>({
    start: (out) => out.enqueue(encode.encode(header)),
    pull: async (out) => {
      let next = await reader.read()
      if (!next.done) out.enqueue(next.value)
      else {
        out.enqueue(encode.encode(`\r\n--${boundary}--\r\n`))
        out.close()
      }
    },
    cancel: (reason) => reader.cancel(reason),
  })
  return {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body,
  }
}

/** A provider's HTTP API, its base and key already given. */
export type Ask = (path: string, init?: RequestInit) => Promise<Response>

/** A turn heard: what one speaker said, and when. `speaker` numbers the
 * voices a provider tells apart from 0, and is 0 throughout where it tells
 * none apart (its `speakers`); `from` and `to` are seconds into the audio,
 * where the provider says. */
export type Turn = {
  speaker: number
  text: string
  from?: number
  to?: number
  key?: string
}

/** What one message on a turns stream means: the speaker started a turn,
 * turns ended (`ended`, in order), the stream is set up and takes audio
 * (`ready`, where it is `held`), or the stream failed. */
export type Cue = {
  ready?: true
  start?: true
  hearing?: { text: string; key?: string }
  ended?: Turn[]
  error?: string
}

/** What one message on a talk stream means. */
export type Said = {
  /** the caller started talking */
  start?: true
  /** the caller stopped talking, and the model is about to answer */
  stopped?: true
  /** what the caller said, once heard: nothing, when no words were */
  heard?: string
  /** the next of the caller's words, heard as they talk */
  hearing?: string
  /** the provider's identity for the input utterance */
  key?: string
  /** audio the model speaks, in the stream's format */
  audio?: Uint8Array
  /** what the model said, once said */
  said?: string
  /** the part of a response the `audio` or the words `said` belong to, by
   * its id, where a response has parts */
  of?: string
  /** the model began a part it says before its answer, by its id: a word
   * while it works, or its answer rehearsed */
  aside?: string
  /** the next of the model's words, said as it speaks */
  saying?: string
  /** the stream takes what is sent after its opening from now on, held
   * until then */
  ready?: true
  /** the model hands work to whoever runs the call, by this id: what the
   * caller asked is in their words so far */
  delegated?: string
  /** the model asks for a tool */
  call?: { id: string; name: string; args: string }
  /** what the turn just finished cost, in dollars */
  spent?: number
  /** the model's audio began playing to the caller, on a call its own line
   * carries */
  plays?: true
  /** the model stopped where the caller talked over it: what it said that
   * is still to play should stop */
  interrupted?: true
  /** the model began a response: no other may be asked for until it is done */
  begun?: true
  /** the model's response ended */
  done?: true
  /** the response last asked for was refused, one being under way: ask
   * again once it is done */
  busy?: true
  /** the caller's audio as the provider heard it, reflected to a stream
   * beside a connection the caller's own browser carries (`Talks.session`) */
  input?: Uint8Array
  /** the seconds of the session the provider has billed so far */
  seconds?: number
  /** where the words `hearing` or `saying` brought fall on the stream's
   * timeline, in milliseconds from its start, where the provider says */
  at?: { start: number; end: number }
  error?: string
}

/** One piece of a line's transcript as the provider sent it, never merged:
 * its words, and where they fall on the stream's timeline, in milliseconds
 * from its start, where the provider says. A later display regroups a
 * line's pieces from these. */
export type Fragment = { text: string; start?: number; end?: number }

// The milliseconds a speaker is quiet before what they say next is another
// turn. A line ends sooner, at a breath or as work is handed over.
let TURN = 2000

/** Whether a speaker's line `next` goes on with the turn their line `last`
 * was in, by where their pieces fall on the call's timeline. What the other
 * side says meanwhile ends no turn: on a duplex call both talk at once.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let last = [{ text: 'used to', start: 80400, end: 81000 }]
 * equal(goesOn(last, [{ text: ' Meter', start: 82600, end: 83000 }]), true)
 * equal(goesOn(last, [{ text: ' Okay', start: 99200, end: 99600 }]), false)
 * equal(goesOn([{ text: 'Hi' }], [{ text: ' there' }]), false)
 * ```
 */
export let goesOn = (last: Fragment[], next: Fragment[]): boolean => {
  let from = last[0]?.start, end = last.at(-1)?.end, start = next[0]?.start
  return from != null && end != null && start != null && start >= from &&
    start - end <= TURN
}

/** How readily a duplex model starts a reply at a pause: `low` gives the
 * caller more time, `high` answers sooner. */
export type Eagerness = 'low' | 'medium' | 'high'

/** What a talk stream is set up with. */
export type Setup = {
  model: string
  voice: string
  /** none on a call the provider's own line carries, which says its own */
  format?: Raw
  /** how fast it speaks, within the talking model's `speeds` */
  speed: number
  instructions: string
  tools: { name: string; description: string; parameters: object }[]
  /** what it is asked for as the stream opens (`Talking.opens`) */
  opens?: string
  /** words its hearing should expect, such as the names it is called by */
  words?: string[]
  /** the language the caller speaks, a BCP 47 tag: its hearing expects it
   * where the model's transcription is told one, English otherwise */
  language?: string
  /** a larger model a duplex model hands its work to on the provider's
   * side, one of its `backends`, told `instructions` and calling `tools`
   * through `told.call`; without one, the work goes to whoever runs the
   * call (`told.delegate`) */
  backend?: Backend
  /** how readily a duplex model replies at a pause, its provider's default
   * where none is given */
  eagerness?: Eagerness
}

/** A larger model a duplex model hands its work to on the provider's side. */
export type Backend = {
  model: string
  instructions: string
  tools: Setup['tools']
  /** Whether the provider may search without going through the client. */
  webSearch?: boolean
}

/** A speech provider as data. */
export type Provider = {
  name: string
  /** what a person calls it */
  title: string
  /** the HTTP API's base */
  api: string
  /** the streaming API's base */
  live: string
  /** the header a request carries its key in, `authorization` unless
   * named */
  header?: string
  /** that header's value for a key */
  authorization: (key: string) => string
  /** where it is asked in a place of the account's own, such as a Google
   * Cloud project: the provider asked there. Its key is then made from the
   * account's credential, a short-lived token, by whoever holds it, who
   * learns the place as it does */
  placed?: (place: string) => Provider
  /** the WebSocket subprotocols a browser offers a key under */
  protocols: (key: string) => string[]
  /** a recording heard whole, priced by the minute of audio; absent where
   * the provider hears none */
  hear?: {
    model: string
    perMinute: number
    /** whether it tells one speaker from another */
    speakers: boolean
    /** the largest recording it hears, in bytes */
    bytes: number
    request: (audio: BodyInit, type: string, model: string) => Asked
    /** the words in its answer, the seconds heard and its turns, where it
     * says */
    read: (said: unknown) => { text: string; seconds?: number; turns?: Turn[] }
  }
  /** the models that hear audio as it streams, the first unless another
   * is asked for (`streamOf`) */
  turns: Stream[]
  /** text spoken in `voice` unless another of `voices` is asked for, by
   * the first of `models` unless another is (`speakerOf`); absent where
   * the provider only hears */
  speak?: {
    voice: string
    voices: Voice[]
    speeds: Speeds
    models: Speaker[]
    /** a request answered with the audio; `speed` is within `speeds`,
     * `model` one of `models` */
    request?: (...asked: Line) => Asked
    /** or a stream the audio comes over, where the provider speaks only
     * on one */
    stream?: {
      path: (model: string) => string
      /** what is sent as it opens, asking for the line */
      opening: (...asked: Line) => string[]
      /** what one of its messages means */
      read: (
        data: unknown,
      ) => { audio?: Uint8Array; done?: true; error?: string }
    }
    /** what turns its audio into `format`, when it does not speak it */
    audio?: (
      format: Format,
    ) => ReadableWritablePair<Uint8Array, Uint8Array> | undefined
    /** the media type its audio comes as, where not `format`'s own */
    media?: (format: Format) => string | undefined
  }
  /** the models that hear and speak in one stream, answering as they go */
  talk?: Talker[]
  /** the account's credit left, in dollars, where the provider says */
  balance?: (ask: Ask) => Promise<number>
  /** the voices the key's account speaks in, where it keeps its own: a
   * page of them, and the next page's token while there are more */
  voices?: {
    request: (page?: string) => Asked
    read: (said: unknown) => { voices: Voice[]; next?: string }
  }
  /** making voices of the account's own, where the provider does */
  make?: {
    /** voices designed from a description, each saying `text`, or words
     * the provider picks */
    design: (description: string, text?: string) => Asked
    designs: (said: unknown) => Design[]
    /** a design kept as a voice of the account's */
    keep: (design: string, name: string, description: string) => Asked
    /** a voice cloned from recordings of it */
    clone: (name: string, samples: Blob[], description?: string) => Asked
    /** the id of the voice `keep` or `clone` made */
    made: (said: unknown) => string
  }
}

/** A line a provider is asked to speak: its text, voice, format, speed and
 * model. */
export type Line = [
  text: string,
  voice: string,
  format: Format,
  speed: number,
  model: string,
]

/** A model that speaks text, priced by the thousand characters. */
export type Speaker = { model: string; perThousand: number }

/**
 * The model of `provider`'s that speaks as `model` asks: that one where it
 * has it, else its first.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { ELEVENLABS, speakerOf } from '@yaks/speech'
 * equal(speakerOf(ELEVENLABS, 'eleven_flash_v2_5').perThousand, 0.04)
 * equal(speakerOf(ELEVENLABS, 'aura-2').model, 'eleven_v4')
 * ```
 */
export let speakerOf = (
  provider: Provider,
  model?: string | null,
): Speaker => {
  let { models } = speaks(provider)
  return models.find((m) => m.model == model) ?? models[0]
}

/** How `provider` speaks, refused where it only hears. */
export let speaks = (provider: Provider): NonNullable<Provider['speak']> => {
  if (!provider.speak) {
    throw new SpeechError(`${provider.title} does not speak here`, 400)
  }
  return provider.speak
}

/** A model that hears audio as it streams, told back a turn at a time, as
 * its provider words it. */
export type Stream = {
  model: string
  perMinute: number
  /** whether it tells one speaker from another */
  speakers: boolean
  path: (format: Raw, model: string) => string
  /** what is sent once the stream opens, before any audio; `words` are
   * those its hearing should expect, where the model takes them */
  opening: (
    format: Raw,
    model: string,
    words?: readonly string[],
  ) => string[]
  /** raw samples as the stream carries them */
  audio: (bytes: Uint8Array) => string | Uint8Array
  /** the raw audio it hears, where it hears no other: what is sent is
   * turned into it (`recoded`), and `path` and `opening` are given it */
  wire?: Raw
  /** audio sent before the provider says the stream is set up (`Cue.ready`)
   * waits until it is */
  held?: true
  /** what reads one stream's messages, made as it opens, so a provider that
   * tells a turn over several messages keeps its words until it ends */
  reader: () => (data: unknown) => Cue
  /** what ends the stream: the provider tells what it still heard, then
   * closes */
  closing?: string
  /** the milliseconds without a message, once `closing` is sent, that end the
   * stream, where the provider leaves it open */
  quiet?: number
  /** the most bytes of audio one message may carry */
  most?: number
}

/** The entry of `provider`'s that streams with `model`, or its first when
 * none is given.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { DEEPGRAM, streamOf } from '@yaks/speech'
 * equal(streamOf(DEEPGRAM).model, 'flux-general-en')
 * equal(streamOf(DEEPGRAM, 'nova-3').speakers, true)
 * ```
 */
export let streamOf = (provider: Provider, model?: string): Stream => {
  let s = model == undefined
    ? provider.turns[0]
    : provider.turns.find((t) => t.model == model)
  if (!s) throw new Error(`${provider.name} streams no model ${model}`)
  return s
}

/** Models that hear and speak in one stream, as their provider words it. */
export type Talker = {
  /** the models it offers, the fastest first */
  models: string[]
  voice: string
  voices: Voice[]
  speeds: Speeds
  path: (model: string) => string
  opening: (setup: Setup) => string[]
  audio: (bytes: Uint8Array) => string
  /** the raw audio its stream carries each way, where it carries no other:
   * the caller's is turned into `hears` before `audio`, and what it says
   * comes as `says`, turned into the stream's format (`recoded`) */
  wire?: { hears: Raw; says: Raw }
  /** a new reader for each stream, saying what each of its messages means
   * when talking with `model`, handing its work to `backend` where it has one */
  reader: () => (data: unknown, model: string, backend?: string) => Said[]
  /** a tool's answer given back, or a delegation's */
  answer: (call: string, output: string) => string[]
  /** something the model is told mid-stream, for what it says next,
   * answered by nothing */
  tell: (text: string) => string[]
  /** calls its own line carries, such as one sent to it over SIP: their
   * audio never passes here, and a stream joins one to hear and steer it */
  calls?: {
    /** a webhook's event that a call rang: its id and the headers it came
     * with, their names lower case; undefined for any other event */
    rang: (
      event: unknown,
    ) => { id: string; headers: Record<string, string> } | undefined
    /** pick a call up, talking as `setup` says */
    accept: (call: string, setup: Setup) => Asked
    reject: (call: string) => Asked
    hangup: (call: string) => Asked
    /** the path of the stream that joins a call */
    join: (call: string) => string
    /** what stops the audio playing to the caller */
    hush: string
  }
} & (Turned | Duplex)

/** A model that takes a turn when asked: here is said when the caller's
 * turn ended, and when to stop. */
export type Turned = {
  duplex?: undefined
  /** the model asked for a response: to say `text`, or without it to go
   * on, asking for `tools` alone when they are given, and with `call` for
   * a call of one of them, never words; `instructions` are the response's
   * in place of the session's */
  respond: (asked?: {
    text?: string
    tools?: Setup['tools']
    call?: boolean
    instructions?: string
  }) => string
  /** what stops the response under way */
  cancel: string
  /** what ends the caller's turn now, before the model hears it end */
  commit: string
}

/** A model that hears and speaks at once, as a person on the phone does,
 * and takes its own turns: it hears when the caller is done and yields when
 * they talk over it, sending its audio as it is said, quiet and all. Its
 * tools are whoever runs the call, which it hands work to (`delegated`). */
export type Duplex = {
  duplex: true
  /** what a minute of the stream costs */
  perMinute: number
  /** what a minute costs on each model, in dollars: of audio, of audio
   * while the caller shares video, and on standby, where it bills them */
  rates?: Record<string, { audio: number; video?: number; standby?: number }>
  /** the model asked to say `text` now, `about` the work it handed over where
   * some is under way (`delegated`); absent where it takes no words
   * mid-stream, so what it is asked to say or told goes with the next work
   * it is answered (`Talk.wordless`) */
  say?: (text: string, about?: string) => string[]
  /** the model asked for its first words, as `text` says, once its session started;
   * the session it is set up with (`Setup.opens`) asks the same */
  opens: (text: string) => string[]
  /** the larger models it hands its work to on the provider's side
   * (`Setup.backend`), the quickest first */
  backends: string[]
  /** a backend's tool call answered, and its work let go on */
  result: (call: string, output: string) => string[]
  /** what ends the session, sent as its stream closes */
  close?: string
  /** a session the caller's browser connects to itself over WebRTC, its
   * camera or screen included where the model sees: made from the
   * browser's `sdp` offer (`connect`), whose answer goes back to it, and
   * steered from a stream that attaches beside it (`Talks.session`) */
  webrtc?: {
    connect: (setup: Setup, sdp: string) => Asked
    /** the session made, and the answer to the browser's offer */
    connected: (body: unknown) => { session?: string; sdp?: string }
    /** the path of the stream that attaches to the session */
    attach: (session: string) => string
    /** what ends the session, sent as its stream closes */
    close: string
  }
}

let MEDIA: Record<Format['encoding'], string> = {
  mp3: 'audio/mpeg',
  mulaw: 'audio/basic',
  linear16: 'audio/L16',
}

/** The bytes a second of raw audio takes, or undefined for a compressed one. */
export let perSecond = (format: Format): number | undefined =>
  format.encoding == 'mulaw'
    ? format.rate
    : format.encoding == 'linear16'
    ? format.rate * 2
    : undefined

/** What speaking `text` costs, in dollars, by `model` (`speakerOf`). */
export let spoken = (
  provider: Provider,
  text: string,
  model?: string | null,
): number => text.length / 1000 * speakerOf(provider, model).perThousand

/** What hearing `seconds` of audio costs, in dollars, on a model priced by
 * the minute: a provider's `hear`, or one of its `turns`. */
export let heard = (
  priced: { perMinute: number },
  seconds: number,
): number => seconds / 60 * priced.perMinute

/** Text spoken: the audio as it streams, its media type, and its cost. */
export type Spoken = {
  body: ReadableStream<Uint8Array>
  type: string
  dollars: number
}

/** A recording heard: its words, its turns, its length, and its cost. */
export type Heard = {
  text: string
  turns: Turn[]
  seconds: number
  dollars: number
}

/** The seconds a stream heard, and what they cost. */
export type Spent = { seconds: number; dollars: number }

/** A stream being heard. */
export type Turns = {
  send: (audio: Uint8Array) => void
  /** the seconds heard so far, and what they cost */
  spent: () => Spent
  /** ends the stream at once: what it was still hearing is not told */
  close: () => Spent
  /** ends the stream once the provider has told every turn it heard, which
   * it does before it closes */
  end: () => Promise<Spent>
}

/** What a call to the provider needs. */
export type Calling = {
  provider: Provider
  key: string
  fetch?: typeof fetch
  signal?: AbortSignal
  /** hears how the provider answers (@yaks/outside) */
  observe?: Observe
}

/// operationOf('POST', '/v1/text-to-speech/v1?output_format=mp3') -> 'POST text-to-speech'
/// operationOf('POST', '/v1/projects/p1/models/m:generateContent') -> 'POST generateContent'
/** What a request is counted as: its method and what it asks for, never a
 * voice, a model or a call its path names. */
export let operationOf = (method: string, path: string): string => {
  let [at] = path.split('?')
  let act = /:(\w+)$/.exec(at)?.[1]
  return `${method} ${act ?? at.split('/')[2] ?? at}`
}

/** The provider's API, asked with the key; a refusal is a SpeechError. A GET
 * it does not answer is asked once more. Anything else is paid for or makes
 * something, so it goes once, and audio under way never starts again. */
export let asking = (
  { provider, key, fetch: given, signal, observe }: Calling,
): Ask =>
async (path, init = {}) => {
  let method = init.method ?? 'GET'
  let response: Response, cause: CallFailed | undefined
  try {
    response = await call(
      {
        service: provider.name,
        name: operationOf(method, path),
        replay: { kind: method == 'GET' ? 'read' : 'never' },
        attempts: 2,
        transient: () => true,
      },
      async (scoped) => {
        let got = await (given ?? globalThis.fetch)(provider.api + path, {
          ...init,
          // The caller's own signal goes with the answer, to stop its body.
          signal: signal ? anySignal([scoped, signal]) : scoped,
          headers: {
            [provider.header ?? 'authorization']: provider.authorization(key),
            ...init.headers as Record<string, string>,
          },
        })
        if (got.status != 429 && got.status < 500) return got
        throw new AttemptFailure({
          response: got,
          cancel: () => got.body?.cancel(),
        })
      },
      { signal, observe },
    )
  } catch (error) {
    if (!(error instanceof CallFailed)) throw error
    if (!(error.raw instanceof Response)) {
      throw new SpeechError(
        `${provider.name} could not be reached: ${error.raw}`,
        0,
        { cause: error },
      )
    }
    response = error.raw
    cause = error
  }
  if (response.ok) return response
  let said = await response.text().catch(() => '')
  throw new SpeechError(
    `${provider.name} answered ${response.status} to ${path.split('?')[0]}: ${
      said.slice(0, 300) || 'no reason given'
    }`,
    response.status,
    { cause },
  )
}

/**
 * `text` spoken: the audio as it streams from the provider, its media type,
 * and what it cost. Raw samples come without a container, ready for a call.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { DEEPGRAM, speak } from '@yaks/speech'
 * let asked: string[] = []
 * let fetch = (url: string | URL | Request) => {
 *   asked.push(String(url))
 *   return Promise.resolve(new Response(new Uint8Array([1, 2, 3])))
 * }
 * let said = await speak({
 *   provider: DEEPGRAM,
 *   key: 'k',
 *   text: 'Hello',
 *   format: { encoding: 'mulaw', rate: 8000 },
 *   fetch: fetch as typeof globalThis.fetch,
 * })
 * equal(said.type, 'audio/basic')
 * equal(asked[0].includes('container=none'), true)
 * ```
 */
export let speak = async (
  o: Calling & {
    text: string
    voice?: string
    format?: Format
    /** a multiple of the provider's pace (`paced`) */
    speed?: number
    /** one of the provider's `speak.models`, its first by default */
    model?: string
    /** what opens a stream, where the provider speaks over one */
    open?: Open
  },
): Promise<Spoken> => {
  let format = o.format ?? { encoding: 'mp3' }
  let speak = speaks(o.provider)
  let line: Line = [
    o.text,
    o.voice ?? speak.voice,
    format,
    paced(speak.speeds, o.speed),
    speakerOf(o.provider, o.model).model,
  ]
  let said = speak.stream
    ? await streamed(o, speak.stream, line)
    : await requested(o, line)
  let audio = speak.audio?.(format)
  let body = audio ? said.pipeThrough(audio) : said
  return {
    // A call's sentences are each a clip: none pauses for the provider's
    // padding around it (`trimmed`).
    body: format.encoding == 'mulaw'
      ? body.pipeThrough(trimmed(format.rate))
      : body,
    type: speak.media?.(format) ?? MEDIA[format.encoding],
    dollars: spoken(o.provider, o.text, o.model),
  }
}

// A line's audio, answered to a request.
let requested = async (o: Calling, line: Line) => {
  let { path, init } = speaks(o.provider).request!(...line)
  let response = await asking(o)(path, init)
  if (!response.body) {
    throw new SpeechError(`${o.provider.name} returned no audio`, 502)
  }
  return response.body
}

// A line's audio as it comes over a stream, once its first audio has come:
// a refusal before then is the promise's, and one after is the audio's.
let streamed = (
  o: Calling & { open?: Open },
  t: NonNullable<NonNullable<Provider['speak']>['stream']>,
  line: Line,
) =>
  new Promise<ReadableStream<Uint8Array>>((resolve, reject) => {
    let out!: ReadableStreamDefaultController<Uint8Array>
    let begun = false, over = false
    let body = new ReadableStream<Uint8Array>({
      start: (c) => void (out = c),
      cancel: () => void (over = true, s.close()),
    })
    let fail = (error: unknown) => {
      if (over) return
      over = true
      s.close()
      if (begun) out.error(error)
      else reject(error)
    }
    let s = stream(
      o,
      o.provider.live + t.path(line[4]),
      t.opening(...line),
      (data) => {
        if (over) return
        let r = t.read(data)
        if (r.audio?.length) {
          out.enqueue(r.audio)
          if (!begun) begun = true, resolve(body)
        }
        if (r.error) {
          return fail(
            new SpeechError(
              `${o.provider.name} could not speak: ${r.error}`,
              502,
            ),
          )
        }
        if (r.done && !begun) {
          return fail(
            new SpeechError(`${o.provider.name} returned no audio`, 502),
          )
        }
        if (r.done) {
          over = true
          s.close()
          out.close()
          resolve(body)
        }
      },
      (why) =>
        fail(
          new SpeechError(
            `${o.provider.name} could not speak: ${why.message}`,
            0,
            { cause: why },
          ),
        ),
    )
    o.signal?.addEventListener('abort', () => fail(o.signal!.reason))
  })

// What a provider that tells no speakers apart heard: one speaker's turn.
let alone = (text: string): Turn[] => text ? [{ speaker: 0, text }] : []

/**
 * A recording heard whole: its words, its turns, how long it was, and what
 * hearing it cost. A provider that tells speakers apart (`speakers`) answers
 * a turn each time one of them speaks; one that cannot, the words as one
 * speaker's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { hear, OPENAI } from '@yaks/speech'
 * let fetch = () =>
 *   Promise.resolve(Response.json({ text: 'Hi there', usage: { seconds: 30 } }))
 * let got = await hear({
 *   provider: OPENAI,
 *   key: 'k',
 *   audio: new Uint8Array([1]),
 *   type: 'audio/wav',
 *   fetch: fetch as typeof globalThis.fetch,
 * })
 * equal(got.turns, [{ speaker: 0, text: 'Hi there' }])
 * equal(got.dollars, 0.00225)
 * ```
 */
export let hear = async (
  o: Calling & { audio: BodyInit; type: string; seconds?: number },
): Promise<Heard> => {
  let { hear } = o.provider
  if (!hear) {
    throw new SpeechError(`${o.provider.title} hears no recording here`, 400)
  }
  let { path, init } = hear.request(o.audio, o.type, hear.model)
  let said = hear.read(await (await asking(o)(path, init)).json())
  let seconds = said.seconds ?? o.seconds ?? 0
  return {
    text: said.text,
    turns: said.turns ?? alone(said.text),
    seconds,
    dollars: heard(hear, seconds),
  }
}

/** The account's credit left, in dollars, or undefined where the provider
 * does not say. */
export let balance = (o: Calling): Promise<number | undefined> =>
  o.provider.balance?.(asking(o)) ?? Promise.resolve(undefined)

// The most pages of voices read: 2,000 voices at 100 a page.
let PAGES = 20

/**
 * The voices the key's account speaks in, where the provider keeps them per
 * account (ElevenLabs: its premade voices and the ones it designed, cloned or
 * added), else the provider's own list.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { DEEPGRAM, ELEVENLABS, voices } from '@yaks/speech'
 * let pages = [
 *   { voices: [{ voice_id: 'a', name: 'A' }], has_more: true, next_page_token: 't' },
 *   { voices: [{ voice_id: 'b', name: 'B' }], has_more: false },
 * ]
 * let asked: string[] = []
 * let fetch = (url: string | URL | Request, init?: RequestInit) => {
 *   asked.push(String(url) + ' ' + new Headers(init?.headers).get('xi-api-key'))
 *   return Promise.resolve(Response.json(pages.shift()))
 * }
 * let got = await voices({
 *   provider: ELEVENLABS,
 *   key: 'k',
 *   fetch: fetch as typeof globalThis.fetch,
 * })
 * equal(got.map((v) => v.id), ['a', 'b'])
 * equal(asked[1].includes('next_page_token=t'), true)
 * equal(asked[1].endsWith(' k'), true)
 * equal((await voices({ provider: DEEPGRAM, key: 'k' })).length > 0, true)
 * ```
 */
export let voices = async (o: Calling): Promise<Voice[]> => {
  let listed = o.provider.voices
  if (!listed) return o.provider.speak?.voices ?? []
  let ask = asking(o), all: Voice[] = [], page: string | undefined
  for (let n = 0; n < PAGES; n++) {
    let { path, init } = listed.request(page)
    let got = listed.read(await (await ask(path, init)).json())
    all.push(...got.voices)
    if (!(page = got.next)) break
  }
  return all
}

// What makes voices on `provider`, refused where it makes none.
let maker = (provider: Provider) => {
  if (!provider.make) {
    throw new SpeechError(`${provider.title} makes no voices of its own`, 400)
  }
  return provider.make
}

/**
 * Voices designed from `description`, each a sample saying `text` (or words
 * the provider picks), for one to be kept with `keep`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { design, ELEVENLABS } from '@yaks/speech'
 * let fetch = () =>
 *   Promise.resolve(Response.json({
 *     previews: [{ generated_voice_id: 'g1', audio_base_64: 'AQID', duration_secs: 4 }],
 *   }))
 * let got = await design({
 *   provider: ELEVENLABS,
 *   key: 'k',
 *   description: 'An old sea captain, gravelly and warm',
 *   fetch: fetch as typeof globalThis.fetch,
 * })
 * equal(got, [{ id: 'g1', audio: new Uint8Array([1, 2, 3]), type: 'audio/mpeg', seconds: 4 }])
 * ```
 */
export let design = async (
  o: Calling & { description: string; text?: string },
): Promise<Design[]> => {
  let make = maker(o.provider)
  let { path, init } = make.design(o.description, o.text)
  return make.designs(await (await asking(o)(path, init)).json())
}

/** A design (`design`) kept as a voice of the account's, answering its id. */
export let keep = async (
  o: Calling & { design: string; name: string; description: string },
): Promise<string> => {
  let make = maker(o.provider)
  let { path, init } = make.keep(o.design, o.name, o.description)
  return make.made(await (await asking(o)(path, init)).json())
}

/**
 * A voice cloned from recordings of it, answering its id. A provider refuses
 * one the account's plan does not allow, with its reason.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { clone, ELEVENLABS } from '@yaks/speech'
 * let sent: FormData | undefined
 * let fetch = (_: unknown, init?: RequestInit) => {
 *   sent = init?.body as FormData
 *   return Promise.resolve(Response.json({ voice_id: 'v9' }))
 * }
 * let id = await clone({
 *   provider: ELEVENLABS,
 *   key: 'k',
 *   name: 'Narrator',
 *   samples: [new Blob([new Uint8Array([1])], { type: 'audio/mpeg' })],
 *   fetch: fetch as typeof globalThis.fetch,
 * })
 * equal([id, sent?.get('name'), sent?.getAll('files').length], ['v9', 'Narrator', 1])
 * ```
 */
export let clone = async (
  o: Calling & { name: string; samples: Blob[]; description?: string },
): Promise<string> => {
  let make = maker(o.provider)
  let { path, init } = make.clone(o.name, o.samples, o.description)
  return make.made(await (await asking(o)(path, init)).json())
}

/** The socket a stream speaks over: the platform's WebSocket, or a stand-in. */
export type Socket = {
  send: (data: string | Uint8Array) => void
  close: (code?: number, reason?: string) => void
  addEventListener: (
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: Fired) => void,
  ) => void
}

/** What a socket's event carries: a message's `data`, or the `code` and
 * `reason` it closed or failed with. `status` is the HTTP status a provider
 * answered in place of opening, where the platform's sockets say it. */
export type Fired = {
  data?: unknown
  code?: number
  reason?: string
  status?: number
}

/** How a stream was lost: its message ends with the code and words the other
 * side gave, if any, and `code` is the one it closed with, none where it
 * failed. `counted` says it never opened and an observer was told so
 * (@yaks/outside), so a reporter that meets it adds nothing. Whoever reports
 * it in words of its own makes another from it, `new Lost(words, why)`. */
export class Lost extends Error {
  readonly code?: number
  readonly counted: boolean
  constructor(
    message: string,
    { code, counted = false }: { code?: number; counted?: boolean } = {},
  ) {
    super(message)
    this.code = code
    this.counted = counted
  }
}

/** How a stream's key is offered: as a header where the platform's sockets
 * take one, else as subprotocols. */
export type Keyed = {
  authorization: string
  /** the header `authorization` goes in, where it is another
   * (`Provider.header`) */
  header?: string
  protocols: string[]
}

/** What makes a stream's socket. */
export type Open = (url: string, key: Keyed) => Socket

let browser: Open = (url, { protocols }) =>
  new WebSocket(url, protocols) as unknown as Socket

// A socket to `url` that holds what is sent until it opens, sends `opening`
// first, and says once if it fails or closes before `close` or `end` is
// asked. `end` sends `last` and waits for the other side to close, its
// messages heard until then.
//
// Opening is one call to an outside service (@yaks/outside): opening answers
// it, and failing before then fails it. It goes once, and a stream that
// opened never starts again by itself.
let stream = (
  o: {
    provider: Provider
    key: string
    open?: Open
    observe?: Observe
    time?: Clock
  },
  url: string,
  opening: string[],
  heard: (data: unknown) => void,
  lost: (why: Lost) => void,
) => {
  let socket = (o.open ?? browser)(url, {
    authorization: o.provider.authorization(o.key),
    ...o.provider.header ? { header: o.provider.header } : {},
    protocols: o.provider.protocols(o.key),
  })
  let ready = false, closing = false, down = false
  let took: () => void, missed: (why: Lost) => void
  let opened = new Promise<void>((yes, no) => {
    took = yes
    missed = no
  })
  let quit = new AbortController()
  // Refused before it opened, by its HTTP status: a key or a request the
  // provider will not take is no passing trouble.
  let status: number | undefined
  let waiting: (string | Uint8Array)[] = [...opening]
  // It was asked to end before it failed to open: nobody is told.
  let untold = false
  let shut: () => void
  let gone = new Promise<void>((resolve) => shut = resolve)
  // Asked to end a stream its provider leaves open: closed once it is quiet.
  let quiet: number | undefined
  let cancel = () => {}
  let rest = () => {
    if (quiet == undefined || !ready || down) return
    cancel()
    cancel = (o.time ?? system).after(quiet, () => {
      down = true
      try {
        socket.close(1000)
      } catch {
        // A socket already gone has nothing more to close.
      }
      shut()
    })
  }
  socket.addEventListener('open', () => {
    ready = true
    for (let part of waiting.splice(0)) socket.send(part)
    took()
    rest()
  })
  socket.addEventListener('message', (event) => {
    heard(event.data)
    rest()
  })
  let dropped = (reason: string) => (event?: Fired) => {
    if (down) return
    down = true
    cancel()
    let { code, reason: said } = event ?? {}
    let gave = [code, said].filter(Boolean).join(' ')
    let why = new Lost(gave ? `${reason}: ${gave}` : reason, { code })
    let asked = closing
    closing = true
    if (!ready) {
      status = event?.status
      untold = asked
      missed(why)
    } else if (!asked) lost(why)
    shut()
  }
  socket.addEventListener('close', dropped('the stream closed'))
  socket.addEventListener('error', dropped('the stream failed'))
  call(
    {
      service: o.provider.name,
      name: 'open stream',
      replay: { kind: 'never' },
      stream: true,
      transient: () => status == null || status == 429 || status >= 500,
    },
    () => opened,
    { signal: quit.signal, observe: o.observe },
  ).catch((error) => {
    if (quit.signal.aborted || untold) return
    if (!(error instanceof CallFailed)) throw error
    let { message, code } = error.raw as Lost
    lost(new Lost(message, { code, counted: error.counted }))
  })
  let close = (last?: string) => {
    if (closing) return void (untold = true)
    closing = true
    try {
      if (ready && last) socket.send(last)
      socket.close(1000)
    } catch {
      // A socket already gone has nothing more to close.
    }
    if (!ready) quit.abort()
    shut()
  }
  return {
    closed: () => closing,
    send: (data: string | Uint8Array) => {
      if (closing) return
      if (ready) socket.send(data)
      else waiting.push(data)
    },
    close,
    end: (last: string, idle?: number) => {
      if (closing) return gone
      closing = true
      quiet = idle
      if (ready) socket.send(last)
      else waiting.push(last)
      rest()
      return gone
    },
  }
}

/** What a stream tells as a speaker talks. */
export type Told = {
  /** they started talking: whatever is playing to them should stop */
  start?: () => void
  /** their words so far in one utterance, empty if it was discarded */
  hearing?: (text: string, key?: string) => void
  /** they finished a turn: what they said, who said it and when */
  end: (turn: Turn) => void
  /** the stream failed or closed before `close` was asked */
  lost?: (why: Lost) => void
}

/**
 * Audio heard as it streams, told back a turn at a time (`told`), by
 * `model`, one of the provider's `turns` (its first by default). `send`
 * takes raw samples in `format`; `close` ends the stream and answers how
 * many seconds were heard and what they cost, and `end` answers the same
 * once the provider has told the turns it was still hearing. `open` makes
 * the socket, the platform's WebSocket by default, offering the key as
 * subprotocols. `words` are names its hearing should expect.
 */
export let turns = (
  o: {
    provider: Provider
    key: string
    format: Raw
    told: Told
    model?: string
    words?: readonly string[]
    open?: Open
    observe?: Observe
    time?: Clock
  },
): Turns => {
  let t = streamOf(o.provider, o.model)
  let read = t.reader()
  let bytes = 0
  let wired = t.wire ?? o.format
  let into = recoded(o.format, wired)
  // What is sent before a `held` stream is ready.
  let waiting: Uint8Array[] | undefined = t.held ? [] : undefined
  let s = stream(
    o,
    o.provider.live + t.path(wired, t.model),
    t.opening(wired, t.model, o.words),
    (data) => {
      let cue = read(data)
      if (cue.ready && waiting) {
        for (let audio of waiting.splice(0)) s.send(t.audio(audio))
        waiting = undefined
      }
      if (cue.start) o.told.start?.()
      if (cue.hearing) o.told.hearing?.(cue.hearing.text, cue.hearing.key)
      for (let turn of cue.ended ?? []) {
        if (turn.text) o.told.end(turn)
        else o.told.hearing?.('', turn.key)
      }
      if (cue.error) o.told.lost?.(new Lost(cue.error))
    },
    (why) => o.told.lost?.(why),
  )
  let spent = () => {
    let seconds = bytes / perSecond(o.format)!
    return { seconds, dollars: heard(t, seconds) }
  }
  return {
    send: (audio) => {
      if (s.closed()) return
      bytes += audio.length
      let wired = into(audio)
      let most = t.most ?? wired.length
      for (let i = 0; i < wired.length; i += most) {
        let part = wired.subarray(i, i + most)
        if (waiting) waiting.push(part)
        else s.send(t.audio(part))
      }
    },
    spent,
    close: () => {
      s.close(t.closing)
      return spent()
    },
    end: async () => {
      if (t.closing) await s.end(t.closing, t.quiet)
      else s.close()
      return spent()
    },
  }
}

/** Words supplied to a talking model, with their author where known. */
export type Words = string | { text: string; from: string }

let wording = (words: Words, from = 'the system'): string =>
  message({
    kind: 'user',
    text: typeof words == 'string' ? words : words.text,
  }, typeof words == 'string' ? from : words.from).text

/** What a talk stream tells as the caller and the model speak. */
export type Talked = {
  /** the caller talked over the model: whatever is playing should stop */
  over?: () => void
  /** the caller stopped talking, `ago` seconds before now (none: now); the
   * model's answer is on its way */
  stopped?: (ago?: number) => void
  /** the caller's words so far in one utterance, empty if discarded, and
   * where it starts on the stream's timeline, where the provider says */
  hearing?: (text: string, key?: string, start?: number) => void
  /** what the caller said, once heard */
  heard?: (text: string, key?: string, parts?: Fragment[]) => void
  /** audio to play to the caller */
  audio: (bytes: Uint8Array) => void
  /** the model's words so far in one line, as they come, and where it
   * starts, as `hearing` has it */
  saying?: (text: string, start?: number) => void
  /** what the model said, once said */
  said?: (text: string, parts?: Fragment[]) => void
  /** a tool the model asked for, answered with its output */
  call: (name: string, args: string, speaking?: boolean) => Promise<Words>
  /** work a duplex model handed over: what the caller asked, in their
   * words, answered with what to tell them */
  delegate?: (request: string, speaking?: boolean) => Promise<Words>
  /** the model's response ended, whatever it said or asked in it */
  done?: () => void
  /** the model's audio began playing, on a call its own line carries */
  plays?: () => void
  /** the call a joined stream steers ended: its stream closed cleanly */
  ended?: () => void
  /** the stream failed or closed before `close` was asked. A joined
   * stream may close so as its caller hangs up; `hangup` says whether the
   * call was still held. */
  lost?: (why: Lost) => void
  /** a duplex model refused something it was sent, its stream still open */
  refused?: (reason: string) => void
}

/** A talk stream: audio in, the model's audio and words out. */
export type Talk = {
  send: (audio: Uint8Array) => void
  /** Ask the model to say `text`. A duplex stream can describe whether the
   * request is still waiting for quiet and what output has arrived since. */
  say: (text: string, from?: string) =>
    | void
    | (() => {
      attached: boolean
      waitingForQuiet: boolean
      outputTranscript: boolean
      outputAudio: boolean
    })
  /** it takes no words mid-stream: `say` and `tell` wait for the next work
   * it is answered, and it says its own filler meanwhile */
  wordless?: true
  /** tell the model something it knows from now on, saying nothing of it */
  tell: (text: string, from?: string) => void
  /** the seconds heard so far, and what the stream cost */
  spent: () => { seconds: number; dollars: number }
  /** end the stream; what it cost */
  close: () => { seconds: number; dollars: number }
  /** the caller began sharing video, their `camera` or `screen`, or none
   * for stopped: the model is told, and the time shared is billed at its
   * video rate (`Duplex.rates`) */
  see?: (source?: string) => void
}

// What a caller says to show they are listening, not to be heard: a sound
// of these alone, while the model speaks, lets it go on.
let FILLERS = new Set(
  'ah aha alright cool fine good gotcha great ha haha hm hmm huh mhm mm mmhm nice oh ok okay right sure uh uhhuh um wow yeah yep yes yup'
    .split(' '),
)

// The words a sentence goes on after: articles, prepositions, conjunctions,
// possessives, "is", and the fillers of a caller thinking.
let ON = new Set(
  'a an the to of for with from into at by and or but because if my your our their is ah er hm hmm mm uh um'
    .split(' '),
)

let words = (text: string) =>
  text.toLowerCase().split(/\s+/).map((w) => w.replace(/[^a-z]/g, ''))
    .filter(Boolean)

/** Whether `text` holds a word a transcript may have made of `name`, which
 * it mishears even when told to expect it: one of the same letters where
 * `name` has consonants, and any vowels where it has vowels ("Amber" for
 * "Ember"). A name of fewer than three consonants sounds like too many words
 * to be told apart this way.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { heardAs } from '@yaks/speech'
 * let heard = ['Thanks, Amber.', 'ember, you there?', 'remember the barn',
 *   'Embers']
 * equal(heard.map((t) => heardAs(t, 'Ember')), [true, true, false, false])
 * equal(heardAs('Eve said so', 'Ava'), false)
 * ```
 */
export let heardAs = (text: string, name: string): boolean => {
  let shape = (w: string) => w.replace(/[aeiouy]/g, '_')
  let want = shape(words(name).join(''))
  return want.replaceAll('_', '').length >= 3 &&
    words(text).some((w) => shape(w) == want)
}

/** How many of `text`'s words say something, the `FILLERS` aside.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { meant } from '@yaks/speech'
 * equal(meant(' Okay. Ha. Cool, uh'), 0)
 * equal(meant('Okay, hold on'), 2)
 * ```
 */
export let meant = (text: string): number =>
  words(text).filter((w) => !FILLERS.has(w)).length

/** Whether `text` stops where a sentence goes on: on a comma or a dash, or
 * on a word a sentence goes on after (`ON`: "the", "to", "is", "um"). A caller
 * heard to stop there has more to say.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { open } from '@yaks/speech'
 * let lines = ['My address is', 'So what I need is, um', 'Okay,', 'Okay.',
 *   'Forty-two Elm Street.', 'Can you come out tomorrow?', '']
 * equal(lines.map(open), [true, true, true, false, false, false, false])
 * ```
 */
export let open = (text: string): boolean => {
  let w = words(text)
  return !!w.length && (/[,\-–—…]\s*$/.test(text) || ON.has(w.at(-1)!))
}

// The words a caller says over the model before it stops: fewer, or only
// fillers, and it goes on. Two say "wait, stop" or "hold on".
let OVER = 2

// The seconds a caller is quiet before their turn ends, when the model has
// not heard it end: it waits on some whole sentences, and on a lone "Okay.".
// One going on ("Okay, so…") is mostly talking again by then.
let QUIET = 0.7

// The seconds a turn left unanswered waits for more before it is answered,
// longer than a caller's pause to think.
let LONG = 5

// The seconds a duplex model is quiet after its first words before they are
// over: gpt-live-1 paused up to 0.4 s between a greeting's sentences. And the
// seconds a line waits for a call's first words to begin before the caller
// is heard anyway.
let PAUSED = 0.6
let SILENT = 6

/**
 * A call's first words, such as its greeting, said before the caller is
 * heard: a hello of theirs said over them, or the sound of the line picking
 * up, is no turn to answer. `said` takes the words' audio as it is given to
 * the line, which may be faster than it plays, and `done` that it is all
 * given. `heard` takes the caller's audio a frame at a time, as the line
 * sends it, and answers what whoever listens should hear: a quiet line
 * (`muted`) until the words have played, which they have once the line has
 * run as long as they last. Words not begun in 6 s are given up, and the
 * caller is heard.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { first, sounds } from '@yaks/speech'
 * let mulaw = { encoding: 'mulaw', rate: 8000 } as const
 * let words = first(mulaw)
 * let hello = (seconds: number) =>
 *   sounds(words.heard(new Uint8Array(seconds * 8000).fill(0x10)), mulaw)
 * equal(hello(0.5), false)
 * words.said(new Uint8Array(8000))
 * words.done()
 * equal([hello(0.5), hello(0.5), hello(1)], [false, true, true])
 * ```
 */
export let first = (format: Raw): {
  said: (audio: Uint8Array) => void
  done: () => void
  heard: (audio: Uint8Array) => Uint8Array
} => {
  let seconds = (audio: Uint8Array) => audio.length / perSecond(format)!
  // The seconds of them given, the seconds the line ran before them and
  // since, whether they are all given, and whether they have played.
  let spoken = 0, waited = 0, played = 0, done = false, over = false
  return {
    said: (audio) => void (done || (spoken += seconds(audio))),
    done: () => void (done = true),
    heard: (audio) => {
      if (over) return audio
      if (spoken) played += seconds(audio)
      else waited += seconds(audio)
      over = done ? played >= spoken : waited >= SILENT
      return over ? audio : muted(audio, format)
    },
  }
}

// The stream's own tools. With `LISTEN` the model says nothing this turn,
// while the caller has more to say. With `HUSH` it only listens from then
// on: each turn is put to it as a choice of tools, never words, so it says
// nothing (`LISTEN`) until it calls `ANSWER`, or `TALK` to stop listening.
let LISTEN = {
  name: 'listen',
  description:
    'Say nothing this turn and keep listening: they stopped partway through what they are saying, cut off mid-sentence, trailing off to think, or with only an um or uh; or, while you only listen, what was said is not for you.',
  parameters: { type: 'object', properties: {} },
}

let HUSH = {
  name: 'stay_silent',
  description:
    'They asked you only to listen, take notes or keep a transcript, or not to respond: call it instead of answering, with no words. From then on you only listen, still hearing everything and free to use your other tools, and speak only by calling answer.',
  parameters: { type: 'object', properties: {} },
}

let ANSWER = {
  name: 'answer',
  description:
    'While you only listen, speak: only when you were named or asked a question, or something urgent went wrong with what they asked of you. A statement, an update, an idea, thinking aloud, or a question put to others is never asked of you, and work you did with your other tools is not reported unless asked: for those call listen. Call it, then say your answer; you go on only listening after it.',
  parameters: { type: 'object', properties: {} },
}

let TALK = {
  name: 'talk',
  description:
    'While you only listen, they asked you to stop only listening and talk with them as before. Call it, then answer them.',
  parameters: { type: 'object', properties: {} },
}

// What a model that only listens is told with each turn put to it.
let HEEDING =
  'You only listen now. This turn is put to you as a choice of tools, never words. listen, letting it pass, is the usual choice: for anything not said to you, and anything that asks nothing of you, such as news, a plan, agreement or a question to others. Call answer only when you are named, even where the transcript mishears the name, or asked a question yourself. Use another tool only for work someone asked of you. When unsure, listen.'

/** What a talking model is asked for (`Talking.opens`) to say `words` as they
 * are. */
export let exactly = (words: string): string =>
  `Say exactly this to the caller now, word for word: "${words}" Then pause and listen.`

/** How a talking model is set up: its model, voice, pace, instructions and
 * tools, each its provider's own where none is given. */
export type Talking = {
  model?: string
  /** Whether a refused duplex model may fall back to a previous model. */
  fallback?: boolean
  voice?: string
  /** a multiple of the provider's pace (`paced`) */
  speed?: number
  instructions: string
  tools?: Setup['tools']
  /** what it is asked for as the stream opens, its first words: how to greet
   * in words of its own, or words to say (`exactly`). It is asked
   * once, and the caller's audio reaches it as a quiet line until they have
   * played, so a sound made as the call is picked up, or a hello said over
   * them, is no turn it answers */
  opens?: string
  /** Keep listening while the opening words play. */
  interruptible?: boolean
  /** a duplex model's larger model on the provider's side (`Setup.backend`) */
  backend?: Backend
  /** how readily a duplex model replies at a pause (`Setup.eagerness`) */
  eagerness?: Eagerness
  /** words its hearing should expect, such as the names it is called by */
  words?: string[]
  /** the language the caller speaks, a BCP 47 tag, which its hearing
   * expects (`Setup.language`) */
  language?: string
  /** whether words heard are said to the model, such as naming it: while it
   * listens, a turn they end is answered in words */
  addressed?: (words: string) => boolean
  /** a turned model only listens (`HUSH`), always, as in a room of several
   * people: each turn is put to it as a choice of tools, and it speaks only
   * by calling `ANSWER` */
  listening?: boolean
}

type Calls = NonNullable<Talker['calls']>

/** The entry of `provider`'s that talks with `model`, or with its first
 * model when none is given, if any. */
export let talkerOf = (
  provider: Provider,
  model?: string,
): Talker | undefined =>
  model == undefined
    ? provider.talk?.[0]
    : provider.talk?.find((t) => t.models.includes(model))

let talker = (provider: Provider, model?: string): Talker => {
  let t = talkerOf(provider, model)
  if (!t) {
    throw new Error(`${provider.name} has no model ${model ?? ''} that talks`)
  }
  return t
}

// The stream's own `LISTEN` and `HUSH` come first among a turned model's
// tools, `HUSH` where it does not always listen; a duplex model's tools are
// whoever runs the call.
let setup = (
  t: Talker,
  o: Talking,
  format?: Raw,
): Setup => ({
  model: o.model ?? t.models[0],
  voice: o.voice ?? t.voice,
  format,
  speed: paced(t.speeds, o.speed),
  instructions: wording(o.instructions) +
    '\n\nMessages name their source. Source labels are context for you; never read them aloud.',
  tools: t.duplex
    ? []
    : [LISTEN, ...o.listening ? [] : [HUSH], ...o.tools ?? []],
  ...o.opens ? { opens: o.opens } : {},
  ...o.words?.length ? { words: o.words } : {},
  ...o.language ? { language: o.language } : {},
  ...t.duplex && o.eagerness ? { eagerness: o.eagerness } : {},
  ...t.duplex && o.backend
    ? {
      backend: { ...o.backend, instructions: wording(o.backend.instructions) },
    }
    : {},
})

let carrier = (provider: Provider, model?: string): Calls => {
  let calls = talker(provider, model).calls
  if (!calls) throw new Error(`${provider.name}'s line carries no calls`)
  return calls
}

let calling = async (o: Calling, { path, init }: Asked): Promise<void> => {
  await asking(o)(path, init)
}

/** A call the provider's own line carries picked up, its model set up as
 * `talk` sets one up; `talk` with the `call` then joins it. */
export let accept = (
  o: Calling & Talking & { call: string },
): Promise<void> =>
  calling(
    o,
    carrier(o.provider, o.model).accept(
      o.call,
      setup(talker(o.provider, o.model), o),
    ),
  )

/** A call the provider's own line carries, refused before it is picked up. */
export let reject = (o: Calling & { call: string }): Promise<void> =>
  calling(o, carrier(o.provider).reject(o.call))

/** A call the provider's own line carries, ended: false where the provider
 * no longer held it, as when the caller hung up first. */
export let hangup = (o: Calling & { call: string }): Promise<boolean> =>
  calling(o, carrier(o.provider).hangup(o.call)).then(() => true, (error) => {
    if (error instanceof SpeechError && error.status == 404) return false
    throw error
  })

/**
 * A model that hears and speaks in one stream: `send` takes the caller's raw
 * samples in `format`, and `told` hears what the model says back and the
 * tools it asks for, each answered with its output before it goes on. The
 * provider's `talk` entry for `model` says how (its first model by default);
 * one without it refuses.
 *
 * Given `opens`, the model is asked for its first words as the stream
 * opens, and the caller's audio reaches it as a quiet line (`muted`) until
 * they have played: what the caller says over them, a hello or the sound of
 * picking up, is no turn the model answers with a greeting of its own. A
 * model that never begins them hears the caller after `SILENT`. A call its
 * own line carries is asked for them too, its audio heard throughout.
 *
 * Asked for its first words or to say given ones (`opens`, `say`), a
 * `Turned` model answers with no tool, and only its answer plays: a part it says before the answer
 * (`Said.aside`) would be the words a second time.
 *
 * A `Duplex` model takes its own turns and hands its work to
 * `told.delegate`; what it is asked to `say` while the caller talks is sent
 * once they are `QUIET`. Everything below is for a `Turned` one, which
 * takes a turn as it is told here.
 *
 * A caller who talks over the model stops it (`over`) once their words say
 * something (`meant`): an "okay", a laugh, or a noise, lets it go on. The
 * model writes its audio faster than it is said, so what it says is mostly
 * still playing, its response long done, when the caller talks.
 *
 * The caller's turn ends when the model hears it end, or once they are
 * `QUIET`, and is answered. What the model says to it waits for the caller's
 * words, and is never said when they stopped where a sentence goes on
 * (`open`), when the model asks to `LISTEN`, or when the caller talks again
 * before it plays. A turn left unanswered is answered once they have been
 * quiet `LONG`.
 *
 * Asked to stay silent (`HUSH`), or always (`listening`), the model only
 * listens: each turn is still put to it once its words are heard, but as a
 * choice of tools, never words, so it keeps hearing and may work without a
 * word, and nothing is said until it calls `ANSWER`; a turn left unanswered
 * stays so. A turn whose words are said to it (`addressed`) is answered.
 *
 * Given a `call` its own line carries, picked up with `accept`, the stream
 * joins that call instead: the caller's audio and the model's go over the
 * line, never through `send` or `told.audio`, and what plays is stopped on
 * the line; `told.plays` says when the model's audio begins, and
 * `told.ended` when the call ends. Its audio never heard here, a turn ends
 * only when the model hears it end, and what the model says plays before
 * the turn's words are heard.
 */
export let talk = (
  o: Talking & {
    provider: Provider
    key: string
    /** the caller's audio, on a stream that carries it */
    format?: Raw
    /** the call a stream joins, one the provider's own line carries */
    call?: string
    /** the session a browser's own connection carries (`connect`), which
     * the stream attaches to beside it */
    session?: string
    told: Talked
    open?: Open
    observe?: Observe
    time?: Clock
  },
): Talk => {
  let t = talker(o.provider, o.model)
  return t.duplex ? duplexed(o, t) : turned(o, t)
}

/** What a talk stream is opened with. */
type Talks = Parameters<typeof talk>[0]

/**
 * A session the caller's browser connects to itself over WebRTC, made from
 * its `sdp` offer and set up as `talk` sets up a stream, but for its audio,
 * which WebRTC carries: `sdp` in what it answers goes back to the browser,
 * and `talk` given the `session` attaches beside it to steer it. Refused,
 * as by an account that may not use the newest model yet, it is made
 * again on the next, unless `fallback` is false; `model` says which.
 */
export let connect = async (
  o: Calling & Talking & { sdp: string },
): Promise<{ session: string; sdp: string; model: string }> => {
  let t = talker(o.provider, o.model)
  let webrtc = t.duplex ? t.webrtc : undefined
  let set = setup(t, o)
  if (!webrtc) {
    throw new Error(`${o.provider.name}'s ${set.model} takes no WebRTC`)
  }
  let models = [
    set.model,
    ...o.fallback == false
      ? []
      : t.models.slice(t.models.indexOf(set.model) + 1),
  ]
  for (let [i, model] of models.entries()) {
    let { path, init } = webrtc.connect({ ...set, model }, o.sdp)
    try {
      let made = webrtc.connected(await (await asking(o)(path, init)).json())
      if (made.session && made.sdp) {
        return { session: made.session, sdp: made.sdp, model }
      }
      throw new SpeechError(`${o.provider.name} made no WebRTC session`)
    } catch (error) {
      let refused = error instanceof SpeechError && !error.retry
      if (!refused || i == models.length - 1) throw error
    }
  }
  throw new Error('unreachable')
}

// What turns the caller's audio, in `format`, into what the talker's stream
// carries, and what it says back into `format`, where it carries a `wire`
// of its own.
let wiring = (t: Talker, format?: Raw) => {
  let same = (audio: Uint8Array) => audio
  return t.wire && format
    ? { hear: recoded(format, t.wire.hears), say: recoded(t.wire.says, format) }
    : { hear: same, say: same }
}

// A model that takes a turn when asked: the caller's turn is ended, each
// response asked for, and the response stopped when they talk over it, here.
let turned = (o: Talks, t: Talker & Turned): Talk => {
  let set = setup(t, o, o.format)
  let model = set.model
  let joined = o.call == undefined ? undefined : carrier(o.provider, model)
  let seconds = (bytes: number) => o.format ? bytes / perSecond(o.format)! : 0
  let bytes = 0, dollars = 0
  // The model answers one response at a time: one asked for while another is
  // under way waits for it to be done. `last` is the one asked for last, asked
  // again if it was refused; waiting asks to go on are one.
  let busy = false, last: string | undefined
  let waiting: string[] = [], going = t.respond()
  // Whether the model only listens, which it asks for with `HUSH` and
  // stops with `TALK`, or does always; and how a turn is put to it then.
  let listens = false
  let listening = () => !!o.listening || listens
  let heeding = t.respond({
    tools: [LISTEN, ANSWER, ...o.listening ? [] : [TALK], ...o.tools ?? []],
    call: true,
    instructions: `${set.instructions}\n\n${HEEDING}`,
  })
  // While it listens, a turn whose words are said to it (`addressed`) is
  // answered in words, and any other put to it as a choice of tools, once
  // its words are heard (`awaiting`). Whether the turn is being answered,
  // so a tool's output is followed by words; and whether the response under
  // way is a choice of tools, whose words, if any, are never said.
  // A turn said to it that it let go on, such as its name alone, or one
  // whose words stop where a sentence goes on ("Ember,"), carries to the
  // next (`called`).
  let awaiting = false, answering = false, choosing = false, called = false
  let put = () => {
    let to = called || !!o.addressed?.(heard)
    let m = !listening() || to ? going : heeding
    answering = m == going
    called = false
    ask(pending = m)
  }
  // The responses asked to say given words, and whether the one under way
  // is one. Such a response plays its answer alone: what the model says
  // before it (`aside`) is the words a second time, or words of its own.
  let scripts = new Set<string>(), scripted = false
  let asides = new Set<string>()
  let script = (m: string) => {
    scripts.add(m)
    ask(m)
  }
  // What the caller has said since they started talking, whether it stopped
  // the model, and whether the response it stopped is still sending audio.
  let hearing = '', over = false, hushed = false
  let partials = new Map<string, string>()
  // Whether the caller's turn ended, whether they spoke since it last did,
  // and for how many seconds their audio has been quiet. `heard` is their
  // words last heard; `unheard`, that the turn's are still to come.
  let ended = true, spoke = false, quiet = 0, heard = '', unheard = false
  // The ask for the turn's answer while it is not yet played or asked of a
  // tool, and whether the turn was left unanswered. What the model says while
  // the turn's words are `unheard` is `held`: each thing to do once they are,
  // and to do instead if it is never said.
  let pending: string | undefined, unanswered = false
  let held: { run: () => void; drop?: () => void }[] | undefined
  let out = (run: () => void, drop?: () => void) =>
    held ? held.push({ run, drop }) : run()
  // Its first words (`opens`), on a stream that carries the caller's audio,
  // which the model writes faster than they are said.
  let opens = o.opens && o.format && !o.interruptible
    ? first(o.format)
    : undefined
  let { hear, say } = wiring(t, o.format)
  let end = () => {
    if (ended) return
    ended = true
    if (spoke) spoke = false, unheard = true
    if (unheard) held = []
    o.told.stopped?.()
    if (!unheard && open(heard)) return void (unanswered = true)
    if (unheard && listening()) return void (awaiting = true)
    put()
  }
  let soon = () => {
    if (!ended && quiet >= QUIET) s.send(t.commit), end()
    if (unanswered && !listening() && quiet >= LONG) {
      unanswered = false
      ask(pending = t.respond({ tools: o.tools ?? [] }))
    }
  }
  // The turn's answer is not said: what is held is dropped, the ask still
  // waiting is not sent, and the response under way is stopped.
  let withdraw = () => {
    for (let h of held ?? []) h.drop?.()
    let m = pending!
    held = pending = undefined
    if (waiting.includes(m)) waiting.splice(waiting.indexOf(m), 1)
    else if (busy && last == m) s.send(t.cancel), hushed = true
    if (joined) s.send(joined.hush)
  }
  let ask = (m: string) => {
    let on = m == going || m == heeding
    if (!on || !waiting.includes(m)) waiting.push(m)
    next()
  }
  let next = () => {
    if (busy || !waiting.length) return
    busy = true
    s.send(last = waiting.shift()!)
  }
  let read = t.reader()
  let s = stream(
    o,
    o.provider.live + (joined ? joined.join(o.call!) : t.path(model)),
    joined ? [] : t.opening(set),
    (data) => {
      for (let said of read(data, model)) {
        if (said.start) {
          if (pending) withdraw()
          hearing = '', spoke = true, awaiting = false
          over = ended = unanswered = false
        }
        // Their words still heard once their turn ended are its own.
        if (said.hearing) {
          hearing += said.hearing
          let text = hearing
          if (o.told.hearing && said.key) {
            text = (partials.get(said.key) ?? '') + said.hearing
            partials.set(said.key, text)
          }
          o.told.hearing?.(text, said.key)
        }
        if (said.hearing && !ended && !over && meant(hearing) >= OVER) {
          over = true
          if (busy) s.send(t.cancel), hushed = true
          if (joined) s.send(joined.hush)
          o.told.over?.()
        }
        if (said.stopped) end()
        if (said.heard != undefined) {
          if (said.key) partials.delete(said.key)
          if (said.heard) o.told.heard?.(said.heard, said.key)
          else o.told.hearing?.('', said.key)
          heard = said.heard, unheard = false
          if (listening() && o.addressed?.(heard)) called = true
          if (pending && open(heard)) withdraw(), unanswered = true
          if (awaiting && !open(heard)) put()
          awaiting = false
          let h = held ?? []
          held = undefined
          for (let { run } of h) run()
        }
        if (said.aside) asides.add(said.aside)
        let spare = choosing ||
          scripted && said.of != undefined && asides.has(said.of)
        let audio = spare || !said.audio ? undefined : say(said.audio)
        if (audio) opens?.said(audio)
        if (audio && !hushed) {
          out(() => (pending = undefined, o.told.audio(audio)))
        }
        let text = spare || !said.said ? '' : spokenProse(said.said)
        if (text) out(() => o.told.said?.(text))
        if (said.plays) o.told.plays?.()
        if (said.spent) dollars += said.spent
        if (said.begun) {
          busy = true
          scripted = scripts.has(last!)
          choosing = last == heeding
          if (hushed) s.send(t.cancel)
        }
        if (said.busy && last) waiting.unshift(last), busy = true
        if (said.done) {
          out(() => o.told.done?.(), () => o.told.done?.())
          busy = hushed = false
          opens?.done()
          next()
        }
        if (said.error) o.told.lost?.(new Lost(said.error))
        let call = said.call
        if (call?.name == LISTEN.name) {
          called = listening() && answering
          if (pending) withdraw(), unanswered = true
          for (let m of t.answer(call.id, wording('Listening.'))) s.send(m)
        } else if (call?.name == HUSH.name) {
          listens = true
          if (pending) withdraw()
          let told = 'Silent: you only listen until you are addressed.'
          for (let m of t.answer(call.id, wording(told))) s.send(m)
        } else if (call?.name == ANSWER.name || call?.name == TALK.name) {
          // Asked to speak while it only listens, it is asked for its words.
          if (call.name == TALK.name) listens = false
          answering = true
          let speak = () => {
            for (let m of t.answer(call.id, wording('Say it now.'))) s.send(m)
            ask(pending = going)
          }
          out(speak, () => {
            let output = wording('Not asked: they went on talking.')
            for (let m of t.answer(call.id, output)) s.send(m)
          })
        } else if (call) {
          let answer = (output: Words, more = true) => {
            for (
              let m of t.answer(
                call.id,
                wording(output, `the ${call.name} tool`),
              )
            ) s.send(m)
            // While it listens, work on a turn it is not answering is
            // done without a word.
            if (more && (answering || !listening())) ask(going)
          }
          out(
            () => {
              pending = undefined
              o.told.call(call.name, call.args, answering || !listening())
                .catch((error) => ({
                  text: `That did not work: ${error?.message ?? error}`,
                  from: 'the system',
                }))
                .then(answer)
            },
            () =>
              answer({
                text: 'Not asked: they went on talking.',
                from: 'the system',
              }, false),
          )
        }
      }
    },
    (why) =>
      joined && (why.code == 1000 || why.code == 1001)
        ? o.told.ended?.()
        : o.told.lost?.(why),
  )
  // A response's own instructions stand in for the session's, so they say both.
  if (o.opens) {
    script(t.respond({
      instructions: `${set.instructions}\n\n${o.opens}`,
      tools: [],
    }))
  }
  return {
    send: (audio) => {
      if (s.closed() || !o.format) return
      bytes += audio.length
      if (opens) audio = opens.heard(audio)
      s.send(t.audio(hear(audio)))
      if (!sounds(audio, o.format)) {
        quiet += seconds(audio.length)
        return soon()
      }
      // Talking again before the answer plays, the caller is not done.
      quiet = 0
      if (pending) withdraw(), ended = false
    },
    say: (text, from) => script(t.respond({ text: wording(text, from) })),
    tell: (text, from) => {
      for (let m of t.tell(wording(text, from))) s.send(m)
    },
    spent: () => ({ seconds: seconds(bytes), dollars }),
    close: () => {
      s.close()
      return { seconds: seconds(bytes), dollars }
    },
  }
}

// A model that hears and speaks at once and takes its own turns, so nothing
// here ends a turn, asks for a response or stops one: what is left is
// keeping the words each side says as lines, timing each answer from the
// caller's last sound, and doing the work it hands over. Its audio comes as
// it is said, quiet included, and plays as it comes.
let duplexed = (o: Talks, t: Talker & Duplex): Talk => {
  let format = o.format
  if (!format || o.call != undefined) {
    throw new Error(`${o.provider.name}'s duplex model joins no call`)
  }
  let set = setup(t, o, format)
  // A session the caller's browser carries: the stream attaches to it.
  let attached = o.session
  // The talker's models after the one set up, newest first: a session
  // refused before it started, as by an account that may not use the newest
  // yet, is opened again on the next.
  let older = o.fallback == false
    ? []
    : t.models.slice(t.models.indexOf(set.model) + 1)
  if (set.backend && !t.backends.includes(set.backend.model)) {
    throw new Error(
      `${o.provider.name}'s ${set.model} hands no work to ${set.backend.model}`,
    )
  }
  // The stream's seconds, those its provider billed, and what its
  // backend's work cost; the milliseconds video was shared, and since when
  // it is.
  let bytes = 0, billed = 0, backed = 0
  let shared = 0, since: number | undefined
  // Each side's words in the line it is saying, each kept once that side
  // pauses: never ended by the other's words, which a transcript brings late
  // and out of step with the audio. And the caller's since the model last
  // handed work over.
  let hearing = '', saying = '', asked = '', latest = ''
  // The pieces each side's line came in, as the provider sent them.
  let heardParts: Fragment[] = [], saidParts: Fragment[] = []
  let part = (text: string, at?: Said['at']): Fragment =>
    at ? { text, start: at.start, end: at.end } : { text }
  // Whether the caller made a sound since the model last began to, and for
  // how many seconds they have been quiet.
  let spoke = false, quiet = 0, interrupted = false
  let stop = () => {
    if (!spoke) return
    spoke = false
    o.told.stopped?.(quiet)
  }
  // What the model is asked to say while the caller talks, sent once they
  // are `QUIET`: appended over their words, it can go unsaid.
  let talking = false, unsaid: (() => void)[] = []
  // The work it handed over that is not answered yet, by id: what it is asked
  // to say meanwhile is about the newest. Sent as about nothing, GPT-Live
  // left "I'm still working on that" unsaid.
  let under: string[] = []
  let transcripts = 0, audioFrames = 0
  let cancelHeard: (() => void) | undefined
  let cancelSaid: (() => void) | undefined
  let time = o.time ?? system
  let heard = () => {
    cancelHeard?.()
    cancelHeard = undefined
    let text = hearing.trim()
    let parts = heardParts
    hearing = '', heardParts = []
    if (text) o.told.heard?.(text, undefined, parts)
    if (text) asked += ' ' + text, latest = text
  }
  let heardPause = () => {
    if (!hearing || quiet < QUIET) return
    cancelHeard?.()
    cancelHeard = time.after(PAUSED * 1000, heard)
  }
  let said = () => {
    cancelSaid?.()
    cancelSaid = undefined
    let line = saying.trim()
    let parts = saidParts
    saying = '', saidParts = []
    if (!line) return
    let text = spokenProse(line)
    if (text) o.told.said?.(text, parts)
    o.told.done?.()
  }
  // GPT-Live has no transcript-done event. A reply can end with silence
  // on both sides and no next turn to settle its text.
  let spokenPause = () => {
    cancelSaid?.()
    cancelSaid = time.after(PAUSED * 1000, said)
  }
  // What is sent before the stream is ready, sent once it is.
  let held: string[] | undefined = attached ? undefined : []
  let send = (m: string) => held ? held.push(m) : s.send(m)
  // What a model that takes no words mid-stream is to say or know, given
  // with the next work it is answered.
  let later: string[] = []
  let tell = (text: string) =>
    t.say ? t.tell(text).forEach(send) : void later.push(text)
  // Its first words (`opens`): whether it has begun them, the seconds it has
  // been quiet since, and the seconds the caller's line ran before them.
  // Its audio comes as it is said, so they are over once it has spoken and
  // paused, or never began them. A model whose response ends (`done`) may
  // have sent them faster than they play, with no quiet after: they are
  // over once the line has run as long as they last (`said`, `played`).
  let opens = o.opens && !o.interruptible
    ? { began: false, quiet: 0, waited: 0, said: 0, played: 0, done: false }
    : undefined
  let { hear, say } = wiring(t, format)
  let spoken = (audio: Uint8Array) => {
    if (!opens) return
    if (sounds(audio, format)) opens.began = true, opens.quiet = 0
    else if (opens.began) opens.quiet += audio.length / perSecond(format)!
    if (opens.began) opens.said += audio.length / perSecond(format)!
    if (opens.quiet >= PAUSED) opens = undefined
  }
  let opened = (): ReturnType<typeof stream> => {
    let read = t.reader()
    let me: ReturnType<typeof stream> = stream(
      o,
      o.provider.live +
        (attached ? t.webrtc!.attach(attached) : t.path(set.model)),
      attached ? [] : t.opening(set),
      (data) => s == me && reading(read(data, set.model, set.backend?.model)),
      (why) => {
        if (s != me) return
        heard()
        said()
        o.told.lost?.(why)
      },
    )
    return me
  }
  let reading = (all: Said[]) => {
    for (let x of all) {
      if (x.ready && held) { for (let m of held.splice(0)) s.send(m) }
      if (x.ready) held = undefined
      if (x.hearing) {
        hearing += x.hearing
        heardParts.push(part(x.hearing, x.at))
        o.told.hearing?.(hearing, undefined, heardParts[0].start)
        heardPause()
        if (spoke && !interrupted && meant(hearing) >= OVER) {
          interrupted = true
          o.told.over?.()
        }
      }
      if (x.saying) {
        transcripts++
        saying += x.saying
        saidParts.push(part(x.saying, x.at))
        o.told.saying?.(saying, saidParts[0].start)
        spokenPause()
      }
      if (x.input) took(x.input)
      if (x.seconds) billed = Math.max(billed, x.seconds)
      if (x.audio) {
        audioFrames++
        let audio = say(x.audio)
        spoken(audio)
        let audible = sounds(audio, format)
        if (audible) {
          if (saying) spokenPause()
          stop()
        }
        // Beside a browser's own connection its audio plays there, so here
        // it only says it began.
        if (!attached) o.told.audio(audio)
        else if (audible) o.told.plays?.()
      }
      if (x.interrupted && !interrupted) {
        interrupted = true
        o.told.over?.()
      }
      if (x.done) {
        said()
        if (opens?.began) opens.done = true
      }
      // One refused event leaves the stream open: a stream that failed
      // closes, and is lost. Refused before it started, it opens again on
      // the next model (`older`).
      if (x.error) o.told.refused?.(x.error)
      let next = x.error && held && older.shift()
      if (next) {
        s.close()
        set = { ...set, model: next }
        s = opened()
        return
      }
      if (x.spent) backed += x.spent
      let call = x.call
      if (call) {
        stop()
        heard()
        Promise.resolve(o.told.call(
          call.name,
          call.args,
          !o.listening || !!o.addressed?.(latest),
        ))
          .catch((error) => ({
            text: `That did not work: ${error?.message ?? error}`,
            from: 'the system',
          }))
          .then((output) =>
            t.result(call.id, wording(output, `the ${call.name} tool`))
              .forEach(send)
          )
      }
      let id = x.delegated
      if (id) {
        stop()
        heard()
        let request = asked.trim()
        asked = ''
        if (!request) continue
        under.push(id)
        Promise.resolve(
          o.told.delegate?.(
            request,
            !o.listening || !!o.addressed?.(latest),
          ),
        )
          .catch((error) => ({
            text: `That did not work: ${error?.message ?? error}`,
            from: 'the system',
          }))
          .then((output) => {
            under.splice(under.indexOf(id), 1)
            if (output) {
              t.answer(
                id,
                [...later.splice(0), wording(output, 'the delegate')]
                  .join('\n\n'),
              ).forEach(send)
            }
          })
      }
    }
  }
  // The caller's audio heard: what it lasts, and whether they talk.
  let took = (audio: Uint8Array) => {
    bytes += audio.length
    if (sounds(audio, format)) {
      cancelHeard?.()
      cancelHeard = undefined
      if (!spoke) interrupted = false
      spoke = talking = true, quiet = 0
    } else {
      quiet += audio.length / perSecond(format)!
      if (!cancelHeard) heardPause()
    }
    if (talking && quiet >= QUIET) {
      talking = false
      for (let voice of unsaid.splice(0)) voice()
    }
  }
  let see = (source?: string) => {
    let now = time.now()
    if (since != undefined) shared += now - since
    since = source ? now : undefined
    tell(wording(
      source
        ? `The caller is sharing their ${source} with you now: you see what it shows.`
        : 'The caller stopped sharing what you saw. The last view may be out of date.',
    ))
  }
  let s = opened()
  let spent = () => {
    let seconds = Math.max(bytes / perSecond(format)!, billed)
    let rates = t.rates?.[set.model]
    let rate = rates?.audio ?? t.perMinute
    let seen = (shared + (since == undefined ? 0 : time.now() - since)) /
      60_000
    return {
      seconds,
      dollars: seconds / 60 * rate + seen * ((rates?.video ?? rate) - rate) +
        backed,
    }
  }
  if (o.opens) t.opens(o.opens).forEach(send)
  return {
    // Beside a browser's own connection the caller's audio goes there, and
    // what the provider heard of it comes back reflected (`Said.input`).
    send: (audio) => {
      if (s.closed() || attached) return
      let secs = audio.length / perSecond(format)!
      if (opens && !opens.began) {
        opens.waited += secs
        if (opens.waited >= SILENT) opens = undefined
      } else if (opens) {
        opens.played += secs
        if (opens.done && opens.played >= opens.said) opens = undefined
      }
      if (opens) audio = muted(audio, format)
      send(t.audio(hear(audio)))
      took(audio)
    },
    ...t.say ? {} : { wordless: true },
    say: (text, from) => {
      if (!t.say) return void later.push(wording(text, from))
      let transcript = transcripts, audio = audioFrames
      let waitingForQuiet = talking
      let speak = () => {
        waitingForQuiet = false
        t.say!(wording(text, from), under.at(-1)).forEach(send)
      }
      if (talking) unsaid.push(speak)
      else speak()
      return () => ({
        attached: !!attached,
        waitingForQuiet,
        outputTranscript: transcripts > transcript,
        outputAudio: audioFrames > audio,
      })
    },
    tell: (text, from) => tell(wording(text, from)),
    spent,
    see,
    close: () => {
      heard(), said()
      s.close(attached ? t.webrtc?.close : t.close)
      return spent()
    },
  }
}

/** What a provider answered a session's setup (`checkSetup`). */
export type Checked = {
  model: string
  /** the path under the provider's `live` the stream opened on */
  path: string
  /** whether the stream opened */
  opened: boolean
  /** the messages sent as it opened, as a stream or a call sends them */
  sent: string[]
  /** what the provider sent back, long strings cut and audio left out */
  said: string[]
  /** it said the session is set up (`Cue.ready`) */
  ready?: true
  /** what it refused, or how the stream was lost */
  error?: string
}

// How long a check waits: for an answer or another one, once a provider has
// said the session is set up or refused it, and in all.
let ANSWER_WAIT = 2000, SETTLED = 500, CHECK_WAIT = 10_000

// A provider's message as a check answers it.
let shortened = (data: unknown): string => {
  let text = data instanceof ArrayBuffer || ArrayBuffer.isView(data)
    ? new TextDecoder().decode(data)
    : String(data)
  try {
    return JSON.stringify(
      JSON.parse(text),
      (_, v) =>
        typeof v == 'string' && v.length > 200
          ? `${v.slice(0, 80)}… (${v.length} characters)`
          : v,
    )
  } catch {
    return text.slice(0, 200)
  }
}

/**
 * Whether a provider takes a session's setup: opens `model`'s stream, one of
 * `provider.turns` or of its talking models, sends what `turns` or `talk`
 * sends as it opens, no audio, and answers what came back. It ends once the
 * provider goes quiet, closes the stream or takes ten seconds. A provider
 * that says nothing of a setup it takes answers `opened` with no `error`.
 *
 * ```ts
 * import { checkSetup, DEEPGRAM } from '@yaks/speech'
 * import { clock, equal } from '@yaks/testing'
 * let on: Record<string, ((e: { data?: unknown }) => void)[]> = {}
 * let time = clock()
 * let checked = checkSetup({
 *   provider: DEEPGRAM,
 *   key: 'k',
 *   model: 'nova-3',
 *   time,
 *   open: () => ({
 *     send: () => {},
 *     close: () => {},
 *     addEventListener: (type, f) => void (on[type] ??= []).push(f),
 *   }),
 * })
 * on.open.forEach((f) => f({}))
 * await time.advance(2000)
 * let { opened, error } = await checked
 * equal([opened, error], [true, undefined])
 * ```
 */
export let checkSetup = (
  o: {
    provider: Provider
    key: string
    model: string
    /** names its hearing should expect, as a call's */
    words?: string[]
    open?: Open
    observe?: Observe
    time?: Clock
  },
): Promise<Checked> => {
  let { provider, model, key } = o
  // What a call from a browser streams.
  let format: Raw = { encoding: 'linear16', rate: 24_000 }
  let turn = provider.turns.find((t) => t.model == model)
  let path: string
  let sent: string[]
  let read: (
    data: unknown,
  ) => { ready?: true; error?: string; audio?: unknown }[]
  if (turn) {
    let wired = turn.wire ?? format
    let reader = turn.reader()
    path = turn.path(wired, model)
    sent = turn.opening(wired, model, o.words)
    read = (data) => [reader(data)]
  } else {
    let t = talkerOf(provider, model)
    if (!t) {
      let known = [
        ...provider.turns.map((t) => t.model),
        ...(provider.talk ?? []).flatMap((t) => t.models),
      ]
      throw new SpeechError(
        `${provider.title} streams no model ${model}: ${known.join(', ')}`,
        400,
      )
    }
    path = t.path(model)
    sent = t.opening(setup(t, {
      model,
      words: o.words,
      instructions: 'A check of this session’s setup: nobody is on the call.',
    }, format))
    let reader = t.reader()
    read = (data) => reader(data, model)
  }
  return new Promise((resolve) => {
    let time = o.time ?? system
    let said: string[] = []
    let opened = false, over = false
    let ready: true | undefined, refused: string | undefined
    let cancel: (() => void) | undefined
    let deadline: (() => void) | undefined
    let done = (lost?: Lost) => {
      if (over) return
      over = true
      cancel?.()
      deadline?.()
      s.close()
      let error = refused ?? lost?.message
      resolve({
        model,
        path,
        opened,
        sent,
        said,
        ...ready ? { ready } : {},
        ...error ? { error } : {},
      })
    }
    let wait = () => {
      cancel?.()
      cancel = time.after(
        ready || refused ? SETTLED : ANSWER_WAIT,
        () => done(),
      )
    }
    let open: Open = (url, keyed) => {
      let socket = (o.open ?? browser)(url, keyed)
      socket.addEventListener('open', () => {
        opened = true
        wait()
      })
      return socket
    }
    let s = stream(
      { provider, key, open, observe: o.observe },
      provider.live + path,
      sent,
      (data) => {
        if (over) return
        let cues = read(data)
        // A model that speaks at once sends audio for as long as it is open.
        if (cues.some((c) => c.audio)) return
        said.push(shortened(data))
        for (let c of cues) {
          ready ||= c.ready
          refused ??= c.error
        }
        wait()
      },
      done,
    )
    deadline = time.after(CHECK_WAIT, () => done())
  })
}
