## Speech with `./api/speech`

ElevenLabs speaks text and transcribes recordings by default. A page or worker
POSTs text to `./api/speech/speak` and gets an MP3 back, or POSTs a recording to
`./api/speech/hear` and gets its words:

    let spoken = await fetch('./api/speech/speak', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Your table is booked for Friday.' }),
    })
    new Audio(URL.createObjectURL(await spoken.blob())).play()

    let heard = await fetch('./api/speech/hear', {
      method: 'POST',
      headers: { 'content-type': recording.type },
      body: recording,
    })
    let { text, turns, seconds } = await heard.json()

`text` is up to 2,000 characters. `voice` defaults to ElevenLabs’ George and can
also name a Deepgram Aura-2 voice
(<https://developers.deepgram.com/docs/tts-models>), spoken at $0.03 per
thousand characters, or one of OpenAI's (`cedar`, `marin`, `alloy`, `ash`,
`ballad`, `coral`, `echo`, `sage`, `shimmer` or `verse`), spoken at $0.025 per
thousand characters and answered as WAV rather than MP3, or one of Google's
Gemini voices (`Charon`, `Kore`, `Puck`, `Aoede` and 26 more), spoken by Gemini
3.8 Flash-Lite TTS at $0.016 per thousand characters, also answered as WAV.
`"provider": "google"` hears a recording of up to 15 MB with Gemini Transcribe
1, telling its speakers apart, at $0.0032 a minute. A recording posted is up to
25 MB in any audio type a browser's `MediaRecorder` makes; a longer one is kept
at `./api/blob` and heard from there (below). `turns` are what each speaker
said, `{speaker, text, from, to}`, with `from` and `to` its seconds in the
recording and `speaker` numbering the voices from 0. The same people who may
call a model may use speech, and it spends the same space budget. The ElevenLabs
rates are $0.08 per thousand characters spoken and $0.20 per hour transcribed. A
refusal is `{error: {code, message}}`: `402` past the budget, `413` a recording
too large, `503` while speech is paused.

### ElevenLabs voices: `"provider": "elevenlabs"`

ElevenLabs’ premade voices use the platform connection by default. To use voices
in an account you connect, request `provider: "elevenlabs"` and the voice ID.
Requests through that connection are billed to the connected account. Connect it
at the [space’s connections page](https://yaks.app/manage/connections) in either
of these ways:

- **Its key**, pasted as the space's connection, which the app uses.
- **A sign-in to the person's own account**, through ElevenLabs' MCP server
  (`https://api.elevenlabs.io/v1/mcp`). An app speaks with it when the person
  connected it in the app's space for everyone there, or granted it to the app.
  The account's own voices, cloned, designed or added from ElevenLabs' library,
  are listed beside the premade ones, and the server's other tools reach the
  person's Operator.

An app lists the voices it may speak in, and speaks a line in one:

    let voices = await (await fetch('./api/speech/voices?provider=elevenlabs')).json()
    // {provider: 'elevenlabs', voices: [{id, name, about, sample}]}

    let line = await fetch('./api/speech/speak', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        provider: 'elevenlabs',
        voice: voices.voices[0].id,
        text: 'Ahoy! The tide waits for no one.',
      }),
    })
    // Keep the voiced line as a file of the app's: POST it to ./api/blob.
    let kept = await fetch('./api/blob', {
      method: 'POST',
      headers: { 'content-type': 'audio/mpeg' },
      body: await line.blob(),
    })

A voice is designed from words saying how it sounds, each design a sample to
audition, and the one picked is kept:

    let { designs } = await (await fetch('./api/speech/design', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description: 'an old sea captain, gravelly and warm' }),
    })).json()
    // designs: [{id, audio (base64 MP3), type, seconds}]
    let { voice } = await (await fetch('./api/speech/voice', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ design: designs[0].id, name: 'Captain', description: 'gravelly, warm' }),
    })).json()

`./api/speech/voice` also clones a voice from recordings posted as a form:
`name`, an optional `description`, and the recordings as `files`. Clone only a
voice the person has the right to. ElevenLabs allows cloning on some plans and
says so when the account's plan doesn't. Designing, keeping and cloning need the
app's own ElevenLabs, a key or a sign-in, and are refused with `403`
(`speech_own`) without one. ElevenLabs' own refusal of a request is `400`
(`speech_refused`) with its reason. Recordings name the provider too:
`./api/speech/hear?provider=elevenlabs` hears with Scribe and tells the speakers
apart.

The space's Operator speaks through the same connection: it lists the voices,
voices a line as a file in the space's files (`speech_new`), designs voices and
adds them to the account.

### OpenRouter transcription: `?provider=openrouter`

An app whose space connects OpenRouter at the
[space’s connections page](https://yaks.app/manage/connections), and uses that
connection, hears a recording through Microsoft’s MAI-Transcribe 2.5:
`./api/speech/hear?provider=openrouter`. It tells the speakers apart and costs
$0.10 per hour, billed to the connected OpenRouter account rather than the space
budget. Without the connection the request is refused with `400`. OpenRouter
does not speak here.

### Hearing a long recording: `{"blob"}`

A recording the app keeps at `./api/blob` is heard whole, up to the provider’s
file limit. A two-hour meeting costs about $0.40 against the space budget
through ElevenLabs. The page uploads it (`upload` on
[Files and Uploads](/docs/files), in parts and resumed for a large file), then
POSTs its `url` as `blob`:

    import { query, subscribe, upload } from './api/client.js'

    let file = await upload(input.files[0])
    let asked = await fetch('./api/speech/hear', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ blob: file.url }),
    })
    let { recording } = await asked.json()

`recording` is the upload's own row, the one `file.attachment` names. Hearing
outlasts the request: the door answers `202` at once, and the app's store hears
the file and writes what it heard as rows, which a page subscribed to them
receives:

- `heard_turn{recording, speaker, text, from, to}`, one row a turn.
- `heard{seconds, turns, speakers}` on the recording once every turn is written:
  its length, how many turns, and whether they tell speakers apart.
- `failed{reason}` on the recording if it could not be heard, the budget spent
  meanwhile, say.

<!-- -->

    subscribe(`id=${recording}&?heard&?failed`, async ([r]) => {
      if (r?.failed) return show(r.failed.reason)
      if (!r?.heard) return show('Listening…')
      let turns = (await query(`.heard_turn.recording=${recording}`))
        .map((t) => t.heard_turn).toSorted((a, b) => a.from - b.from)
      said(turns) // the app's own: written as its rows, say
    })

Asking again for a recording already heard answers `200` with its `heard` and
charges nothing; one being heard answers `202` again; one that failed is heard
again. The space pays for the minutes once the recording is transcribed through
the platform connection. The endpoint returns `413` past the provider’s file
limit, `404` for a missing file, and `402` if the budget cannot cover it. The
rows read as the upload does, so whoever may read the file may read what it
said, and deleting the upload deletes them.
