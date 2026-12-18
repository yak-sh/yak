# @yaks/speech

Speech to text, text to speech and speech to speech, with each provider given as
data. A `Provider` says where it answers, which models hear, speak and talk,
what each costs, and how its requests and streams are worded, all in its own
entry; one implementation calls any provider described that way. The key is an
argument; nothing here reads the environment.

- `DEEPGRAM`: Nova-3 hears a recording and tells its speakers apart, Flux hears
  a call and says when a speaker's turn ends, and Aura-2 speaks. It has no model
  that talks.
- `OPENAI`: gpt-transcribe hears a recording and a call's turns,
  gpt-realtime-2.1-mini speaks, reading a line aloud on a realtime stream (a
  file comes as a WAV of its 24 kHz PCM, a call's μ-law as it is said),
  gpt-realtime-2.1 and its mini hear and speak in one stream (`talk`), and
  gpt-live-1.2 hears, sees and speaks at once, taking its own turns.
- `ELEVENLABS`: Multilingual v2 speaks unless Flash v2.5, v4 Turbo, v3
  Conversational or v4 is asked for, Scribe v2 hears a recording and tells its
  speakers apart, and the account keeps voices of its own, designed from a
  description or cloned from recordings. It hears no stream and has no model
  that talks. Its key goes in its own header, `xi-api-key` (`header`).
- `OPENROUTER`: MAI-Transcribe 2.5 hears a recording and tells its speakers
  apart, at $0.10 an hour. It hears no stream and does not speak (`speak` is
  absent, and `speak` refuses it).
- `GOOGLE`: Google's models on Vertex AI. Gemini Transcribe 1 hears a recording
  and tells its speakers apart, Gemini Transcribe Live 1 hears a call's turns,
  Gemini 3.8 Flash-Lite TTS speaks unless Flash TTS is asked for, and Gemini 3.8
  Live hears and speaks at once, taking its own turns. It is asked in a Google
  Cloud project (`placed`), with a service account's short-lived token as the
  key.

## Speaking and hearing

- `speak({provider, key, text, voice?, format?, speed?, model?})` answers the
  audio as it streams (`body`), its media type, and what it cost in `dollars`.
  `model` is one of `provider.speak.models`, each priced by the thousand
  characters, the first by default (`speakerOf`). `format` is
  `{encoding: 'mp3'}` (the default) or raw samples,
  `{encoding: 'mulaw' | 'linear16', rate}`, which come without a container,
  ready for a phone call. μ-law comes without the silence a provider pads a clip
  with, but 50 ms at each end (`trimmed`), so sentences said one clip at a time
  follow each other as closely at any speed.
- `speed` is a multiple of the provider's own pace (1 by default), held within
  the `speeds` each provider declares for speaking and for talking
  (`paced(speeds, speed)`): Aura-2 0.7 to 1.5, the realtime models 0.25 to 1.5;
  GPT-Live has only its own.
- `hear({provider, key, audio, type})` answers a recording's `text`, its
  `turns`, its length in `seconds`, and `dollars`. `provider.hear.bytes` is the
  largest recording it hears: 2 GB on Nova-3, whose `audio` may be a stream sent
  as it is read, and 25 MB on gpt-transcribe.
- A turn is what one speaker said up to a pause or another's voice:
  `{speaker, text, from?, to?}`, `from` and `to` the seconds into the audio it
  took, where the provider says. `speaker` numbers the voices a provider tells
  apart from 0; `provider.hear.speakers` and each of `provider.turns`'
  `speakers` say whether it tells them apart, and one that does not answers
  every turn as speaker 0 (a recording's words as one turn). Nova-3 tells a
  recording's and a stream's speakers apart; Flux and OpenAI's models tell none
  apart. `heard(entry, seconds)` prices seconds on any of them.
- `turns({provider, key, format, told, model?})` hears audio as it streams, on
  one of `provider.turns` (`streamOf(provider, model)`, the first by default:
  Flux on Deepgram, the quickest to tell a call's turn has ended; Nova-3 there
  tells speakers apart). `send` takes raw samples; `told.start()` fires when the
  speaker starts a turn (stop whatever is playing to them), `told.end(turn)`
  when they finish one, and `told.lost(reason)` when the stream drops. `spent()`
  answers the seconds heard so far and their cost, `close()` ends the stream at
  once answering the same, and `end()` answers it once the provider has told the
  turns it was still hearing and closed. Each entry's `reader()` makes what
  reads one stream's messages, so Nova-3 keeps a turn's words until a pause or
  another speaker ends it.
- `talk({provider, key, format, instructions, tools?, model?, voice?, speed?, opens?, told})`
  is a model that hears and speaks itself, `model` one of a `provider.talk`
  entry's (`talkerOf(provider, model)`; the first by default), which is `Turned`
  or `Duplex`. A `Turned` one (the realtime models) takes a turn as it is told
  here. `send` takes the caller's raw samples; `told.audio(bytes)` is what to
  play them, `told.over()` that they talked over the model and what plays should
  stop (once their words say something, `meant`: an "okay", a laugh or a noise
  lets it go on, and the response under way is cancelled), `told.stopped()` ends
  their turn, when the model hears it end or once they are quiet 0.7 s. What the
  model says to it waits for their words, and is not said when they stopped
  where a sentence goes on (`open`: "the", "is", "um", a comma), when the model
  calls the stream's own `listen` tool, or when they talk again before it plays;
  a turn left unanswered is answered once they have been quiet 5 s. `words` are
  what its hearing should expect, such as the names it is called by.
  `told.heard` and `told.said` are each side's words, and
  `told.call(name, args)` answers a tool the model asked for with its output,
  before it goes on, and `told.done()` ends each of its responses. `say(text)`
  asks it to say something, and `tell(text)` tells it something it knows from
  now on without answering it; `spent()` answers the seconds heard and what the
  stream cost so far, and `close()` ends it answering the same, each response
  priced at its model's rates, or the stream's when it names none. A provider
  without the model refuses.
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
- `opens` is the model's first words, a call's greeting. Either kind of model is
  asked for them once as the stream opens, and the caller's audio reaches it as
  a quiet line (`muted`) until they have played: a hello the caller says over
  them, or the sound of the line picking up, is no turn for the model to answer
  with a greeting of its own. A `Turned` model writes them faster than they are
  said, so they have played once the line has run as long as they last; a
  `Duplex` one has said them once it spoke and was quiet 0.6 s. A model that
  begins none in 6 s hears the caller anyway. A call the provider's own line
  carries is asked for them too, its audio heard throughout.
- `first(format)` is that rule for whoever speaks a call's first words
  themselves, as a call around `turns` and `speak` does: `said(audio)` takes the
  words' audio as it is given to the line and `done()` that it all was, and
  `heard(audio)` answers the caller's audio as the listener should get it, quiet
  until the words have played.
- Asked to say given words (`opens`, `say`), a `Turned` model answers with no
  tool, and only its answer plays: gpt-realtime-2.1-mini sometimes says such
  words twice in one response, as a part before its answer and the answer.
- A `Duplex` one (gpt-live-1.2, gemini-3.8-live) hears and speaks at once and
  takes its own turns: it yields to the caller and waits through their pauses
  itself, and its audio comes as it is said, quiet and all, so nothing here
  stops it, ends a turn or asks for a response. Nothing is sent before its
  session started. Its words come a few at a time and are kept as lines, each
  side's ending when the other speaks; an answer's first sound ends the caller's
  turn as `told.stopped(ago)`, `ago` seconds back to their last sound. A model
  that stops where the caller talked over it (`interrupted`, Gemini's) stops
  what plays (`told.over`), and one whose response ends (`done`) may have sent
  its first words faster than they play, which are over once the line has run as
  long. Its tools are whoever runs the call: work it hands over goes to
  `told.delegate(request)`, the caller's words since it last did, and what that
  answers it says in its own words, as it does what `say` asks. Given a
  `backend` (`{model, instructions, tools}`, one of the entry's `backends`:
  gpt-6-luna or gpt-6.2-sol), it hands its work to that larger model on the
  provider's side instead, which searches the web itself and calls `tools`
  through `told.call(name, args)`, each answer letting its work go on. It is
  priced by the minute, and its backend by the token.
- A call the provider's own line carries, sent to it over SIP, never passes its
  audio here. `talk.calls.rang(event)` reads the provider's webhook for the
  call's `id` and SIP `headers`; `accept({provider, key, call, …})` picks it up
  with the model set up as `talk` sets one up, and `reject` and `hangup` end it.
  `talk({…, call})` then joins it instead of streaming: no `format`, nothing to
  `send` and no `told.audio`; the caller talking over the model stops what plays
  on the line, `told.plays()` says the model's audio began playing, and
  `told.ended()` that the call ended (its stream closed cleanly). Its audio
  never heard here, a turn ends only when the model hears it end, and what the
  model says plays before the turn's words are heard. OpenAI's realtime models
  take calls this way.
- A stream's `open(url, {authorization, protocols})` makes its socket: by
  default the platform's `WebSocket`, offering the key as the provider's
  subprotocols; a host whose sockets take headers sends `authorization`.
  Google's streams take the key in no other way.
- A stream that carries audio of its own (`wire`: Google's hear 16 kHz PCM and
  speak 24 kHz) has the caller's turned into it and its own turned back into the
  call's format (`recoded(from, to)`, μ-law or 16-bit PCM at any rate).
- A provider asked in a place of its account's own (`placed(place)`, Google's
  project) is asked with a key the host makes from the account's credential and
  placed where the account says: yaks.app makes Google's from its service
  account (workers/yak/speech.ts `MINTS`).
- `provider.speak.voices` (and `provider.talk.voices`) list the voices it speaks
  in, each an `id` to pass as `voice`, a `name` and how it sounds (`about`).
- `balance({provider, key})` is the credit left on the account, in dollars, or
  undefined where the provider does not say.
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
- `spoken(provider, text, model?)` and `heard(provider, seconds)` price speech
  before it is asked for.
- `mulawed(from, to)` turns a stream of 16-bit PCM into μ-law at a lower rate,
  and `trimmed(rate, keep?)` takes the silence off both ends of a μ-law stream;
  `base64` and `unbase64` carry audio in JSON.

A refusal rejects with `SpeechError`, carrying the provider's HTTP `status` and
its words; `retry` is true for a 429, a 5xx, or no answer at all.

## How a persona speaks

`@yaks/speech/vocab` declares `speech{voice, pace, model, backend, speaker}`,
which any persona carries: the voice it speaks in (an id, which names its
provider), how fast (by the host's name for a pace), the model that answers it
on a call, the larger model that model hands a hard request to, and the model
that says the answers aloud where the answering model does not talk. Each is an
id the host knows. `speechFrom(persona, base, …)` reads it: each property is the
first row's in the chain that holds it, so a persona without one takes its base
persona's, and one none of them holds is absent, for the host to choose.
yaks.app's Operator keeps its voice this way (workers/yak/operator-persona.ts).

`@yaks/speech/ui` draws two cards of the kit's parts. `VoiceCard` is where a
persona's people pick how it sounds. Its host says what is offered (`Offer`):
the voice picked now and each voice it may pick, with what it is like, and the
paces, each list holding the one picked. `sample(id)` is where a voice's sample
plays from. It posts `voice` and `voice_speed`. `CallsCard` is where the host's
admin picks how every persona's calls are answered (`Calls`): the ways to
answer, who takes a hard request, and the models that say answers where a
provider has several, each named by its id over what choosing it means. It posts
`voice_model`, `voice_backend` and `voice_speaker`. The host's form holds each
card, so where they go is the host's. yaks.app's Operator page offers what its
keys reach (workers/yak/speech.ts `offered`), and its admin desk's Calls page
sets the model and backend on the base persona every Operator wears (`calls`,
`callsDoor`).
