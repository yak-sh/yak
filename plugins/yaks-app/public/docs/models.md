---
doc:
  title: AI Models
guide:
  slug: models
  asks:
    - say: 'Write a short product description from each uploaded photo, once per photo.'
      needs: ['component:builder']
  brief: calling AI models by family or version from an app
  description: >-
    Calling AI models (LLMs) from an app with no API key: a page writes a
    transcript entry naming a model, the app's store calls the model, and the
    reply is written as rows in the same transcript for any subscribed page to
    receive. Model family names select the latest available version.
    Instructions, typed questions answered as rows (a choice, a
    yes-or-no, a score), image generation with GPT Image and Nano Banana,
    video generation with Veo,
    music with Lyria, sound effects with ElevenLabs,
    audio from a connected model, builders over stored
    rows, a single synchronous call through ./api/ai/run or a worker's AI
    binding, speech spoken and heard through ./api/speech (a recording posted
    or kept at ./api/blob and heard whole, or a microphone heard live over a
    WebSocket, each with its speakers' turns), image
    input from an uploaded image, document extraction workflows,
    the commands a model may call, who may call a model,
    and model prices and how platform and connected models are paid for.
---

# AI Models

The guide's map is at <https://yaks.app/docs.md>. This page covers how an app
calls an AI model: the rows that ask, the rows written back, and what calls
cost.

An app needs no API key in its code and no server of its own to use a model. It
writes a row that asks; the app's store calls the model and writes the answer
back as rows. A connected model uses the app's integration, and its key stays in
the space's vault. A page subscribed to the transcript receives the answer when
it is written.

## Models and media by task

The latest Astra is the Operator’s strongest model for app design and uses more
of the space’s model budget than its usual hosted model. The Operator weighs
that budget and decides when to use the `astra` model family. A space owner can
set Astra as the standing choice for design or clear that setting to let the
Operator decide per request.

An agent connected to yaks.app can write and read an app's model requests and
replies using `graph_apply` and `graph_query` scoped to that app. The same app
permissions and space allowance apply whether the write comes from the agent, a
page, or a worker.

Claude's connector directory does not accept connectors that make images, video
or audio with AI models. Called through the address that directory lists,
`https://yaks.app/mcp/claude`, `operator_chat` refuses to start such a model,
and the builder tools are not offered. The person can make the media on
yaks.app, in the app or by asking their Operator there. A custom connector at
`https://yaks.app/mcp`, in Claude or any other client, has no such limit.

| Task                                 | App or agent entry point                                                                                                                                                                                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ask a text model                     | Write a [transcript entry](#transcripts-entries-and-turns), or make a [synchronous call](#synchronous-calls-with-apiairun).                                                                                                                                                                         |
| Read a scan or photo                 | Send an [uploaded image](#image-input-vision-models) to a vision model. [Document Processing Workflows](https://yaks.app/docs/code#document-processing-workflows) turns its answer into app rows for review.                                                                                        |
| Search by meaning                    | Use [`.near`](https://yaks.app/docs/querying#similarity-search-near) with an entity's embedding to find similar rows, or [document search](https://yaks.app/docs/files#searching-documents) with query text. For raw embedding vectors, use a [synchronous call](#synchronous-calls-with-apiairun). |
| Transcribe a recording or microphone | [ElevenLabs](#speech-with-apispeech) through `./api/speech/hear` for recordings or `./api/speech/listen` for microphones, using the space budget, or a connected [OpenRouter](#openrouter-transcription-provideropenrouter) account for recordings.                                                 |
| Generate spoken audio                | [ElevenLabs](#elevenlabs-voices-provider-elevenlabs) through `./api/speech/speak` or the Operator’s `speech_new`. Uses the space budget or the connected account when selected.                                                                                                                     |
| Generate an image                    | [GPT Image or Nano Banana](#image-generation) writes an attachment the app can display.                                                                                                                                                                                                             |
| Generate a video                     | [Veo](#video-generation) writes an MP4 attachment, with sound, the app can play.                                                                                                                                                                                                                    |
| Generate music or a sound effect     | [Lyria or ElevenLabs](#music-and-sound-effects) writes an audio attachment the app can play.                                                                                                                                                                                                        |
| Upload a file                        | [`upload` or `POST ./api/blob`](https://yaks.app/docs/files#http-endpoints-for-uploads-apiblob). An agent with a local file can use a [space grant](https://yaks.app/docs/steps#the-two-tools).                                                                                                     |
| Use an outside service               | [Connections and egress](https://yaks.app/docs/code#api-keys-and-connections) let pages, workers and agent scripts call a connected service.                                                                                                                                                        |
| Run a workflow                       | [Workflow rules and recorded calls](https://yaks.app/docs/code#workflow-rules-and-calls) run in the store. The person's own agent can also [answer a builder step](https://yaks.app/docs/steps) using its own tools and subscription.                                                               |

## Model families and exact versions

A **model family** is a name that selects the latest available version when an
app calls a model. Use the name in `using.model` when writing a transcript entry
or a builder with `apply` from `./api/client.js`. The same field works with the
app-scoped MCP tool `graph_apply`. Use `model` for an override in
`store_builder_build`. When overriding a builder that specifies a different
provider, pass the family’s `provider` as well.

| Model family      | Provider    | Output | For                                                         | Grade    |
| ----------------- | ----------- | ------ | ----------------------------------------------------------- | -------- |
| `astra`           | `openai`    | Text   | OpenAI's strongest model, for design and hard reasoning     | frontier |
| `sol`             | `openai`    | Text   | OpenAI's everyday model for chat, tools and code            | strong   |
| `terra`           | `openai`    | Text   | OpenAI's mid-priced model                                   | mid      |
| `luna`            | `openai`    | Text   | OpenAI's quick, cheap model                                 | small    |
| `claude-fable`    | `anthropic` | Text   | Anthropic's strongest model                                 | frontier |
| `claude-opus`     | `anthropic` | Text   | Anthropic's model for long agent work and code              | strong   |
| `claude-sonnet`   | `anthropic` | Text   | Anthropic's faster, cheaper model                           | mid      |
| `claude-haiku`    | `anthropic` | Text   | Anthropic's quick, cheap model                              | small    |
| `gemini-carbon`   | `vertex-ai` | Text   | Google's strongest model, for deep reasoning; slow to start | frontier |
| `gemini-neon`     | `vertex-ai` | Text   | Google's fast model for code and agents                     | strong   |
| `gemini-hydrogen` | `vertex-ai` | Text   | Google's mid-priced Gemini 4                                | mid      |
| `gemini`          | `vertex-ai` | Text   | Gemini Flash: quick answers at a low price                  | mid      |
| `gpt-image`       | `openai`    | Image  | OpenAI's image model                                        |          |
| `nano-banana`     | `vertex-ai` | Image  | Google's image model, up to 8K                              |          |
| `veo`             | `vertex-ai` | Video  | Google's video model, with sound, up to 4K                  |          |
| `veo-fast`        | `vertex-ai` | Video  | Veo at about a quarter of the price, for most clips         |          |
| `veo-lite`        | `vertex-ai` | Video  | Veo's cheapest clips, up to 1080p; a preview                |          |

A grade says how capable a model is, weakest first: small, mid, strong,
frontier. A stronger grade costs more of the space's budget per token. Google
names its models after elements (Carbon, Neon, Hydrogen) and speeds (Flash,
Flash-Lite); the table says what each is for. `gemini-3.5-flash-lite`, the
smallest and cheapest Gemini, is called by its exact name.

The provider is optional for these names. When a newer priced model row is added
to `yak/platform`, new turns using the same family name select that version. The
selected version's price applies to the space budget. To pin a version, specify
its exact model name, such as `gpt-6.3-astra` or `gpt-image-2.6-flare`.

Within each provider, the text families run from strongest to fastest and
cheapest: `astra`, `sol`, `terra`, `luna` from OpenAI, and `claude-fable`,
`claude-opus`, `claude-sonnet`, `claude-haiku` from Anthropic. `luna` and
`claude-haiku` suit quick, high-volume work such as sorting, tagging and short
replies.

To populate a model picker, import `modelFamilies` from `./api/client.js`. The
array contains the family names that `using.model` accepts.

## Transcripts, entries and turns

A transcript is any entity with a `session` component. Each line of it is an
`entry`. An entry that names a model with `using` asks for a turn, and `sending`
on the same entry sets what the model is sent:

    import { apply, subscribe } from './api/client.js'

    let smith = crypto.randomUUID()
    await apply([
      { entity: { eid: smith }, doc: { title: 'The smith' }, session: {} },
      {
        entity: { eid: '$said' },
        entry: { session: smith },
        content: { body: 'A stranger walks up to the forge.' },
        using: { model: 'luna' },
        sending: {
          instructions: 'You are the village smith: gruff, kind, brief.',
        },
      },
    ])

`using` selects the model and holds only `provider`, `model` and `effort`.
`using.model` accepts a [model family](#model-families-and-exact-versions) or an
exact model name. For an exact model, `using.provider` can select Workers AI
(`workers-ai`), OpenAI (`openai`), Anthropic (`anthropic`), Google Cloud Vertex
AI (`vertex-ai`), ElevenLabs sound effects (`elevenlabs`), or the app's
connected OpenRouter account (`openrouter`). Without `using.provider`, the store
uses the model's sole known provider. An untried `@cf/` model or `typesafe/jev`
resolves to `workers-ai`. An unknown or ambiguous selection receives a `refusal`
entry and the transcript becomes `failed`.

`sending` holds what the model is sent, and `sending.instructions` is what a
conversational model is told before the transcript. The store refuses
`instructions` or `window` written inside `using`, as it refuses any property
the vocabulary does not declare.

`using` and `sending` stay in force for the rest of the transcript: each turn
uses the newest `using` and the newest `sending` that any entry carries. After
the first entry with `using`, every new entry with `content` asks for another
turn with the model and instructions in force, so a later entry carries `using`
or `sending` only to change them.

Three more properties limit what a turn costs. `sending.window` is how many of
the transcript's newest lines the model reads, extended back to the line that
began the turn the window would otherwise cut into; without it every turn reads
the whole transcript, so each new line makes a long conversation more expensive.
`using.effort` sets how much reasoning the model does before it answers:
DeepSeek V4.1 Flash accepts `none`, `low`, `high` or `max`, and every reasoning
token is billed as output. `sending.tokens` is the most a reply may write,
reasoning included; a platform model writes at most 4,096 tokens without it,
which a long answer (a builder's over many rows) needs more than.

    using: {
      provider: 'workers-ai',
      model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
      effort: 'low',
    },
    sending: {
      instructions: 'You are the village smith: gruff, kind, brief.',
      window: 16,
    },

The store writes its response as more entries in the same transcript:

- an `ask` — the moment the model was asked, with what the call used (`usage`)
- the reply — `content { body }` with `output { source }` naming the ask

A page receives the reply through a subscription, like any other change:

    subscribe(`.entry.session=${smith}&?content&?refusal`, (rows) => {
      for (let row of rows) {
        if (row.content) console.log(row.content.body)
      }
    })

No polling is needed: the write that asks returns at once, and the reply arrives
through the subscription shortly after. Each turn sends the model the
transcript's lines: the entries written to it, the model's replies, and any
command calls and their results, but not the `ask` entries, errors, or typed
questions and answers. It sends all of them, or only the newest lines
`sending.window` counts. `session.status` gives the transcript's state:
`pending` while a turn is owed, `settled` once the model has answered, `failed`
when it could not be asked.

## Typed questions and structured answers

Free text is for people to read. For a decision a page acts on, ask Jev
(`typesafe/jev`) a question with a typed answer by putting `questions` beside
the entry:

    await apply({
      entity: { eid: '$next' },
      entry: { session: smith },
      content: { body: 'Evening falls. The stranger has gone.' },
      using: { provider: 'workers-ai', model: 'typesafe/jev' },
      questions: {
        asked: {
          plan: {
            type: 'choice',
            instructions: 'Where does the smith go next?',
            criteria: { forge: 'back to work', well: 'to rest by the well' },
          },
        },
      },
    })

Each question's answer comes back as an entry of its own with an `answer`
component, named by the question:

    answer { question: 'plan', choice: 'forge', confidence: 0.82,
             probabilities: { forge: 0.82, well: 0.18 } }

A `choice` picks one of its criteria's names. A `noul` answers a yes-or-no as
the probability that it holds (`answer.noul`). A `score` places the answer along
ordered criteria (`answer.score`). The page reads the newest one with
`.entry.session=<smith>&.answer.question=plan&.order=-entry.seq&.limit=1`.

A model that does not answer typed questions refuses them rather than guessing;
only Jev answers them. The answers are for the page only: no later turn reads
them, or the questions another turn asked, so a transcript that a page asks
questions about every few minutes keeps its window for the conversation itself.

## Image generation

Use `gpt-image` for the latest OpenAI GPT Image model. To pin a release for
detailed work or fast iteration, use a version such as `gpt-image-2.6-sunburst`
or `gpt-image-2.6-flare`. The entry's text is the prompt. `sending.input` may
set `size` (`auto` or `WIDTHxHEIGHT`, both edges multiples of 16), `quality`
(`auto`, `low`, `medium`, `high`, `xhigh`, `max`), `background`, `output_format`
(`png`, `jpeg` or `webp`), `output_compression`, `moderation` and `complexity`.
The store refuses other fields.

    await apply({
      entity: { eid: '$picture' },
      entry: { session: easel },
      content: { body: 'A yak in gouache on a cream background' },
      using: { model: 'gpt-image' },
      sending: { input: { size: '1024x1024', quality: 'low' } },
    })

The reply is an `entry` with `attachment.artifact` pointing to an `artifact`
row, as with audio, and the page shows it from `./api/blob/<artifact-id>`. A
prompt OpenAI declines receives a `refusal` entry.

Use `using: { model: 'nano-banana' }` for the latest Nano Banana model from
Google Cloud Vertex AI. It writes the same attachment and uses the same space
budget. Omit `sending.input` to use its default size.

For reference-based generation or editing, use the same
[image attachments](#image-input-vision-models) as a vision transcript. GPT
Image accepts up to 16 PNG, JPEG or WebP references, at most 14 MiB each.
Generated output attachments remain for display until explicitly attached to a
later request with `audience: 'model'`.

Reference requests reserve a finite cost estimate from the same space budget.
The provider's measured text, image input and output usage settles once, even if
it exceeds the estimate; later calls use the updated balance.

## Video generation

Use `using: { model: 'veo-fast' }` for the latest Veo Fast model from Google
Cloud Vertex AI, `veo` for its best quality, or `veo-lite` for its cheapest
clips. The entry's text is the prompt, and an image attached to the same entry
with `audience: 'model'` is the video's first frame (one PNG or JPEG, up to 14
MiB). `sending.input` may set `duration` (`4`, `6` or `8` seconds; 8 when
unset), `resolution` (`720p`, the default, or `1080p`; `4k` on `veo` and
`veo-fast`), `audio` (`false` for a silent clip, which costs less) and
`aspect_ratio` (`16:9`, the default, or `9:16`). The store refuses other fields.

    await apply({
      entity: { eid: '$clip' },
      entry: { session: reel },
      content: { body: 'A yak walks through falling snow at dusk' },
      using: { model: 'veo-fast' },
      sending: { input: { duration: 4 } },
    })

A 4-second `veo-lite` clip takes about 20 seconds, and a longer or finer one
longer. The reply is an `entry` with `attachment.artifact` pointing to an
`artifact` row of type `video/mp4`, as with images, and the page plays it from
`./api/blob/<artifact-id>`. A prompt Google declines, or a video its safety
filters hold back, receives a `refusal` entry. Veo bills each second it makes,
so the call holds and is charged exactly that, as the table in
[Models and pricing](#models-and-pricing) prices it.

## Music and sound effects

`lyria-3-pro-preview` on Google Cloud Vertex AI makes a full song, and
`lyria-3-clip-preview` a 30-second one. The entry's text is the prompt, a PNG or
JPEG on it sets the mood, and `sending.input` takes nothing.

    await apply({
      entity: { eid: '$song' },
      entry: { session: band },
      content: { body: 'A slow harp waltz, instrumental, with a warm ending' },
      using: { provider: 'vertex-ai', model: 'lyria-3-pro-preview' },
    })

`eleven_text_to_sound_v3` on ElevenLabs makes one sound effect of up to 30
seconds from the entry's text. Its `sending.input` takes `duration` (0.5 to 30
seconds; the model chooses when unset), `loop` (`true` for a clip that repeats
without a seam) and `prompt_influence` (0 to 1).

    await apply({
      entity: { eid: '$sound' },
      entry: { session: smith },
      content: { body: 'A forge hammer ringing on an anvil' },
      using: { provider: 'elevenlabs', model: 'eleven_text_to_sound_v3' },
      sending: { input: { duration: 2 } },
    })

Each reply is an `entry` with `attachment.artifact` pointing to an `artifact`
row of type `audio/mpeg`, played from `./api/blob/<artifact-id>`. Both spend the
space's budget, as [Models and pricing](#models-and-pricing) prices them.

## Audio generation with a connected model

An app can ask `bytedance-seed/seed-audio-1-0` for an audio clip. Its owner
first calls `store_connection_need` for the app with `integration: 'openrouter'`
and signs in on the space's connections page. The app never receives the
OpenRouter key. The entry's text is the sound prompt; this model does not use
`sending.instructions` or typed questions.

    await apply({
      entity: { eid: '$sound' },
      entry: { session: smith },
      content: { body: 'A forge hammer ringing on an anvil' },
      using: {
        provider: 'openrouter',
        model: 'bytedance-seed/seed-audio-1-0',
      },
    })

The reply is an `entry` with `attachment.artifact` pointing to an `artifact`
row. That row carries the media type and size. A page can play the bytes at
`./api/blob/<artifact-id>`; the platform keeps them in the app's blob store. If
the app has no OpenRouter connection, the transcript receives a refusal with
`code: 'connection'`.

## Builders: model output for each stored row

A `builder` selects rows from this app's store with a query. Its `content.body`
is the `$var` template; `doc.body` documents the builder. `builder.to` names a
registered tool. The built-in model tool opens a session in the same store, and
its answer becomes `built` rows:

    import { modelToolEid } from '@yaks/builders/model'

    await apply({
      entity: { eid: '$summaries' },
      doc: { title: 'Summaries' },
      content: { body: 'Summarize $body.' },
      using: { model: 'luna' },
      builder: {
        query: '$note .note, doc.body=$body',
        to: modelToolEid(),
      },
    })

Each outer query match gets a durable `build` and a fresh tool `call` when its
key changes. The model returns named slots with components and the selected
input ids each used. A `$var` whose value is an image artifact is also sent to
the model as that image: a page's art builder whose query reads the book's
character sheet as `.built.artifact=$sheet` and whose template says "keep to the
character sheet $sheet" draws from the sheet's pixels. Each call keeps its own
take in a slot; its citations are `cites` edges. Query
`.build.builder=<builder-id>&*`, then `.built.build=<build-id>&*` to find the
outputs; what was built for one row now is
`.built.build.build.for=<row-id>&.built.current=true&*`. When a row stops
matching, its build becomes stale, and the build and its outputs are kept as
history. Changing `builder.floor` to a time in the past checks every match
again. A `wake` can check it later, and `builder.immediate: true` also checks
changed inputs. Only app editors may write a builder, since model turns spend
the space's budget.

`builder.per` makes one build for each distinct value instead of each row. It
lists query variables without the `$`: with
`query: '$m .module, module.source=$source'` and `per: ['source']`, two rows
holding the same source share one build, and a source changed and changed back
is not built again. The check is made before the tool is called. Name everything
the answer depends on, since a change to any other variable starts nothing. Use
it for expensive work on repeated input, such as a compile
([shell jobs](./code.md#shell-jobs)).

`builder.to` may instead name one of the app's own `worker` commands, so each
matched row runs the app's code and the worker answers the outputs: see
[Backend Code](./code.md), handling each text, email or webhook with the app's
own code.

A builder written with `staged: {}` builds nothing by itself, so a new prompt
can be tried on a few rows first. `store_builder_build` builds it now: `only`
names the rows to build for, `limit` takes the first few, and a `template`,
`provider` or `model` tried in place of its own builds a shadow variant that
nothing else selects. Remove the mark (`staged: null`) to build the rest; a row
already built with the same prompt is not asked again.

## Synchronous calls with `./api/ai/run`

A page that needs the answer in the response to its own request, rather than in
a transcript, POSTs the model's name and its input to `./api/ai/run`:

    let res = await fetch('./api/ai/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: '@cf/baai/bge-base-en-v1.5',
        input: { text: ['a stranger at the forge'] },
      }),
    })
    let { data } = await res.json()

`input` is what Workers AI takes for that model (its page at
<https://developers.cloudflare.com/workers-ai/models/>), and the response is the
model's output. These chat models are answered by OpenAI's model of matching
ability, at its price:

| model                                     | answered by     | per million tokens in | out   |
| ----------------------------------------- | --------------- | --------------------- | ----- |
| `@cf/zai-org/glm-5.3-flash`               | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/meta/llama-4-scout-17b-16e-instruct` | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/google/gemma-4-26b-a4b-it`           | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/openai/gpt-oss-120b`                 | `gpt-6-luna`    | $0.125                | $0.50 |
| `@cf/zai-org/glm-5.3`                     | `gpt-6.1-terra` | $1.25                 | $5    |

Their answer is OpenAI's chat completion, with the text also in `response` and
any tool calls also in a flat `tool_calls`, so code that reads either keeps
working. `max_tokens` is the most the answer may use, and the model does no
reasoning first unless `reasoning_effort` asks for some; `temperature` and the
other sampling settings are not used. Google Cloud Vertex AI answers
`gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash` and
`gemini-3.5-flash-lite`. Send `input: { prompt }` or `input: { messages }` and
read the text from `response` in the result. Workers AI answers its own models,
including embeddings. Use a transcript to keep what a model said. An app's
worker calls a model the same way through a binding: `"ai": { "binding": "AI" }`
in its `wrangler.jsonc` gives it `env.AI.run(model, input)` (see
[Backend Code](/docs/code)), which calls the model as the app itself.

For Workers AI text-to-speech models such as `@cf/deepgram/aura-2-en`, send
`input: { text, speaker }`. The HTTP response contains audio bytes and
`env.AI.run` returns its readable stream. The space pays the published rate per
input character.
[Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/)

To keep calls from the same conversation on the same cache-capable model worker,
add a stable `session_id` beside `model` and `input`, or send the
`x-session-affinity` header (the header takes precedence). An app's worker can
use `env.AI.run(model, input, {extraHeaders: {'x-session-affinity': session}})`.
Existing calls with only `model` and `input` keep working. Affinity is a routing
hint: it does not guarantee a cache hit, and not every model supports it.
Transcripts send their session id automatically; keep instructions and tools
stable where their meaning has not changed.

The same people who may ask for a turn (see Who may call a model, below) may
call it, and it spends the same space budget. A refusal uses the error format
every endpoint uses, `{error: {code, message}}`: `400` for a model not offered
here or an input the model refuses, `429` past the budget, with a message that
says so, and `503` while the model is busy. Show the person `error.message`.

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

### Hearing as it is spoken: `./api/speech/listen`

A page hears a microphone live through a WebSocket at `./api/speech/listen`: it
sends raw audio as binary messages and is told each turn as it ends, one
speaker's words up to a pause or another voice. ElevenLabs' Scribe v3 Live hears
it and tells the speakers apart, at $0.22 per hour heard, from the same space
budget.

The query says what the audio is: `encoding` is `linear16` (16-bit little-endian
PCM, the default) or `mulaw`, `rate` its samples a second, 8000 to 48000 (16000
by default), one channel. `at` is the second of the recording the first audio
sent starts at, 0 by default; every second the door tells is counted from the
recording's start, so a stream opened again goes on counting.

The door sends JSON messages:

- `{"type": "ready", "at": 0, "speakers": true}`: the stream is heard from `at`.
  `speakers` says whether its turns tell speakers apart. Audio sent before it
  waits and is heard.
- `{"type": "turn", "speaker": 0, "text": "I move we adopt the budget.", "from": 12.5, "to": 15.1}`:
  a turn that ended, with its seconds in the recording. `speaker` numbers the
  voices from 0 within one stream; a stream opened again numbers them afresh.
- `{"type": "done", "at": 3612.4}`: the page sent `{"type": "end"}`, every turn
  the audio held has been told, and the socket closes (code 1000). `at` is the
  second the recording reached.
- `{"type": "error", "code": "limit", "message": "...", "at": 15.1}`: the stream
  stopped, and the socket closes. `limit` (code 1008) is the space's budget
  spent; `speech_failed` (1011) is the provider lost; `speech_off` is speech
  paused here; `bad_request` (1008) is a query the door can't hear.

Ending a recording, or pausing it, is `{"type": "end"}`: the door tells what the
audio still held, then `done`. Closing the socket instead drops what was not yet
told.

Nothing is kept on the door's side, and a socket can drop at any time: a lost
network, or a deploy. Nothing already heard is lost if the page keeps the audio
since the last turn it was told: it opens the door again with `at` the `to` of
that turn (or the `at` it last opened with) and sends its audio from that second
on. `at` in an `error` says the same second. Audio after it is heard again, and
charged again.

The microphone's samples come from an `AudioWorklet`, a file of the app's own
(`pcm.js`) that hands on each tenth of a second as 16-bit PCM:

    registerProcessor('pcm', class extends AudioWorkletProcessor {
      held = []
      process([input]) {
        let samples = input[0]
        if (samples) this.held.push(...samples)
        if (this.held.length >= sampleRate / 10) {
          let pcm = Int16Array.from(this.held, (x) =>
            Math.max(-1, Math.min(1, x)) * 0x7fff)
          this.held = []
          this.port.postMessage(pcm.buffer, [pcm.buffer])
        }
        return true
      }
    })

Request the microphone using the
[microphone and camera permissions](./errors.md#microphone-and-camera-permissions)
flow. In the capture handler, `mic` is the granted `MediaStream`. The page
streams it, keeps what was not yet told, and opens the door again where it
stands:

    let ctx = new AudioContext()
    await ctx.audioWorklet.addModule('./pcm.js')
    let node = new AudioWorkletNode(ctx, 'pcm')
    // Connected on to the speakers, which it plays nothing to, so it runs.
    ctx.createMediaStreamSource(mic).connect(node).connect(ctx.destination)

    let rate = ctx.sampleRate, recorded = 0, kept = [], ws
    let seconds = (chunk) => chunk.byteLength / 2 / rate
    let listen = (at) => {
      let url = new URL(`./api/speech/listen?rate=${rate}&at=${at}`, location.href)
      url.protocol = url.protocol.replace('http', 'ws')
      ws = new WebSocket(url)
      ws.binaryType = 'arraybuffer'
      ws.onopen = () => {
        for (let c of kept) if (c.at >= at) ws.send(c.data)
      }
      ws.onmessage = ({ data }) => {
        let m = JSON.parse(data)
        if (m.type == 'turn') {
          said(m) // the app's own: written as a row, say
          kept = kept.filter((c) => c.at + seconds(c.data) > m.to)
        }
        // Only a lost stream is opened again.
        if (m.type == 'done' || m.type == 'error' && m.code != 'speech_failed') {
          ws.onclose = null
        }
      }
      ws.onclose = () => setTimeout(() => listen(kept[0]?.at ?? recorded), 1000)
    }
    node.port.onmessage = ({ data }) => {
      kept.push({ at: recorded, data })
      recorded += seconds(data)
      if (ws.readyState == 1) ws.send(data)
    }
    listen(0)

The same people who may call a model may listen. One who may not is refused
before the socket opens, with the HTTP refusal every endpoint uses.

## Image input (vision models)

A transcript can send an image already in the app's store and retain the reply.
Write an entry with `attachment{blob, audience: 'model'}` for each input image
before the prompt entry in the same write. Set `blob` to the SHA-256 address
returned as `upload().eid`. For an image generated by a model, set
`attachment.artifact` to the reply's artifact address instead. Add a label in
`content.body`. The model receives the images and their labels in entry order.

For example, in a new transcript, write the following entry with `seq: 1` and
the prompt entry with `seq: 2` and `using{provider, model}` in the same batch:

    {
      entity: { eid: '$reference' },
      entry: { session: transcript, seq: 1 },
      attachment: { blob: uploaded.eid, audience: 'model' },
      content: { body: 'Source scan' },
    }

The store reads the bytes from the app that owns the transcript. A missing,
unsupported or oversized image writes a `refusal` entry before the provider
call. A request holds its images several times over while it is sent, so the
store fits each request's images to what one request can hold, about 4.8 MiB of
image bytes. When a set is larger, the model gets smaller WebP copies of its
largest images, at most 2048 pixels on a side. The stored images and order
photos keep their resolution. Requests from the same app wait for each other
when their images together would not fit. Use PNG, JPEG or WebP and preserve
enough resolution to read the print. To read a stored image into typed rows for
review, see
[Document Processing Workflows](https://yaks.app/docs/code#document-processing-workflows).

### Inline images in synchronous calls

For a synchronous call, send an `image_url` part whose URL is a `data:` URL
containing the bytes. The example uses the vision-capable model at
`./api/ai/run` named `@cf/meta/llama-4-scout-17b-16e-instruct`.

Downscale the photo first, as for an upload (`smaller()` on
[Files and Uploads](/docs/files)); 1024 pixels on its long side is enough for
the model. Then send the same bytes to both endpoints in parallel: `upload`
stores the image in the app, and the call asks the model about it.

    import { apply, upload } from './api/client.js'

    let dataUrl = (blob) => new Promise((ok, no) => {
      let r = new FileReader()
      r.onload = () => ok(r.result)
      r.onerror = () => no(r.error)
      r.readAsDataURL(blob)
    })

    let file = input.files[0]
    let photo = await smaller(file, 1024)
    let question = 'What is in this photo?'
    let [kept, res] = await Promise.all([
      upload(photo, { name: file.name }),
      fetch('./api/ai/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: '@cf/meta/llama-4-scout-17b-16e-instruct',
          input: {
            messages: [{ role: 'user', content: [
              { type: 'text', text: question },
              { type: 'image_url', image_url: { url: await dataUrl(photo) } },
            ] }],
            max_tokens: 400,
          },
        }),
      }),
    ])
    let said = await res.json()
    if (!res.ok) throw new Error(said.error.message)
    await apply({ asked: { photo: kept.eid, question, answer: said.response } })

The model's text answer is in `response`. The call stores nothing, so the last
line stores the question and the answer with the image's eid, in `asked`, a
component the app declares in its `vocab.json` the way `photo` is declared on
the Files and Uploads page.

Send the image only as an `image_url` part. An `image` beside a `prompt` (the
shape Llama 3.2 Vision takes) is ignored by this model, which then answers as if
there were no image. Llama 3.2 Vision itself is not offered here: its license
has not been accepted for the platform.

## Commands a model may call

Mark an [app command](/docs/tools) with `"model": true` to let a model use it.
By default the model receives the marked `apply` and `query` commands. Set
`sending.tools` on a turn or builder to list exactly which marked commands to
offer. Include a `worker` command by name to let the model call app code.

For example, a story builder with `"sending": { "tools": ["spark"] }` can call
this command in the app's `vocab.json`.

    "spark": { "tool": true, "model": true,
               "description": "Suggest a fresh story idea.",
               "worker": "/service/spark" }

The worker receives a POST with the declared arguments. The caller is the person
who asked for the turn, or the app for a builder the app runs. The command's
access floor still applies. The model receives the worker's reply.

An `apply` command's [`check`](/docs/tools) asks the worker before the write.
When it refuses, the model receives the reason and can call again before it
replies.

In an `apply` or `query` template, `$session` identifies the transcript. An
`apply` command writes with the caller's permissions and stamps the transcript
in `created.via`.

`created.via` reads as empty to anyone who can't read the transcript. When
everyone needs to know which of your app's voices wrote a row, say so with a
property the store fills. It is `"stamped": true`, so no page can write it, and
`"turn"` names the property of the transcript to copy. Here each conversation
has a `talk{villager}`, and a `move` a villager's turn writes says which
villager's it was, without showing anyone the conversation:

    "talk":  { "properties": { "villager": { "type": "string" } } },
    "going": { "properties": {
      "go": { "type": "string" },
      "speaker": { "type": "string", "stamped": true, "turn": "talk.villager" } } }

Only an `apply` command your app's model calls in a turn fills it. Any other
write of `going`, a worker command's included, clears `speaker`, so a row a page
wrote or changed never carries it.

## Who may call a model

[Embedded Operator Chat](./chat.md) has its own per-app setting. Enabling it
leaves direct access to models unchanged.

A model's turn costs money, so by default only the space's members who may
change the app can ask for one: an entry with `using` from anybody else is
refused like any other write they may not make, and so is their call to
`./api/ai/run`. An app that wants its visitors to ask too says so at the top of
its `vocab.json`:

    { "models": "open", "$defs": { … } }

Then anyone who may write the app may ask, which on an `open` app is anyone with
the link, and every turn they ask for spends the space's budget. Visitors
together may spend 25% of the space's monthly budget; past that, the app tells
them it answers visitors again on the 1st, while its members go on as before. An
owner of the space sets the share with `space_set` and `visitors`, a percent
from 0 to 100. One visitor may ask for 50 model calls per day (UTC), so no one
stranger spends the whole share; past it, the app tells them it answers them
again tomorrow. Someone signed out is counted by their browser, across every
transcript it starts. An owner sets the number with `space_set` and
`visitor_calls`. One visitor's browser may also ask at most once a second,
across all its transcripts: a transcript line sent sooner is refused with status
429, and so is one batch asking in several transcripts. An entry with `notice`
asks for no turn and is not held to it.

Since every line after a `using` asks for a turn, a visitor to an `open` app
writes entries only in transcripts they started; a line in a member's transcript
is refused, whatever `models` says.

The visitor can read their transcript and its replies from the account or
verified browser that started it. Signing in carries forward the browser history
that account claims. App editors do not get access to visitors’ conversations
through their app role. An app can offer a separate way for a visitor to share
what they choose.

A transcript an editor starts is otherwise shared with everyone who reads the
app. To keep one to the person who started it, editors included, put a
[`personal`](https://yaks.app/docs/components.md) component on its row: its
lines and replies are then read by that person alone.

## Models and pricing

For models listed by OpenRouter, the model catalogue refreshes API list prices
daily, including the higher rate above a long-context threshold. If the listing
is unavailable, the last known rates remain in use. Past request costs are not
recalculated.

These platform models spend the space's monthly yaks.app budget:

| model                                                      | for             | per million tokens in | out   |
| ---------------------------------------------------------- | --------------- | --------------------- | ----- |
| `@cf/deepseek-ai/deepseek-v4.1-flash-1017`                 | chat, and tools | $0.30                 | $1.20 |
| `@cf/meta/llama-4-scout-17b-16e-instruct`                  | pictures        | $0.27                 | $0.85 |
| `typesafe/jev`                                             | typed questions | $0.042                | free  |
| `@cf/baai/bge-base-en-v1.5`                                | embeddings      | $0.067                | —     |
| `gpt-image-2.6-sunburst`, `-flare`, and their 2.5 releases | images          | $5 text, $8 image     | $30   |
| `gemini-4-carbon`                                          | deep reasoning  | $4                    | $20   |
| `gemini-4-neon`                                            | code and agents | $3                    | $15   |
| `gemini-4-hydrogen`                                        | chat, and tools | $1.50                 | $7.50 |
| `gemini-3.8-flash` (until January 1, 2027)                 | chat, and tools | $0.75                 | $3.75 |
| `gemini-3.5-flash-lite`                                    | chat, and tools | $0.30                 | $2.50 |
| `gemini-nano-banana-3`                                     | images          | $1.50                 | $30   |

Veo is priced per second of video, by its resolution and whether it has sound:

| model                       | 720p, sound | 720p, silent | 1080p, sound | 1080p, silent | 4K, sound | 4K, silent |
| --------------------------- | ----------- | ------------ | ------------ | ------------- | --------- | ---------- |
| `veo-3.1-generate-001`      | $0.40       | $0.20        | $0.40        | $0.20         | $0.60     | $0.40      |
| `veo-3.1-fast-generate-001` | $0.10       | $0.08        | $0.12        | $0.10         | $0.30     | $0.25      |
| `veo-3.1-lite-generate-001` | $0.05       | $0.03        | $0.08        | $0.05         | —         | —          |

An 8-second `veo-fast` clip at 720p with sound costs $0.80.

A `lyria-3-pro-preview` song costs $0.08 and a `lyria-3-clip-preview` clip
$0.04. An `eleven_text_to_sound_v3` sound costs $0.12 per minute of audio; a
call that names no `duration` holds the price of 30 seconds and is charged for
the length it gets.

A GPT Image call holds twice what OpenAI's calculator says its image costs (the
largest size and `max` quality when unset) and is charged what OpenAI reports it
used: a 1024x1024 `low` image is about $0.025.

Every call on yaks.app's key is charged at its model's price against that
budget, which belongs to the space the app is in. What one space spends never
counts against another. The Operator and app voice calls spend it too.
`app_list` shows what each space spent.

`bytedance-seed/seed-audio-1-0` uses the app's connected OpenRouter account.
OpenRouter bills that account for generated audio at its published rate; it does
not spend the space's yaks.app budget.

### Which text models the Free plan pays for

On the Free plan, a transcript's turn on yaks.app's key asks a text model listed
at up to $5 per million output tokens, such as the `luna` and `claude-haiku`
families. A dearer one, such as `sol`, `claude-sonnet` or `astra`, is refused
with `refusal { code: 'limit' }`. The Plus plan and the Pro plan ask any model,
within their budget.

### Your own API key

Connect an API key to the app and its members' transcript turns go on that key
instead: the provider bills that account, the space's budget is neither checked
nor spent, and the Free plan's model limit doesn't apply. Call
`store_connection_need` for the app with one of these integrations, and paste
the key on the space's connections page:

| `using.provider` | integration  |
| ---------------- | ------------ |
| `openai`         | `openai-api` |
| `anthropic`      | `anthropic`  |
| `openrouter`     | `openrouter` |

A visitor's turn still counts against the visitors' share of the space's budget:
to OpenAI or Anthropic it goes on yaks.app's key, and to OpenRouter on yours.
`./api/ai/run` and speech are unchanged by these connections.

A call that starts under the budget finishes even if it goes over. The next one
is refused: the transcript gets a `refusal { code: 'limit' }` entry whose
`content.body` says which limit it reached, and the transcript stays `failed`
until a new entry asks again, on the 1st of the month or once the space's budget
is raised. A `refusal` row is the platform's, so a listing leaves it out unless
the filter names `refusal` or asks for transcript `entry` rows. Subscribe with
`&?refusal` to show the message.

A model's rate limit is shared by every app on the platform. A turn that hits it
is retried; after three failures in a row the transcript stays `failed` until a
new entry asks.

Builder definition edits do not regenerate existing outputs.
`store_builder_build` without redo flags builds only new bindings or changed
inputs. `outdated: true` redoes selected bindings made under an older
definition; `rebuild: true` redoes every selected binding, including unchanged
ones. Both accept `only` and `limit`. Try an alternate template or model as a
shadow first. `.build.outdated=true` finds older definitions;
`.built.current=true` keeps selecting the chosen take until its binding
disappears or another take is chosen. A successful redo adds takes, newest
chosen by default; `store_builder_choose` chooses a retained earlier output
without spending. List all takes with `.built.build=<build>&*`; `.chosen` shows
the one in use.
