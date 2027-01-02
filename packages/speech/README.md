# @yaks/speech

Speech to text, text to speech and speech to speech, with each provider given as
data: Deepgram, OpenAI, ElevenLabs, OpenRouter, Google and Gemini. One
implementation calls any provider described that way. The key is an argument;
nothing here reads the environment.

The terms the rest of this page uses:

- A **provider** (`Provider`) is one company's entry: where it answers, which
  models hear, speak and talk, what each costs, and how its requests and streams
  are worded.
- A **voice** (`Voice`) is one a provider speaks in: an `id` to pass as `voice`,
  a `name` and how it sounds (`about`).
- A **recording** is audio that is whole when it is sent. A **stream** hears or
  speaks audio as it goes, over a socket.
- A **talking model** is one that hears and speaks itself, in one stream.
- A **format** says how audio is coded: `{ encoding: 'mp3' }`, or raw samples,
  `{ encoding: 'mulaw' | 'linear16', rate }`.

```ts
import { DEEPGRAM, hear, speak } from '@yaks/speech'
import { equal } from '@yaks/testing'

// Stands in for Deepgram, so the example needs no key and no network.
let fetch = (url: string | URL | Request) =>
  Promise.resolve(
    String(url).includes('/v1/speak')
      ? new Response('audio', { headers: { 'content-type': 'audio/mpeg' } })
      : Response.json({
        metadata: { duration: 60 },
        results: {
          channels: [{ alternatives: [{ transcript: 'Call me' }] }],
          utterances: [
            { speaker: 0, transcript: 'Call me', start: 0.5, end: 1.25 },
          ],
        },
      }),
  )

let said = await speak({
  provider: DEEPGRAM,
  key: 'k1',
  text: 'x'.repeat(500),
  fetch,
})
equal(said.type, 'audio/mpeg')
equal(said.dollars, 0.015)

let heard = await hear({
  provider: DEEPGRAM,
  key: 'k1',
  audio: new Uint8Array([1]),
  type: 'audio/webm',
  fetch,
})
equal(heard.text, 'Call me')
equal(heard.turns, [{ speaker: 0, text: 'Call me', from: 0.5, to: 1.25 }])
equal(heard.dollars, 0.0043)
```

## Providers

- `DEEPGRAM`: Nova-3 hears a recording and tells its speakers apart, Flux hears
  a call and says when a speaker's turn ends, and Aura-2 speaks. It has no model
  that talks.
- `OPENAI`: gpt-transcribe hears a recording and a call's turns,
  gpt-realtime-2.1-mini speaks, reading a line aloud on a realtime stream (a
  file comes as a WAV of its 24 kHz PCM, a call's μ-law as it is said),
  gpt-realtime-2.1 and its mini hear and speak in one stream (`talk`), and
  gpt-live-1.2 hears, sees and speaks at once, taking its own turns.
- `ELEVENLABS`: v4 speaks unless v4 Turbo, Flash v2.5, v3 Conversational or
  Multilingual v2 is asked for, Scribe v3 hears a recording and Scribe v3 Live a
  stream, each telling its speakers apart, and the account keeps voices of its
  own, designed from a description or cloned from recordings. It hears no call
  and has no model that talks. Its key goes in its own header, `xi-api-key`
  (`header`).
- `OPENROUTER`: MAI-Transcribe 2.5 hears a recording and tells its speakers
  apart, at $0.10 an hour. It hears no stream and does not speak (`speak` is
  absent, and `speak` refuses it).
- `GOOGLE`: Google's models on Vertex AI. Gemini Transcribe 1 hears a recording
  and tells its speakers apart, Gemini Transcribe Live 1 hears a call's turns,
  Gemini 3.8 Flash-Lite TTS speaks unless Flash TTS is asked for, and Gemini 3.8
  Live hears and speaks at once, taking its own turns. It is asked in a Google
  Cloud project (`placed`), with a service account's short-lived token as the
  key.
- `GEMINI`: the Gemini API's own Live models, on an API key sent as
  `x-goog-api-key`. Gemini Live 1 (`gemini-live-1`) talks a turn at a time and
  is priced by the token; Gemini Live Duplex 1 (`gemini-live-duplex-1`) hears
  and speaks at once, at $0.09 a minute with silence counted, its thinking
  billed by the token. It hears no recording and speaks no text (`hear` and
  `speak` are absent).

## Speaking

`speak({provider, key, text, voice?, format?, speed?, model?})` answers the
audio as it streams (`body`), its media type, and what it cost in `dollars`.
`model` is one of `provider.speak.models`, each priced by the thousand
characters, the first by default (`speakerOf`). `format` is `{encoding: 'mp3'}`
(the default) or raw samples, `{encoding: 'mulaw' | 'linear16', rate}`, which
come without a container, ready for a phone call. μ-law comes without the
silence a provider pads a clip with, but 50 ms at each end (`trimmed`), so
sentences said one clip at a time follow each other as closely at any speed.

`speed` is a multiple of the provider's own pace (1 by default), held within the
`speeds` each provider declares for speaking and for talking
(`paced(speeds, speed)`): Aura-2 0.7 to 1.5, the realtime models 0.25 to 1.5;
GPT-Live has only its own.

```ts
import { DEEPGRAM, OPENROUTER, paced, speak, spokenProse } from '@yaks/speech'
import { equal, throws } from '@yaks/testing'

equal(paced(DEEPGRAM.speak!.speeds, 9), 1.5)
// Bracketed stage directions are not said.
equal(spokenProse('[laughs] Hello').trim(), 'Hello')
await throws(
  () => speak({ provider: OPENROUTER, key: 'k1', text: 'Hi' }),
  'does not speak',
)
```

## Hearing a recording

`hear({provider, key, audio, type})` answers a recording's `text`, its `turns`,
its length in `seconds`, and `dollars`. `provider.hear.bytes` is the largest
recording it hears: 2 GB on Nova-3, whose `audio` may be a stream sent as it is
read, and 25 MB on gpt-transcribe.

A **turn** is what one speaker said up to a pause or another's voice:
`{speaker, text, from?, to?}`, `from` and `to` the seconds into the audio it
took, where the provider says. `speaker` numbers the voices a provider tells
apart from 0; `provider.hear.speakers` and each of `provider.turns`' `speakers`
say whether it tells them apart, and one that does not answers every turn as
speaker 0 (a recording's words as one turn). Nova-3 and Scribe v3 tell a
recording's and a stream's speakers apart; Flux and OpenAI's models tell none
apart. `heard(entry, seconds)` prices seconds on any of them.

`@yaks/speech/effects` runs `speech_hear`, which hears a stored upload whole and
writes each turn as a `heard_turn` row and `heard` last
(`@yaks/speech/hearing`), where the host lends `listen`: the bytes, the provider
and who pays.

`hearing{tried}` is written before the provider is asked. A run cut off after
that may have been charged, so the next one fails the hearing and says so, and
only asking again hears the recording again.

## Hearing a stream

`turns({provider, key, format, told, model?})` hears audio as it streams, on one
of `provider.turns` (`streamOf(provider, model)`, the first by default: Flux on
Deepgram, the quickest to tell a call's turn has ended; Nova-3 there tells
speakers apart). `send` takes raw samples; `told.start()` fires when the speaker
starts a turn (stop whatever is playing to them), `told.end(turn)` when they
finish one, and `told.lost(why)` when the stream drops, `why` a `Lost`.
`spent()` answers the seconds heard so far and their cost, `close()` ends the
stream at once answering the same, and `end()` answers it once the provider has
told the turns it was still hearing and closed. Each entry's `reader()` makes
what reads one stream's messages, so Nova-3 keeps a turn's words until a pause
or another speaker ends it.

```ts
import { DEEPGRAM, type Turn, turns } from '@yaks/speech'
import { equal } from '@yaks/testing'

// A stand-in for the provider's socket, so the example runs offline.
let on: Record<string, ((event: { data?: unknown }) => void)[]> = {}
let sent: unknown[] = []
let open = () => ({
  send: (data: string | Uint8Array) => void sent.push(data),
  close: () => {},
  addEventListener: (
    type: string,
    listener: (event: { data?: unknown }) => void,
  ) => void (on[type] ??= []).push(listener),
})
let fire = (type: string, data?: string) =>
  on[type]?.forEach((listener) => listener({ data }))

let ended: Turn[] = []
let stream = turns({
  provider: DEEPGRAM,
  key: 'k1',
  format: { encoding: 'mulaw', rate: 8000 },
  open,
  told: {
    start: () => {},
    end: (turn) => void ended.push(turn),
    lost: () => {},
  },
})
fire('open')
stream.send(new Uint8Array(8000))
fire('message', JSON.stringify({ type: 'TurnInfo', event: 'StartOfTurn' }))
fire(
  'message',
  JSON.stringify({
    type: 'TurnInfo',
    event: 'EndOfTurn',
    transcript: 'Book it',
    audio_window_start: '0.25',
    audio_window_end: '1.0',
  }),
)
equal(ended, [{ speaker: 0, text: 'Book it', from: 0.25, to: 1 }])
equal(stream.close().seconds, 1)
```

## Talking

A talking model is **`Turned`**, taking a turn when it is told one ended, or
**`Duplex`**, hearing and speaking at once.

`talk({provider, key, format, instructions, tools?, model?, voice?, speed?, opens?, told})`
is a model that hears and speaks itself, `model` one of a `provider.talk`
entry's (`talkerOf(provider, model)`; the first by default), which is `Turned`
or `Duplex`. A `Turned` one (the realtime models) takes a turn as it is told
here. `send` takes the caller's raw samples; `told.audio(bytes)` is what to play
them, `told.over()` that they talked over the model and what plays should stop
(once their words say something, `meant`: an "okay", a laugh or a noise lets it
go on, and the response under way is cancelled), `told.stopped()` ends their
turn, when the model hears it end or once they are quiet 0.7 s. What the model
says to it waits for their words, and is not said when they stopped where a
sentence goes on (`open`: "the", "is", "um", a comma), when the model calls the
stream's own `listen` tool, or when they talk again before it plays; a turn left
unanswered is answered once they have been quiet 5 s. `words` are what its
hearing should expect, such as the names it is called by and the apps and people
a caller may say. OpenAI's transcription takes them as `keywords`, Gemini's as
`customVocabulary`, and GPT-Live, which takes no list, in its instructions;
`turns` takes them too. Deepgram's `keyterm` is billed by the minute, so none is
sent. `written(line, words)` writes each dotted word as given however it sounded
(`yaks dot app` as `yaks.app`), for what either side said. `told.heard` and
`told.said` are each side's words, and `told.call(name, args)` answers a tool
the model asked for with its output, before it goes on, and `told.done()` ends
each of its responses. `say(text)` asks it to say something, and `tell(text)`
tells it something it knows from now on without answering it; `spent()` answers
the seconds heard and what the stream cost so far, and `close()` ends it
answering the same, each response priced at its model's rates, or the stream's
when it names none. A provider without the model refuses.

```ts
import { OPENAI, talk } from '@yaks/speech'
import { equal } from '@yaks/testing'

// A stand-in for the provider's socket, so the example runs offline.
let on: Record<string, ((event: { data?: unknown }) => void)[]> = {}
let sent: unknown[] = []
let open = () => ({
  send: (data: string | Uint8Array) => void sent.push(data),
  close: () => {},
  addEventListener: (
    type: string,
    listener: (event: { data?: unknown }) => void,
  ) => void (on[type] ??= []).push(listener),
})
let fire = (type: string, data?: string) =>
  on[type]?.forEach((listener) => listener({ data }))

let words: string[] = []
let audio: number[] = []
let stream = talk({
  provider: OPENAI,
  key: 'k1',
  format: { encoding: 'mulaw', rate: 8000 },
  voice: 'cedar',
  instructions: 'Answer briefly.',
  tools: [{ name: 'book', description: 'Book a table', parameters: {} }],
  open,
  told: {
    heard: (text) => void words.push(text),
    said: (text) => void words.push(text),
    audio: (bytes) => void audio.push(...bytes),
    over: () => {},
    stopped: () => {},
    call: () => Promise.resolve('booked'),
    done: () => {},
    lost: () => {},
  },
})
fire('open')
fire(
  'message',
  JSON.stringify({
    type: 'conversation.item.input_audio_transcription.completed',
    transcript: ' Hello ',
  }),
)
fire(
  'message',
  JSON.stringify({ type: 'response.output_audio.delta', delta: 'AwQ=' }),
)
fire(
  'message',
  JSON.stringify({
    type: 'response.output_audio_transcript.done',
    transcript: 'Hi.',
  }),
)
equal(words, ['Hello', 'Hi.'])
equal(audio, [3, 4])
stream.close()
```

### When a `Turned` model speaks

- A `Turned` model asked only to listen calls the stream's `stay_silent`, or
  listens always (`listening`, as in a room of several people). Each turn still
  reaches it once its words are heard, but put as a choice of tools, never
  words, with a reminder that letting it pass (`listen`) is the usual choice:
  whatever it writes beside its choice is never said, and work it does with its
  tools on such a turn is done without a word after. It speaks only by calling
  `answer`, or `talk` to stop listening (not offered when it listens always). A
  turn whose words are said to it (`addressed(words)`, such as naming it) is
  answered in words, and its name said alone, let go on, carries to the next
  turn; no turn is answered for it after a pause.
- Asked to say given words (`opens`, `say`), a `Turned` model answers with no
  tool, and only its answer plays: gpt-realtime-2.1-mini sometimes says such
  words twice in one response, as a part before its answer and the answer.

`meant(text)` counts the words that say something, `open(text)` says whether a
sentence goes on, and `heardAs(text, name)` whether a name is among the words,
however its vowels were heard:

```ts
import { heardAs, meant, open } from '@yaks/speech'
import { equal } from '@yaks/testing'

equal(meant('okay'), 0)
equal(open('I want to'), true)
equal(open('Book it.'), false)
equal(heardAs('ask Rebacca now', 'Rebecca'), true)
```

### The first words

- `opens` is what the model is asked for as its first words: how to greet, in
  words of its own, or `exactly(words)` for set ones. Either kind of model is
  asked once as the stream opens, and the caller's audio reaches it as a quiet
  line (`muted`) until they have played: a hello the caller says over them, or
  the sound of the line picking up, is no turn for the model to answer with a
  greeting of its own. A `Turned` model writes them faster than they are said,
  so they have played once the line has run as long as they last; a `Duplex` one
  has said them once it spoke and was quiet 0.6 s. A model that begins none in 6
  s hears the caller anyway. A call the provider's own line carries is asked for
  them too, its audio heard throughout.
- `ahead(format, open)` (`@yaks/speech/ahead`) opens a talking model's stream
  before its line, as while a phone rings: its first words are kept, and play
  the moment the line joins (`join`).
- `first(format)` is that rule for whoever speaks a call's first words
  themselves, as a call around `turns` and `speak` does: `said(audio)` takes the
  words' audio as it is given to the line and `done()` that it all was, and
  `heard(audio)` answers the caller's audio as the listener should get it, quiet
  until the words have played.

```ts
import { first } from '@yaks/speech'
import { equal } from '@yaks/testing'

let opening = first({ encoding: 'mulaw', rate: 8000 })
opening.said(new Uint8Array(8000)) // one second of words
opening.done()
let caller = new Uint8Array(4000) // half a second of the caller
equal(opening.heard(caller)[0], 0xff) // quiet while the words play
equal(opening.heard(caller)[0], 0) // their own audio once a second has run
```

### A `Duplex` model

A `Duplex` one (gpt-live-1.2, gemini-3.8-live) hears and speaks at once and
takes its own turns: it yields to the caller and waits through their pauses
itself, and its audio comes as it is said, quiet and all, so nothing here stops
it, ends a turn or asks for a response. Nothing is sent before its session
started. Its words come a few at a time and are kept as lines, each side's
ending when the other speaks; an answer's first sound ends the caller's turn as
`told.stopped(ago)`, `ago` seconds back to their last sound. A model that stops
where the caller talked over it (`interrupted`, Gemini's) stops what plays
(`told.over`), and one whose response ends (`done`) may have sent its first
words faster than they play, which are over once the line has run as long. Its
tools are whoever runs the call: work it hands over goes to
`told.delegate(request)`, the caller's words since it last did, and what that
answers it says in its own words, as it does what `say` asks. Given a `backend`
(`{model, instructions, tools}`, one of the entry's `backends`: gpt-6-luna or
gpt-6.2-sol), it hands its work to that larger model on the provider's side
instead, which searches the web itself and calls `tools` through
`told.call(name, args)`, each answer letting its work go on. It is priced by the
minute, and its backend by the token.

Gemini Live 1 ends its turns itself, so it is a `Duplex` entry too. Gemini Live
Duplex 1 takes no words once its session is on (`Talk.wordless`): its greeting
is in its instructions, what `say` and `tell` are given goes with the next work
it is answered, and it fills its own waits. So a goodbye at a call's time limit
goes unsaid.

## Checking a setup

`checkSetup({provider, key, model, words?})` opens `model`'s stream, one of
`provider.turns` or of its talking models, sends what `turns` or `talk` sends as
it opens, no audio, and answers `{path, opened, sent, said, ready?, error?}`.
`said` is what the provider sent back. A setup it refuses, or a stream it
closes, is `error`. A change to what a setup sends is checked this way against
the provider itself, since a fake socket takes anything.

## Phone calls over SIP

A call the provider's own line carries, sent to it over SIP, never passes its
audio here. `talk.calls.rang(event)` reads the provider's webhook for the call's
`id` and SIP `headers`; `accept({provider, key, call, …})` picks it up with the
model set up as `talk` sets one up, and `reject` and `hangup` end it.
`talk({…, call})` then joins it instead of streaming: no `format`, nothing to
`send` and no `told.audio`; the caller talking over the model stops what plays
on the line, `told.plays()` says the model's audio began playing, and
`told.ended()` that the call ended (its stream closed cleanly). OpenAI may close
it another way as the caller hangs up, which is `told.lost(why)` with the `code`
it closed with: `hangup` then answers false, since the call was no longer held.
Its audio never heard here, a turn ends only when the model hears it end, and
what the model says plays before the turn's words are heard. OpenAI's realtime
models take calls this way.

```ts
import { accept, OPENAI } from '@yaks/speech'
import { equal } from '@yaks/testing'

let call = OPENAI.talk![0].calls!.rang({
  type: 'realtime.call.incoming',
  data: {
    call_id: 'rtc_1',
    sip_headers: [{ name: 'X-Yak-Call', value: 'sealed' }],
  },
})
equal(call, { id: 'rtc_1', headers: { 'x-yak-call': 'sealed' } })

let asked = ''
await accept({
  provider: OPENAI,
  key: 'k1',
  call: 'rtc_1',
  voice: 'marin',
  instructions: 'Take a message.',
  fetch: (url) => {
    asked = String(url)
    return Promise.resolve(new Response())
  },
})
equal(asked, 'https://api.openai.com/v1/realtime/calls/rtc_1/accept')
```

## Sockets, wire audio and places

- A stream's `open(url, {authorization, protocols})` makes its socket: by
  default the platform's `WebSocket`, offering the key as the provider's
  subprotocols; a host whose sockets take headers sends `authorization`.
  Google's streams take the key in no other way.
- Opening a stream is one call to an outside service
  ([@yaks/outside](../outside/README.md)), told to `observe`. It is tried once,
  and a stream that opened never starts again by itself. One that never opened
  is told as a `Lost` whose `counted` says an observer heard of it, so a
  reporter adds nothing; a refusal by HTTP status (a 4xx but 429) is not
  counted, and neither is a stream lost after it opened. Report either in your
  own words with `new Lost(words, why)`, which keeps `code` and `counted`.
- A stream that carries audio of its own (`wire`: Google's hear 16 kHz PCM and
  speak 24 kHz) has the caller's turned into it and its own turned back into the
  call's format (`recoded(from, to)`, μ-law or 16-bit PCM at any rate).
- A provider asked in a place of its account's own (`placed(place)`, Google's
  project) is asked with a key the host makes from the account's credential and
  placed where the account says.

## Voices

- `provider.speak.voices` (and `provider.talk.voices`) list the voices it speaks
  in, each an `id` to pass as `voice`, a `name` and how it sounds (`about`).
- `voices({provider, key})` lists the voices the key's account speaks in, page
  after page, where the provider keeps them per account (`provider.voices`):
  ElevenLabs' premade voices and those the account designed, cloned or added,
  each with a `sample` to play. Another provider answers its own `speak.voices`.
- `design({provider, key, description, text?})` designs voices from words saying
  how one sounds, each a `Design`: its `id`, and a sample saying `text` (or
  words the provider picks) as `audio` bytes of `type`, `seconds` long.
  `keep({provider, key, design, name, description})` keeps one as a voice of the
  account's, and `clone({provider, key, name, samples, description?})` makes one
  from recordings (`Blob`s); both answer the new voice's id. A provider that
  makes no voices (`provider.make`) refuses, and one whose plan does not allow
  cloning refuses with its reason.

```ts
import { clone, DEEPGRAM, design, ELEVENLABS, keep, voices } from '@yaks/speech'
import { equal, throws } from '@yaks/testing'

equal(await voices({ provider: DEEPGRAM, key: 'k1' }), DEEPGRAM.speak!.voices)

let fetch = (url: string | URL | Request) =>
  Promise.resolve(Response.json(
    String(url).includes('/design')
      ? {
        previews: [{
          generated_voice_id: 'd1',
          audio_base_64: 'AQI=',
          duration_secs: 2,
        }],
      }
      : { voice_id: 'v1' },
  ))
let account = { provider: ELEVENLABS, key: 'k1', fetch }

let [made] = await design({ ...account, description: 'A calm narrator' })
equal([made.id, made.type, made.seconds], ['d1', 'audio/mpeg', 2])
equal(
  await keep({
    ...account,
    design: made.id,
    name: 'Narrator',
    description: 'Calm',
  }),
  'v1',
)
equal(
  await clone({ ...account, name: 'Ada', samples: [new Blob(['audio'])] }),
  'v1',
)
await throws(
  () => design({ provider: DEEPGRAM, key: 'k1', description: 'Calm' }),
  'makes no voices',
)
```

`@yaks/speech/voices` sorts voices by language, for a page that offers them.
`byLanguage(voices, languages)` sorts them, `byLanguageTag` groups them,
`inLanguage(voices, languages)` keeps the first language's, `inTheirLanguage`
does the same around the voice picked now, and `speaksIn(voice, tag)` asks of
one; a voice with no `language` counts as English.

```ts
import { byLanguageTag, inLanguage, speaksIn } from '@yaks/speech/voices'
import { equal } from '@yaks/testing'

let list = [
  { id: 'ash', name: 'Ash', about: 'Warm' },
  { id: 'sol', name: 'Sol', about: 'Bright', language: 'es' },
]
equal(speaksIn(list[0], 'en'), true)
equal(inLanguage(list, ['es']).map((v) => v.id), ['sol'])
equal(byLanguageTag(list).map(([tag]) => tag).sort(), ['', 'es'])
```

`@yaks/speech/choices` holds what a host offers for its calls. Each function is
told which providers are on, and knows nothing of keys: `setupOf(on, picked)`
answers how a call is heard, answered and spoken once some of it is picked,
`offered` what a settings page shows, and `calls` what `CallsCard` shows.

```ts
import { setupOf } from '@yaks/speech/choices'
import { equal } from '@yaks/testing'

let setup = setupOf((p) => p.name == 'openai', { voice_speed: 'relaxed' })
equal([setup.provider.name, setup.talks, setup.speed], ['openai', true, 1])
```

## Sound effects

`@yaks/speech/provider` is the `ProviderFacet` (@yaks/model) a host's config
names to serve ElevenLabs' sound effects as the model provider `elevenlabs`,
with `{"key": {"secret": NAME}}` as its options. `eleven_text_to_sound_v3` makes
one MP3 from the latest message, and its `input` takes `duration` (0.5 to 30
seconds), `loop` and `prompt_influence`. A clip costs $0.12 a minute: a request
that names no `duration` is quoted at 30 seconds and charged at the length of
what came back.

```ts
import type { Lent } from '@yaks/model'
import { available, hosts, providers } from '@yaks/speech/provider'
import { equal } from '@yaks/testing'

let { elevenlabs } = providers({} as Lent, { key: 'k1' })
let ask = { model: 'eleven_text_to_sound_v3', items: [], tools: [] }
equal(elevenlabs.quote?.({ ...ask, input: { duration: 5 } }, 1), {
  dollars: 0.01,
  tokens: 0,
})
equal([available({}), hosts()], [false, ['api.elevenlabs.io']])
```

## Prices and balance

- `spoken(provider, text, model?)` and `heard(provider, seconds)` price speech
  before it is asked for.
- `balance({provider, key})` is the credit left on the account, in dollars, or
  undefined where the provider does not say.

```ts
import { balance, DEEPGRAM, heard, spoken } from '@yaks/speech'
import { equal } from '@yaks/testing'

equal(spoken(DEEPGRAM, 'x'.repeat(500)), 0.015)
equal(heard(DEEPGRAM.hear!, 60), 0.0043)

let fetch = (url: string | URL | Request) =>
  Promise.resolve(Response.json(
    String(url).endsWith('/projects')
      ? { projects: [{ project_id: 'a' }] }
      : { balances: [{ amount: 199.5 }] },
  ))
equal(await balance({ provider: DEEPGRAM, key: 'k1', fetch }), 199.5)
```

## Audio helpers

`mulawed(from, to)` turns a stream of 16-bit PCM into μ-law at a lower rate, and
`trimmed(rate, keep?)` takes the silence off both ends of a μ-law stream;
`base64` and `unbase64` carry audio in JSON. `recoded(from, to)` converts raw
samples between codings and rates, `mulawOf` and `linearOf` convert one sample,
`sounds` says whether audio holds more than quiet, `muted` is as much quiet as
the audio given, and `wav(rate)` puts a WAV header on a stream.

```ts
import {
  base64,
  linearOf,
  mulawOf,
  muted,
  recoded,
  sounds,
  unbase64,
  wav,
} from '@yaks/speech'
import { equal } from '@yaks/testing'

let mulaw = { encoding: 'mulaw' as const, rate: 8000 }
let linear = { encoding: 'linear16' as const, rate: 8000 }
equal(linearOf(mulawOf(0)), 0)
equal(recoded(mulaw, linear)(new Uint8Array([0xff])), new Uint8Array(2))
let quiet = muted(new Uint8Array(3), mulaw)
equal(sounds(quiet, mulaw), false)
equal(unbase64(base64(quiet)), quiet)

let file = new Blob(['abcd']).stream().pipeThrough(wav(8000))
equal((await new Response(file).arrayBuffer()).byteLength, 48)
```

## Refusals

A refusal rejects with `SpeechError`, carrying the provider's HTTP `status` and
its words; `retry` is true for a 429, a 5xx, or no answer at all.

```ts
import { DEEPGRAM, speak, type SpeechError } from '@yaks/speech'
import { equal, throws } from '@yaks/testing'

let error = await throws(
  () =>
    speak({
      provider: DEEPGRAM,
      key: 'k1',
      text: 'Hi',
      fetch: () => Promise.resolve(new Response('nope', { status: 429 })),
    }),
  'answered 429',
) as SpeechError
equal([error.status, error.retry], [429, true])
```

## How a persona speaks

`@yaks/speech/vocab` declares `speech{voice, pace, model, backend, speaker}`,
which any [persona](../persona/README.md) carries: the voice it speaks in (an
id, which names its provider), how fast (by the host's name for a pace), the
model that answers it on a call, the larger model that model hands a hard
request to, and the model that says the answers aloud where the answering model
does not talk. Each is an id the host knows. `speechFrom(persona, base, …)`
reads it: each property is the first row's in the chain that holds it, so a
persona without one takes its base persona's, and one none of them holds is
absent, for the host to choose. yaks.app's Operator keeps its voice this way.

```ts
import { speechFrom } from '@yaks/speech'
import { equal } from '@yaks/testing'

let own = { speech: { voice: 'ash' } }
let base = { speech: { voice: 'sol', pace: 'brisk' } }
equal(speechFrom(own, base), { voice: 'ash', pace: 'brisk' })
```

`@yaks/speech/ui` draws two cards of [@yaks/ui](../ui/README.md)'s parts.
`VoiceCard` is where a persona's people pick how it sounds. Its host says what
is offered (`Offer`): the voice picked now and each voice it may pick, with what
it is like, and the paces, each list holding the one picked. Voices in `more`,
and those of other languages in `others`, fold under "More voices". `sample(id)`
is where a voice's sample plays from. It posts `voice` and `voice_speed`.
`CallsCard` is where the host's admin picks how every persona's calls are
answered (`Calls`): the ways to answer, who takes a hard request, and the models
that say answers where a provider has several, each named by its id over what
choosing it means. It posts `voice_model`, `voice_backend` and `voice_speaker`.
The host's form holds each card, so where they go is the host's.

```ts
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { VoiceCard } from '@yaks/speech/ui'
import { match } from '@yaks/testing'

let card = renderToStaticMarkup(h(VoiceCard, {
  name: 'Ada',
  offer: {
    setup: { voice: 'ash', pace: 'brisk' },
    voices: [{ id: 'ash', name: 'Ash', about: 'Warm' }],
    paces: [{ id: 'brisk', name: 'Brisk', about: 'Fast' }],
  },
  sample: (id) => `/voices/${id}.mp3`,
}))
match(card, /name="voice_speed"/)
```

## A call's conversation

A **call** is a conversation on a **line** (`Line`): what its frames mean, and
the frames that play audio and stop it. `Line` of [@yaks/phone](../phone) fits.
`converse` runs one around a model that reads and writes: each turn it hears
goes to `ask`, and what is written back is spoken a sentence at a time.
`talking` runs one on a talking model, which calls its `names.ask` tool for what
it does not know. Both answer a `Call`: the host hands it the answer with
`answered`, and `ended` resolves once the call is over.

The host lends the rest (`Around`): the socket, `charge` and `done` for what the
call used, `hangup`, and `report` for every failure. A line that drops is
reported lost only when no stream opens again for the same `call` in this
process within `RESUMED` milliseconds; `dropped(call)` says when it dropped.
Where the host lends `held`, it is asked as the line drops, and a call that was
already over is not reported.

```ts
import { converse } from '@yaks/speech/converse'
import { equal } from '@yaks/testing'

let hear: Record<string, (event: { data?: unknown }) => void> = {}
let asked: string[] = [], ended: string[] = []
let turn = (_text: string) => {}
let call = converse({
  call: 'c1',
  hello: '',
  stream: {
    wire: {
      send: () => {},
      close: () => {},
      addEventListener: (type, f) => void (hear[type] = f),
    },
    line: {
      format: { encoding: 'mulaw', rate: 8000 },
      frame: (data) => data == 'bye' ? { stop: true } : {},
      play: () => '',
      clear: () => '',
    },
  },
  listen: (told) => {
    turn = (text) => told.end({ speaker: 0, text })
    let spent = () => ({ seconds: 0, dollars: 0 })
    return { send: () => {}, spent, close: spent }
  },
  say: () => Promise.resolve(new Response('audio').body!),
  ask: async (text) => void asked.push(text),
  charge: async () => {},
  done: async (used) => void ended.push(used.ended),
  hangup: async () => {},
  report: (error) => {
    throw error
  },
})
turn('Is it ready?')
equal([asked, call.waiting()], [['Is it ready?'], true])
hear.message({ data: 'bye' })
await call.ended
equal(ended, ['stop'])
```

## Phone system bridge

`@yaks/speech/service` connects an Asterisk AudioSocket line to OpenAI's talking
model (gpt-live-1.2 unless `audioSocket.model` names another).
`call(socket,
line, signal, heard?)` bridges one connection, and
`service(host, options,
signal)` listens on `127.0.0.1` at `audioSocket.port`
while its signal is open, a call per connection. A call gets the configured
`instructions` and `greeting` and no tools. It refuses to start without a `key`
and `instructions`, and needs Deno.

```ts
import { service } from '@yaks/speech/service'
import { throws } from '@yaks/testing'

// With no line configured there is nothing to serve.
await service({}, {}, new AbortController().signal)
await throws(
  () =>
    service(
      {},
      { audioSocket: { port: 9019, key: '', instructions: '' } },
      new AbortController().signal,
    ),
  'needs a model key',
)
```

## Limits

- Keys are passed in; storing and choosing them is the caller's.
- Nothing here plays or records audio. The host moves the bytes.
- Which providers hear streams, speak or talk differs; see
  [Providers](#providers). Asking one for what it lacks refuses.
- Prices are the ones each entry declares, and `dollars` is computed from them.

## Exports

| import                  | has                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `@yaks/speech`          | the providers, speaking, hearing, talking, calls, voices, audio, `speechFrom`, `SpeechError`         |
| `@yaks/speech/call`     | `carry`: a call's line, its timing, charges and end; `Around`, `Call`, `Line`, `plain`, `dropped`    |
| `@yaks/speech/converse` | `converse`: a call around a model that reads and writes                                              |
| `@yaks/speech/talking`  | `talking`: a call a talking model hears and speaks                                                   |
| `@yaks/speech/voices`   | sorting and filtering voices by language                                                             |
| `@yaks/speech/choices`  | the voices, paces and models a host offers for its calls, and `setupOf`, told which providers are on |
| `@yaks/speech/vocab`    | the `speech` component's vocabulary                                                                  |
| `@yaks/speech/ui`       | `VoiceCard`, `CallsCard`                                                                             |
| `@yaks/speech/service`  | `call`, `service`: the AudioSocket phone bridge                                                      |
| `@yaks/speech/provider` | `providers`, `hosts`, `available`: ElevenLabs sound effects as a model provider                      |

`@yaks/speech/vocab` exports `docs`, the vocabulary documents a graph loads:

```ts
import { docs } from '@yaks/speech/vocab'
import { loadVocab } from '@yaks/vocab'
import { ok } from '@yaks/testing'

ok(loadVocab(docs).comp('speech'))
```

## Checking a setup

`./speech-setup` opens a provider's stream as a call would, sends no audio and
answers what came back. A host routes it to its owner alone.
