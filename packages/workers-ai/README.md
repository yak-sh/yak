# @yaks/workers-ai

Cloudflare Workers AI as an [@yaks/model](../model) model, through the `AI`
binding a Worker is given. The binding is the authorization: there is no API
key, no endpoint and nothing to sign in to. Outside a Worker there is no
binding, and so no model.

`@yaks/workers-ai/worker` also defines the private `ModelHost` service
entrypoint for a hosted executor. It forwards the executor's callbacks to an
`InferenceKernel` supplied by the platform; it exposes no public `fetch`.

## Terms

- The **binding** is a Worker's `env.AI`, named by its Wrangler configuration
  (`Binding`): `run(model, input, options)`.
- A **model** here is @yaks/model's `Model`: it takes a **request** (`Request`:
  the model's name, conversation **items** and tools) and answers a **reply**
  (`Reply`).
- A `ModelError` is an expected failure carrying a `code`.

## Ask a model

`workersAi(env.AI)` is the model. The binding here and below is a stand-in that
answers without inference.

```ts
import { type Binding, workersAi } from '@yaks/workers-ai'
import { equal } from '@yaks/testing'

let ai: Binding = {
  run: async () => ({
    response: 'Looking.',
    tool_calls: [{ name: 'look', arguments: { q: 1 } }],
    usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
  }),
}
let reply = await workersAi(ai)({
  model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
  items: [{ kind: 'user', text: 'Hello' }],
  tools: [{ name: 'look', description: 'Look', parameters: {} }],
})
equal(reply.items.map((i) => i.kind), ['assistant', 'call'])
let [, call] = reply.items
equal(call.kind == 'call' && [call.name, call.args], ['look', '{"q":1}'])
equal(reply.usage, {
  input_tokens: 10,
  output_tokens: 3,
  total_tokens: 13,
})
```

Model identifiers are Workers AI's own `@cf/…` names. Tool use depends on the
model you choose.

## Document conversion

`@yaks/workers-ai/documents` adapts the Workers AI `toMarkdown` binding and
Cloudflare Images. `markdown` returns converted text or the binding's format
failure. `legible` keeps image types the vision model can read and asks the
Images binding to convert other supported formats to JPEG.

## What is sent and read

A request becomes one
`run(model, {messages, tools, max_tokens, reasoning_effort})` call. Instructions
and `instruction` items are `system` messages, a call joins the assistant
message it follows as a `tool_calls` entry in OpenAI's shape
(`{id, type: 'function', function: {name, arguments}}`, which GLM requires), and
a result is a `tool` message naming the call it answers. `Request.tokens` is
sent as `max_tokens`; without it the model's own default applies, and so does
`Request.effort`, sent as `reasoning_effort` (GLM's `low`, `high`, `max`).

Models in the catalog answer one of two shapes, and both are read: the binding's
own (`response`, and a flat `tool_calls` of `{name, arguments}`) or OpenAI's
chat completion (`choices[0].message`). A third-party model such as Jev answers
inside AI Gateway's envelope, `{state, result}` (with optional
`gatewayMetadata`), and `said()` takes its `result` out before anything is read.
A call that arrives without an id is given one derived from the reply's, so a
result can always name its call. `usage.prompt_tokens`, `completion_tokens`,
`total_tokens` and `cached_tokens` become the reply's usage; a count the model
leaves out stays unknown. Cached counts also come from
`usage.input_tokens_details.cached_tokens` or
`usage.prompt_tokens_details.cached_tokens`.

`usageOf(answer)` is that reading, exported, for whoever holds a raw answer from
the binding (a meter counting a call made without this package): it reads a chat
model's `prompt_tokens` and `completion_tokens`, and the `input_tokens` and
`output_tokens` a structured model reports.

```ts
import { usageOf } from '@yaks/workers-ai'
import { equal } from '@yaks/testing'

equal(usageOf({ usage: { input_tokens: 7, output_tokens: 2 } }), {
  input_tokens: 7,
  output_tokens: 2,
})
```

## Typed questions

A request carrying `questions` goes to a structured model such as Jev
(`typesafe/jev`) as `run(model, {state, questions})`: the chat messages above
are the state, and the questions are sent as they were asked. The reply has no
items; its `answers` are the model's, by question name, each keeping `type`,
`noul`, `choice`, `score`, `confidence` and `probabilities`. A chat model asked
questions refuses them at the binding. A reply that carries no `answers` is one
this package cannot read, and throws a plain `Error`: a defect to report, not a
refusal to expect.

```ts
import { workersAi } from '@yaks/workers-ai'
import { equal } from '@yaks/testing'

let jev = workersAi({
  run: async () => ({
    state: 'Completed',
    result: { answers: { open: { type: 'noul', noul: 0.9 } } },
  }),
})
let reply = await jev({
  model: 'typesafe/jev',
  items: [{ kind: 'user', text: 'The door stands open.' }],
  tools: [],
  questions: { open: { type: 'noul', instructions: 'The door is open.' } },
})
equal(reply.answers, { open: { type: 'noul', noul: 0.9 } })
```

The whole reply arrives at once, so `onText` is called once with all of its
text. `signal` is checked before the call and after it; the binding call itself
cannot be interrupted.

## Context and failures

Workers AI keeps nothing between requests. Every request carries the whole
conversation, and the model has no `anchor`, `mark` or `vocab`. A request's
`conversation` is forwarded as
`run(model, input, {extraHeaders: {'x-session-affinity': conversation}})`, so
supported models can reuse their cached prefix. Tool definitions are ordered by
name without changing the caller's array. Affinity improves routing; it does not
guarantee a cache hit, nor add caching to a model that does not support it.

A rate limit, a model at capacity or a request the model timed out on (Workers
AI's 3046) throws `ModelError` with code `busy` and the binding's own message.
Credits the account has spent (a partner model such as Jev is paid from prepaid
AI Gateway credits) throw one coded `limit`, a ceiling asking again would meet
too. A model gated behind a license the account has not accepted (Workers
AI's 5016) throws one coded `model`: it is not offered until the account holder
accepts the license, so the message never tells the caller to accept it. A name
Workers AI has no model by (its 5007) throws one coded `model` too, with the
binding's message. An image item is sent as an `image_url` part (a structured
model gets `images` beside its state), and a document item throws `ModelError`
with code `document`. A `ModelError` the binding throws itself (a binding that
meters its caller, say) and anything else it throws are passed on as they were
thrown. That includes an input the model refuses (5006 and its kin), since an
input this package builds is a defect; `unfit(e)` tells one apart, for a door
that passes its caller's input through whole.

Every call goes through [@yaks/outside](../outside/README.md). A model run, a
file conversion and a generated file's download are each sent once. A read of
the catalogue, a model's page or the pricing page is sent up to three times
while Cloudflare fails to answer it. `observe` (from a provider's host,
@yaks/model `Lent.observe`) hears how each call fares, and an error whose
failures it heard is marked `counted`.

```ts
import { unfit, workersAi } from '@yaks/workers-ai'
import { ModelError } from '@yaks/model'
import { equal, throws } from '@yaks/testing'

let busy = workersAi({
  run: () => Promise.reject(new Error('3046: Request timeout')),
})
let error = await throws(() =>
  busy({ model: '@cf/x/y', items: [{ kind: 'user', text: 'Hi' }], tools: [] })
)
equal((error as ModelError).code, 'busy')
equal(unfit(new Error("5006: Error: oneOf at '/' not met")), true)
```

## Native calls

A **native** call passes the caller's own input to the binding and answers what
the model said (see [As a plugin](#as-a-plugin)). The rules below apply to it.

### Native image generation

For `@cf/black-forest-labs/flux-1-schnell`, the native `run` door (including an
app's `./api/ai/run`) accepts `prompt` and optional `steps` (default 4, maximum
8). It returns the binding's `{image: "<base64>"}` object and reads Cloudflare's
published tile and step rates, reserves the charge for one 1024×1024 image
before generation, and settles against the returned size. It does not send
inference if the current rate is missing or the budget cannot cover the quote.

## Music artifacts

`workersAi(binding, {media: {store}, fetch?})` supports the Workers AI music
response (`{audio: HTTPS URL}`, optionally inside Gateway's `result`). The
provider fetches it without credentials, bounds it by `media.maxBytes` (64 MiB
default), validates its format and persists it through `ArtifactStore`. The
reply carries `artifacts` with an audio call id and `cost` in dollars. Missing
storage refuses before inference.

`music(model)` distinguishes music request schemas from chat. ElevenLabs
`elevenlabs/music-v2` gets a text prompt and MP3 output; duration stays in the
prompt. MiniMax `minimax/music-2.6` gets a text prompt and its required lyrics
and instrumental flags. MiniMax vocals require `Request.input.lyrics` (authored
syllables are supported) or explicit `lyrics_optimizer:true`; missing both
refuses before inference. `Request.input.is_instrumental:true` means no vocals,
never inferred from the prompt. Native parameters are carried from a
transcript's `sending{input}` to `Request.input`; ElevenLabs accepts explicit
`music_length_ms` there. This adapter never invents lyrics or parses duration.
The model's own id is sent to `binding.run`; this package seeds no model rows or
allowed-model catalogue.

Cloudflare's published tariffs are $0.0025 per output audio second for
ElevenLabs, and $0.15 per track plus $0.01 when MiniMax generates lyrics.
`audioSeconds(bytes)` measures MP3 layer III frame duration, including variable
bitrate; `audioPrice(model, input, seconds)` prices it.
`pricedAudio(model, input, answer, {fetch?, signal?, maxBytes?})` fetches and
returns `{bytes, mediaType, cost}` for hosts metering a raw binding response.
Audio is never priced as estimated text tokens. A host debits `Reply.cost`
against its existing account budget; this adapter introduces no allowance.

Partner model ids are routed with `gateway: {id: 'default'}` in binding options,
as Cloudflare's AI Gateway binding reference requires. Native `@cf/` ids stay
direct. `workersAi(binding, {gateway: 'name'})` selects a host's gateway, and
`routing(model, options, gateway?)` gives raw binding callers the same routing
while preserving affinity headers and an explicit gateway.

With storage, a track comes back as an artifact of the reply:

```ts
import { audioPrice, workersAi } from '@yaks/workers-ai'
import { memoryBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { equal } from '@yaks/testing'

// One MP3 frame.
let mp3 = new Uint8Array(576)
mp3.set([255, 251, 180, 0])

let model = workersAi({
  run: async () => ({
    state: 'Completed',
    result: { audio: 'https://audio.example/song.mp3' },
  }),
}, {
  media: { store: artifactStore(memoryBlobs()) },
  fetch: async () => new Response(mp3),
})
let reply = await model({
  model: 'minimax/music-2.6',
  items: [{ kind: 'user', text: 'A slow waltz' }],
  input: { is_instrumental: true },
  tools: [],
})
equal(reply.artifacts?.map((a) => a.media_type), ['audio/mpeg'])
equal(reply.cost, 0.15)
equal(audioPrice('elevenlabs/music-v2', {}, 10), 0.025)
```

## Recovering generated media

A host supplies `receipts: MediaReceipts` backed by private secure storage. The
adapter saves the provider response, original request ID and known cost before
downloading or storing audio. Temporary URL credentials stay inside that private
record, never in transcript text or delivery errors.

`model.recover(originalAsk)` only downloads/stores that recording. It cannot
request generation. A saved reply makes repeated recovery return the same
artifact. `Request.call` attributes it to its original ask; `onMedia` records
known cost before delivery. A failed receipt write stops delivery.

```ts
import { workersAi } from '@yaks/workers-ai'
import type { MediaReceipt, MediaReceipts } from '@yaks/model'
import { memoryBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { equal, throws } from '@yaks/testing'

let held = new Map<string, MediaReceipt>()
let receipts: MediaReceipts = {
  read: async (call) => held.get(call),
  save: async (receipt) => void held.set(receipt.call, receipt),
}
let generated = 0, down = true
let mp3 = new Uint8Array(576)
mp3.set([255, 251, 180, 0])
let model = workersAi({
  run: async () => {
    generated++
    return {
      state: 'Completed',
      result: { audio: 'https://audio.example/song.mp3' },
    }
  },
}, {
  receipts,
  media: { store: artifactStore(memoryBlobs()) },
  fetch: async () => {
    if (down) throw new Error('offline')
    return new Response(mp3)
  },
})
await throws(() =>
  model({
    call: 'ask-1',
    model: 'minimax/music-2.6',
    items: [{ kind: 'user', text: 'A slow waltz' }],
    input: { is_instrumental: true },
    tools: [],
  })
)
down = false
let reply = await model.recover!('ask-1')
equal([reply.artifacts?.length, generated], [1, 1])
```

On yaks.app an editor posts `{"call":"<original ask eid>"}` to
`./api/ai/recover`. This also accounts an already attached recording, without
reading its private receipt or downloading again. Original-call accounting and
the account debit commit atomically once, so repeats never spend twice.

## As a plugin

`@yaks/workers-ai/provider` is the plugin a config names (@yaks/model
`ProviderFacet`). It serves `workers-ai` over the binding its options are lent,
`ai` (written `{"binding": "AI"}` in a Worker's config), routing partner models
through `gateway`; the host lends its transport, artifact store and receipts.
Without a binding every call is refused (`ModelError` `unbound`). A model's
`quote(request, remaining)` prices a track of music before it is made
(`musicQuote`), and is undefined for a request its tokens price.

`@yaks/workers-ai/bindings` exports `AiBindings` for a Worker's environment and
`bindingOptions(successors?)` for the provider config. The option references
`AI` and `AI_GATEWAY` are resolved against the Worker's bindings by the host.

`native(lent, options, spending)` is the binding's own door, for a host that
passes a caller's input through whole: a call is priced from the catalogue, held
to what the host's `Spending` affords (its output tokens cut to fit), refused
before anything is spent where its price has no bound, and settled at its
usage's cost. The account's spent credit is reported through `spending.report`;
an input the model refuses (`unfit`) is refunded and refused as `bad_request`.
It answers what the model said, out of AI Gateway's envelope, with a chat
completion's text also as `response`.

A native call to `@cf/myshell-ai/melotts`, which Cloudflare has retired, takes
`{prompt, lang?}` and returns `{audio}` containing base64 MP3. English (the
default) and Spanish use Deepgram Aura-2 at its published character rate; other
languages are refused rather than voiced in the wrong language.

For native text-to-speech, the model's published input character rate is used
for the quote and settlement. The same rate is included in `list()` as
`speechPerThousand`. Speech models appear in the list when their cost can be
quoted from the input text. A direct call to an active speech model returns a
`Response` with the audio body.

Native DistilBERT sentiment classification uses the published input-token rate.
It accepts a single nonempty `text` string, uses its size to bound the charge
even when the catalogue gives no context window, and settles at the reserved
amount if no usage is reported.

Native ResNet-50 image classification takes `{ image: number[] }`, one image as
bytes. It reserves the model page's per-request rate before calling Workers AI
and charges that rate on success. If the rate is missing, it does not run.

`native()` makes those calls. Here the binding, the model pages `fetch` reads
and the host's `Spending` are stand-ins; each call reserves its quote and
settles its cost:

```ts
import { native } from '@yaks/workers-ai/provider'
import { memoryBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { equal } from '@yaks/testing'

// A 1×1 PNG, and the pages Cloudflare publishes rates on.
let png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ'
let pages: Record<string, string> = {
  'platform/pricing':
    '| `@cf/black-forest-labs/flux-1-schnell` | $0.01 per 512x512 tile, $0.001 per step |',
  'aura-2-en': `Text-to-Speech • Deepgram
| Unit Pricing | $0.03 per 1k input characters |`,
  'distilbert-sst-2-int8': `Text Classification • Hugging Face
| Unit Pricing | $0.0263 per M input tokens |`,
  'resnet-50': `Image Classification • Microsoft
| Unit Pricing | $0.000002 per inference request |`,
}
let fetcher = async (url: string | URL | Request) =>
  new Response(
    Object.entries(pages).find(([name]) => String(url).includes(name))![1],
  )

let ai = {
  run: async (model: string) =>
    model.includes('flux')
      ? { image: png }
      : model.includes('aura')
      ? new Response('mp3', { headers: { 'content-type': 'audio/mpeg' } })
      : [{ label: 'POSITIVE', score: 0.9 }],
}
let settled: number[] = []
let door = native(
  { store: artifactStore(memoryBlobs()), fetch: fetcher },
  { ai },
  {
    hold: async (quote) => ({
      value: quote(1)!,
      settle: async (dollars) => void settled.push(dollars),
    }),
  },
)

// An image: reserved at 1024×1024, settled at the size returned.
equal(
  await door.run('@cf/black-forest-labs/flux-1-schnell', { prompt: 'A fox' }),
  { image: png },
)
equal(settled.at(-1), 0.01 + 4 * 0.001)

// Speech, asked of the retired MeloTTS: base64 audio, priced by character.
equal(await door.run('@cf/myshell-ai/melotts', { prompt: 'Hello' }), {
  audio: btoa('mp3'),
})
equal(settled.at(-1), 5 / 1000 * 0.03)

// Text and image classification.
let labels = [{ label: 'POSITIVE', score: 0.9 }]
equal(
  await door.run('@cf/huggingface/distilbert-sst-2-int8', { text: 'Lovely' }),
  labels,
)
equal(
  await door.run('@cf/microsoft/resnet-50', { image: [137, 80, 78, 71] }),
  labels,
)
equal(settled.at(-1), 0.000002)
```

## Embedding

`@yaks/workers-ai/graph` lends the host an embedder named `workers-ai`
(@yaks/host `Host.embedders`), over the binding its options are lent (`ai`),
which @yaks/embedding selects with
`embedder: {"provider": "workers-ai", "model": …, "dim": …}`. Texts asked
together ride one `run(model, {text: [...]})`, and a model trained for it is cut
to `dim` and renormalized. An input the model will not take is `Refused`, so
@yaks/embedding asks a batch again a text at a time; any other failure on
Workers AI's side (`3048: Unknown internal error`) is asked again after its
pauses. Where no binding is lent, it lends nothing. `embedder(options)` makes
one directly.

```ts
import { embedders } from '@yaks/workers-ai/graph'
import { equal } from '@yaks/testing'

let ai = {
  run: async (_model: string, input: unknown) => ({
    data: (input as { text: string[] }).text.map(() => [2, 0, 0]),
  }),
}
let embedder = embedders({}, { ai })['workers-ai']({
  model: '@cf/qwen/qwen3-embedding-0.6b',
  dim: 2,
})
equal([...await embedder.embed('hello')], [1, 0])
```

## Limits

Workers AI keeps nothing between requests, is sent no documents and cannot
interrupt a binding call under way. Choosing models and prices for a host is
[@yaks/model](../model)'s.
