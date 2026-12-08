# @yaks/workers-ai

Cloudflare Workers AI as an `@yaks/model` model, through the `AI` binding a
Worker is given. The binding is the authorization: there is no API key, no
endpoint and nothing to sign in to. Outside a Worker there is no binding, and so
no model.

```ts
import { type Binding, workersAi } from '@yaks/workers-ai'

// `ai` is a Worker's `env.AI`: the binding its Wrangler configuration names.
const hello = async (ai: Binding) => {
  const reply = await workersAi(ai)({
    model: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
    items: [{ kind: 'user', text: 'Hello' }],
    tools: [],
  })
  return reply.items
}
```

Model identifiers are Workers AI's own `@cf/…` names. Tool use depends on the
model you choose.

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

## Typed questions

A request carrying `questions` goes to a structured model such as Jev
(`typesafe/jev`) as `run(model, {state, questions})`: the chat messages above
are the state, and the questions are sent as they were asked. The reply has no
items; its `answers` are the model's, by question name, each keeping `type`,
`noul`, `choice`, `score`, `confidence` and `probabilities`. A chat model asked
questions refuses them at the binding. A reply that carries no `answers` is one
this package cannot read, and throws a plain `Error`: a defect to report, not a
refusal to expect.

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
binding's message. An image item throws `ModelError` with code `image`, since
images are not sent. A `ModelError` the binding throws itself (a binding that
meters its caller, say) and anything else it throws are passed on as they were
thrown. That includes an input the model refuses (5006 and its kin), since an
input this package builds is a defect; `unfit(e)` tells one apart, for a door
that passes its caller's input through whole.

Tests use a stand-in binding, not paid inference.

## Native image generation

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

## Recovering generated media

A host supplies `receipts: MediaReceipts` backed by private secure storage. The
adapter saves the provider response, original request ID and known cost before
downloading or storing audio. Temporary URL credentials stay inside that private
record, never in transcript text or delivery errors.

`model.recover(originalAsk)` only downloads/stores that recording. It cannot
request generation. A saved reply makes repeated recovery return the same
artifact. `Request.call` attributes it to its original ask; `onMedia` records
known cost before delivery. A failed receipt write stops delivery.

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

`native(lent, options, spending)` is the binding's own door, for a host that
passes a caller's input through whole: a call is priced from the catalogue, held
to what the host's `Spending` affords (its output tokens cut to fit), refused
before anything is spent where its price has no bound, and settled at its
usage's cost. The account's spent credit is reported through `spending.report`;
an input the model refuses (`unfit`) is refunded and refused as `bad_request`.
It answers what the model said, out of AI Gateway's envelope.

Existing native calls to the retired `@cf/myshell-ai/melotts` still take
`{prompt, lang?}` and return `{audio}` containing base64 MP3. English (the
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
