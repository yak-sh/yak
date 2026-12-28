# @yaks/openrouter

OpenRouter model access through `@yaks/model`. Text requests use its stateless
Responses API, including streaming text and function calls. Alibaba models with
documented explicit caching use Chat Completions. A request whose model row asks
for image or audio output uses Chat Completions instead. A model listed in
`speech` uses OpenRouter's binary speech endpoint. The text and chat routes
accept image input and report usage, and the dollars OpenRouter says each
request cost as the reply's `cost`. They share media decoding and SSE parsing
with `@yaks/openai`, but use only OpenRouter credentials.

## Terms

- The **model** is what `responses` answers with: the
  [model interface](../model/README.md#model-interface), a function from a
  request to a reply.
- A **route** is the OpenRouter endpoint a request takes: **Responses**, **Chat
  Completions** or **speech**.
- The **key** is the person's OpenRouter API key, lent as `key()`.
- A **media receipt** is private provider output kept so media is delivered
  without paying again
  ([@yaks/model](../model/README.md#generated-media-recovery)).

## A text request

`fetch` answers here with a fixture stream, so nothing is sent or paid for.
Leave it out to call OpenRouter, and keep the key out of graph entities and
shared configuration files.

```ts
import { responses } from '@yaks/openrouter'
import { equal } from '@yaks/testing'

let events = [
  { type: 'response.output_text.delta', item_id: 'm1', delta: 'Hello' },
  {
    type: 'response.output_item.done',
    item: {
      id: 'm1',
      type: 'message',
      content: [{ type: 'output_text', text: 'Hello' }],
    },
  },
  {
    type: 'response.completed',
    response: {
      id: 'or-1',
      model: 'vendor/model',
      status: 'completed',
      usage: { input_tokens: 10, output_tokens: 3, cost: 0.00042 },
    },
  },
]
let sent = ''
let model = responses({
  key: () => 'fixture',
  fetch: (url) => {
    sent = String(url)
    return Promise.resolve(
      new Response(
        events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    )
  },
})
let reply = await model({
  model: 'vendor/model',
  items: [{ kind: 'user', text: 'Hello' }],
  tools: [],
})
equal(sent, 'https://openrouter.ai/api/v1/responses')
equal(reply.cost, 0.00042)
equal(model.mark?.(reply).openrouter, {
  response_id: 'or-1',
  cache_expires_at: null,
})
```

Model identifiers are OpenRouter's opaque `vendor/model` strings. Choose one
available to your account. Tool use and image input depend on the selected
model. There is no automatic model fallback or rewriting of identifiers.

## Listing models

`listing()` reads OpenRouter's catalogue as
[model](../model/README.md#providers-and-models-in-a-graph) rows, prices in
dollars per million tokens. The model's `list()` and `info(name)` read the same.

```ts
import { listing } from '@yaks/openrouter'
import { equal } from '@yaks/testing'

let [row] = await listing(() =>
  Promise.resolve(Response.json({
    data: [{
      id: 'vendor/model',
      context_length: 200000,
      pricing: { prompt: '0.000003', completion: '0.000015' },
    }],
  }))
)
equal(row, {
  name: 'vendor/model',
  context: 200000,
  price: { input: 3, output: 15 },
})
```

## Generated media

Set `model.modalities` to the output modes the model serves, for example
`["text", "audio"]` on Lyria. The session runner carries that into the request.
The local harness supplies the graph's `@yaks/blob` artifact store to this
adapter. Direct callers supply `media: { store }`. Audio uses OpenRouter's
streamed Chat Completions output; MP3 is the default format, and `media.audio`
can choose another documented format or a voice where the model supports it.
`speech: ['bytedance-seed/seed-audio-1-0']` sends that model's latest user text
to `/api/v1/audio/speech` and stores the returned MP3 bytes. Speech requests
need a media store and answer with an artifact, without a text reply. Image
output uses Chat Completions' `message.images` data URLs. Decoded bytes are
checked and stored before the reply returns; `reply.artifacts` carries addresses
and media types, never the encoded payload.

```ts
import { responses } from '@yaks/openrouter'
import { memoryBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { equal } from '@yaks/testing'

let model = responses({
  key: () => 'fixture',
  speech: ['bytedance-seed/seed-audio-1-0'],
  media: { store: artifactStore(memoryBlobs()) },
  fetch: (url) =>
    Promise.resolve(
      String(url).endsWith('/audio/speech')
        ? new Response(new Uint8Array([0x49, 0x44, 0x33, 4]), {
          headers: { 'x-generation-id': 'gen-1' },
        })
        : Response.json({ data: { total_cost: 0.02 } }),
    ),
})
let reply = await model({
  model: 'bytedance-seed/seed-audio-1-0',
  items: [{ kind: 'user', text: 'Say hello' }],
  tools: [],
})
equal(reply.items, [])
equal(reply.artifacts?.map((a) => [a.media_type, a.size]), [['audio/mpeg', 4]])
equal(reply.cost, 0.02)
```

The two Lyria rows use `google/lyria-3-clip-preview` and
`google/lyria-3-pro-preview`, served by the `openrouter` provider. Neither
supports function tools. A media request sends the conversation and requested
modalities without tool declarations.

## Exports and stored data

The root module exports `responses`, its `Options` type, and `openrouterDoc`,
the schema for `openrouter{response_id}`, and `listing` and `listed`. `./vocab`
exports that document and its `docs` list. `./provider` exports `providers`,
which a host that names OpenRouter in its configuration loads: the `openrouter`
model on the key the person's sign-in keeps. The session runner can use
`mark(reply)` to store response metadata in the graph. `Request.onAck` records
`openrouter{response_id}` at the first provider acknowledgement, before later
stream events are processed.

## Signing in

Signing in to OpenRouter is a connection through the built `openrouter`
integration of [@yaks/connections](../connections). Its PKCE exchange answers an
API key rather than tokens, and the key is the connection's secret. The adapter
only takes the key, from `key()`. Revoking the key is an OpenRouter account
action.

## Context and failures

OpenRouter's documented Responses API is stateless. Every request includes the
complete applicable conversation. This adapter sends `store: false`, never
`previous_response_id`, and exposes no continuation anchor. The response ID
identifies the provider's generation for diagnostics and cost lookup; it cannot
replay media. Expect higher request bytes than a provider supporting stored
continuation, especially for forks.

The Responses transport can retry transient failures before text reaches the
caller when no durable submission checkpoint is supplied. With
`Request.onSubmit`, it awaits that checkpoint immediately before the paid POST
and never retries the POST. A rejected checkpoint prevents submission.
Cancellation uses `Request.signal`. Native `image_generation` and `web_search`
declarations are not enabled on text requests; function tools remain available
there.

## Prompt caching

Tool declarations are sorted by name, with schema object keys sorted
recursively. Array order is preserved. Instructions precede the transcript;
appending items never regroups or rewrites earlier messages.

Anthropic text requests mark the stable instruction prefix and the latest three
request-ending transcript boundaries with Responses `prompt_cache_breakpoint`.
OpenRouter translates these into five-minute `cache_control` breakpoints across
Anthropic-compatible upstreams. Prior boundaries remain explicit even when more
than 20 new blocks are appended; a trailing marker alone cannot look back far
enough. Cache hints may move as old boundaries roll out, not message content.

Alibaba's documented explicit-cache models use Chat Completions with per-block
`cache_control`, the same stable-prefix and rolling boundaries, streamed text
and tool calls. Unsupported snapshot models get no explicit directives. Other
upstreams retain their documented automatic caching. Gemini uses implicit
caching, not the separately billed explicit storage path.

`Request.conversation` becomes `session_id` on Responses and chat. OpenRouter
pins routing from the first successful request, before any observed cache hit;
the routing session expires after ten minutes of inactivity. Speech sends
`x-session-id` for observability grouping only, not sticky routing.

Cache hits still depend on upstream minimum prefix lengths, expiry, and exact
prefix matches. Anthropic makes a cache write available only once the response
begins, so concurrent cold-prefix requests do not guarantee cache hits.
`usage.cached_tokens` preserves reported reads (including zero); absent counts
stay unknown. OpenRouter reports cache writes too, but the shared `Usage` shape
has no cache-write property. This adapter does not invent one or treat writes as
cache reads. The provider-reported dollar cost is preserved.

Official protocol references:

- https://openrouter.ai/docs/api_reference/responses/overview
- https://openrouter.ai/docs/guides/best-practices/prompt-caching
- https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- https://openrouter.ai/docs/guides/overview/multimodal/audio
- https://openrouter.ai/docs/guides/overview/multimodal/tts
- https://openrouter.ai/docs/guides/overview/auth/oauth

Tests capture interface requests and use mocked responses, not paid provider
calls. They check reusable prefixes, cache boundaries beyond the lookback
window, streamed text/tool assembly, reported usage, cancellation, errors, and
media.

Audio cost is the provider's billed amount: chat audio uses `usage.cost`, and
speech uses its `X-Generation-Id` to read `/api/v1/generation`'s
`data.total_cost`. Missing audio usage takes the same lookup. Only metadata
lookups retry; a paid generation is never replayed to obtain its bill.

## Private receipts and recovery

Supply `receipts: MediaReceipts` to keep
[media receipts](../model/README.md#generated-media-recovery) in durable private
storage. `Request.call` attributes each receipt to the original ask. Streamed
audio is checkpointed with `complete: false`; unfinished output stays private
and cannot be recovered as a finished artifact. The complete receipt is saved
before artifact conversion, storage, or cost lookup. `Request.onReceipt` is
awaited after each save, and `Request.onMedia` receives complete receipts only.
Responses and text Chat Completions also keep complete receipts.

`model.recover(call)` returns a saved reply or resumes artifact delivery and
cost lookup from its receipt. It never submits another generation. OpenRouter
generation metadata supplies cost, not replayable audio: a missing or partial
receipt fails recovery, leaving any provider spend unknown.

This example uses a private in-memory receipt store and a fixture response. A
host that needs recovery across process loss supplies durable private storage.

```ts
import { responses } from '@yaks/openrouter'
import type { MediaReceipt } from '@yaks/model'
import { equal } from '@yaks/testing'

let receipt: MediaReceipt | undefined
let posts = 0
let model = responses({
  key: () => 'fixture',
  speech: [],
  receipts: {
    read: () => Promise.resolve(receipt),
    save: (value) => {
      receipt = value
      return Promise.resolve()
    },
  },
  fetch: () => {
    posts++
    return Promise.resolve(
      new Response(
        'data: ' + JSON.stringify({
          id: 'generation',
          choices: [{ delta: { content: 'Hello' } }],
          usage: { cost: 0.001 },
        }) + '\n\ndata: [DONE]\n\n',
      ),
    )
  },
})
let reply = await model({
  call: 'ask',
  model: 'qwen/qwen3-max',
  items: [],
  tools: [],
})
equal(await model.recover!('ask'), reply)
equal(posts, 1)
```

## Cached-prefix expiry

Responses and Chat Completions preserve explicit `cache_expires_at` metadata and
mark `openrouter.cache_expires_at`. Missing metadata uses only the selected
provider row's documented retention through the session resolver; missing
retention remains cold. See
[cached-prefix expiry](../model/README.md#cached-prefix-expiry).

OpenRouter's
[prompt caching documentation](https://openrouter.ai/docs/guides/best-practices/prompt-caching)
describes different retention and cache controls for routed providers. A single
OpenRouter row can serve those different models, so it has no universal
retention default. Set `provider.cache_retention` only when that row's routed
models and cache configuration share a verified conservative retention. Neither
cached-token counts nor OpenRouter response caching imply prefix expiry.

## Limits

The package sends no native web search or image generation tool, keeps no
conversation at the provider, and records no cache-write tokens. It stores no
key and runs no sign-in: those are
[@yaks/connections](../connections/README.md)'s.

The effects facet installs a daily graph wake where the graph holds models. It
refreshes OpenRouter list prices, including long-context token rates. A local
override is preserved, and a failed fetch leaves all prices unchanged.

Compose that facet once per catalogue. Stores that take their prices from
another graph's model rows compose the `vocab` facet alone, so no daily wake
starts them while they are idle. On yaks.app the directory holds the catalogue;
app and Operator stores copy a model's price from it when a turn uses the model.
