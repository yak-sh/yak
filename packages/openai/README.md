# @yaks/openai

An OpenAI Responses API client and an adapter for `@yaks/model`. The client
handles streamed responses, credentials, retries, and errors. It does not open a
database or persist conversations. Applications can call it directly, or use
`@yaks/session` to save requests, replies, usage, and response IDs in a graph.
Optional generated images are written through a storage callback supplied by the
application.

## Exports

- `responses(options)` returns a provider-neutral `Model` from `@yaks/model`.
- `transport(options)` returns the lower-level Responses client, with `run()`
  and `reach()` methods. `frames(stream)` decodes server-sent events (SSE).
- `fromEnv` reads an API key from an application-supplied environment function;
  `fromChatGPT` takes an OAuth bearer and derives its account. `OPENAI` and
  `CODEX` identify the two default endpoints.
- `input`, `body`, and `items` convert between model requests/replies and
  Responses API data. `ResponseError` describes transport failures; exported
  types describe options, credentials, events, results, usage, and images.
- `listing(credential, fetch?, refresh?, headers?, options?)` reads the
  credential's `/models` catalog. Transient HTTP failures (408, 409, 429, 5xx,
  and provider capacity codes) and dropped connections retry at the fetch
  boundary, twice by default. `options.retries` and `options.pause` configure
  that bounded retry. Backoff grows from one second to at most a minute;
  `Retry-After` seconds or HTTP dates are a lower bound, even above a minute.
  Exhausted transient failures remain retryable `ModelError`s; authentication,
  validation, and spent quota fail fast. A supplied Codex refresh runs once on
  401. Catalog error messages never repeat the provider's response body.
- `@yaks/openai/batches` is `@yaks/model/batch`'s `Batches` over OpenAI's Batch
  API: the requests are uploaded as one JSON-lines file of Responses requests
  (their system text as `instructions`) and run at half the price within a day;
  `results` reads the output and error files back as answers. Requests naming
  the same `cache` are sent with it as `prompt_cache_key`, so the prefix they
  share is read from OpenAI's cache. `lineOf` and `answerOf` turn one request
  and one line between the neutral shapes and the API's.
- `openaiDoc` and `OPENAI_COMP` describe the `openai{response_id}` component.
- `./provider` is the plugin a config names (@yaks/model `ProviderFacet`): it
  serves `openai`, signed in with its own `key`, `OPENAI_API_KEY` or the
  person's ChatGPT grant. Its options turn `images` and `web` off, or aim it at
  another OpenAI-compatible endpoint (`base`, with `headers` on every request)
  or at OpenAI through a Cloudflare AI Gateway (`gateway`: its `account` and
  `id`, and the `token` of a gateway that keeps OpenAI's key itself). An
  endpoint is opened by the key, the lent `openai` key, or by nothing, which
  leaves the gateway to authenticate the call. `hosts(options)` says where those
  models call, so a host sends a credential it lends them nowhere else.
  `native(lent, options, spending)` is its own door (@yaks/model `Native`) for a
  host that passes a caller's chat input on: it answers only the names
  `options.aliases` maps to OpenAI models, as one Chat Completions call each,
  taking the dialect OpenAI-compatible servers share (`prompt`, `max_tokens`,
  flat tools, a bare JSON schema; sampling and template settings dropped, no
  reasoning unless asked) and answering OpenAI's completion with the text as
  `response` and its calls flat beside it. Each call is held to the model's list
  price and published window before it is made and settled at its usage; nothing
  OpenAI refused is paid for. `@yaks/openai/vocab` exports `openaiDoc` and
  `docs` for schema loading.

## Install

```sh
deno add jsr:@yaks/openai
```

## Use

```ts ignore
import { fromEnv, responses } from '@yaks/openai'

let model = responses({
  credential: () => fromEnv(Deno.env.get)!,
  web: false, // Enable provider-hosted search when the application needs it.
})
let reply = await model({
  model: 'your-model-id',
  items: [{ kind: 'user', text: 'hi' }],
  tools: [],
})
console.log(reply.items)
```

An application owns credential storage and refresh. API keys use the public API.
A ChatGPT OAuth grant can use the Codex backend: `fromChatGPT` derives the
account from its access token, and the application passes a refresh function to
`responses`. The native harness keeps its grant in a graph connection.

Every HTTP request streams and is read to the end. The returned reply contains
completed model items. Supply `request.onText` to receive text deltas while the
request runs. Reasoning and other provider-specific items are available through
the lower-level transport rather than the neutral model item list.

`store` defaults to `false`. The model's `mark(reply)` returns
`openai{response_id}` for the caller to persist; it does not write the graph
itself. With `store: true`, `anchor(components)` returns that ID so a session
can continue from a stored response and send only subsequent context. Without
storage, `anchor` returns nothing and the caller replays the conversation. The
Codex backend requires `store: false`. A request whose anchor the API no longer
holds (past OpenAI's retention, 30 days by default) is refused with a
`ModelError` coded `UNANCHORED` (@yaks/model), and the caller sends the whole
conversation again.

A request with a cache prefix (`Request.cachePrefix`) sends its instructions as
the conversation's first items, the shared part ending at a 12-hour breakpoint,
then declares the tools only some requests have in an `additional_tools` item
after them. An anchored one sends neither again: the conversation OpenAI holds
already has them. It declares only the tools its anchor's request lacked
(`Request.held`), so loading a tool mid-conversation keeps the cached prefix,
and @yaks/session anchors such a request only while its instructions read as the
anchor's did. Measured on GPT-6.2 Sol (T-2432): a later request with a different
roster read the shared prefix, and an anchored request that added a tool read
22,958 of its 24,323 tokens from the cache.

Don't run such requests in background mode (`background`). There OpenAI also
declares the `additional_tools` ahead of the breakpoint: the same request
counted 33,328 input tokens against 21,805 in the foreground, nothing after a
changed roster was read from the cache, and an anchored request that added a
tool read none of it.

The `openai` provider a config names (`./provider`) stores on OpenAI's own API,
reached on a key (`key`, `OPENAI_API_KEY`) or through the AI Gateway
(`gateway`), and anchors each request on the reply before it. Through the Codex
backend a ChatGPT grant reaches, or another endpoint a config names (`base`), it
stores nothing and replays.

Operational transport failures are mapped to `ModelError`, except a provider
`invalid_request_error`, which remains a `ResponseError` so callers can inspect
invalid request history. The `ModelError` keeps the provider's message, the
transport's `retry` for a failure that may pass, and `response{body, headers}`:
the redacted body and the limit headers, never the request's. Other exceptions,
including application callback failures, propagate unchanged.

## Submission checkpoints and recovery

The adapter awaits `request.onSubmit` immediately before the paid POST and
`request.onAck` with `openai{response_id}` at the first provider
acknowledgement. Supplying `onSubmit` prevents automatic paid retries, including
a 401 credential refresh. If the endpoint explicitly rejects the effort setting
with HTTP 400, the adapter corrects the request once without it or the default
summary, under the same submission checkpoint. It does not retry an uncertain
submission. Credential loading may retry before submission. The low-level
transport offers the same boundary through `run(request, { submit })`, passing
the wire request body to the callback. Its `event` callback is awaited before
the next frame; a callback failure propagates without a provider retry.

Supply `receipts` to save private
[media receipts](../model/README.md#generated-media-recovery) before image
conversion or reply delivery. The adapter records text responses too. It retains
partial image events with `complete: false`; these cannot be recovered as a
finished reply. Complete receipts contain the original call, wire request,
provider response, completed output items and any reported cost. `onReceipt`
runs after saving each receipt; `onMedia` runs only for a complete receipt. Keep
both callbacks and storage private, since they contain image payloads.

`model.recover(call)` delivers a complete receipt without another paid POST and
saves the reply for repeated recovery. A missing receipt remains missing;
recovery does not ask the provider to generate a replacement. This example uses
a scripted provider and memory storage:

```ts
import { equal } from '@yaks/testing'
import type { MediaReceipt } from '@yaks/model'
import { responses } from '@yaks/openai'

let receipt: MediaReceipt | undefined
let posts = 0
let model = responses({
  credential: () => ({ token: 'example' }),
  receipts: {
    read: async () => receipt,
    save: async (value) => {
      receipt = value
    },
  },
  fetch: async () => {
    posts++
    return new Response(
      'data: ' + JSON.stringify({
        type: 'response.completed',
        response: {
          id: 'response-1',
          model: 'example',
          status: 'completed',
          output: [],
        },
      }) + '\n\n',
    )
  },
})
let reply = await model({
  call: 'ask-1',
  model: 'example',
  items: [],
  tools: [],
})
equal(await model.recover!('ask-1'), reply)
equal(posts, 1)
```

## Provider-native transport

`responses` adapts the shared `transport` to neutral model items. A caller that
needs encrypted reasoning replay, usage, rate limits, unknown provider events,
or the details of a partial failure can use that same HTTP transport directly:

```ts ignore
import { fromEnv, transport } from '@yaks/openai'

let client = transport({
  credentials: {
    get: () => fromEnv(Deno.env.get)!,
    // refresh: renewBearer, // invoked at most once after a 401 per run
  },
  stallMs: 60_000,
  redact: true,
})
let result = await client.run({ model: 'your-model-id', input: [] }, {
  // signal: controller.signal,
  event: (frame) => {
    if (frame.type == 'response.output_text.delta') {
      // A transient delta; completed items come back in result.items.
    }
  },
})
```

The watchdog covers connection, first frame, and gaps between frames (also an
HTTP error body). Each frame resets it; `0` (the default) disables it. Caller
cancellation stays an abort, not a stall. The frame hook runs after redaction,
before terminal-item collection; it includes unknown events too. The transport
reads through EOF and requires a completed response naming its serving model.

Redaction is opt-in: it scrubs credential token/account values from provider
frames and HTTP error reasons, remembers old credentials across refresh and
later runs, and hides credential-loader exception messages. It is not a general
PII filter. Observation vocabulary is not part of this package.

The native transport defaults to two bounded retries for credential loading and
for transient request failures: an unestablished connection, a truncated body, a
stalled stream, a stream ending without completion or in `response.failed` or
`error`, a 5xx or 429, and any failure whose provider `code` indicates capacity
(`server_is_overloaded`, `server_error`, `overloaded`, `overloaded_error`,
`rate_limit_exceeded`) whatever its status. Auth and validation refusals, and a
code that says the request itself cannot succeed (a spent allowance, a prompt
too long or refused), fail fast. `Retry-After`, or a rate limit's "try again
in", extends the backoff, up to 60s. One refresh on 401 when supplied. `retries`
sets the attempt limit and `pause` supplies the delay function. `patienceMs` can
extend HTTP retries beyond that limit; its default of zero keeps the attempt
limit. `clock` (an @yaks/fp `Clock`, the runtime's by default) is the time the
watchdog, the backoff, a `Retry-After` date and `reach()`'s timeout keep, so a
test hands the transport a clock of its own. `run(request, { noRetry: true })`
prevents replay; a function can defer that decision until partial output is
exposed. `shape` replaces the default request shaping for compatible providers;
otherwise requests always stream, default to `store: false`, and request
encrypted reasoning. `reach()` probes `/models` with a five-second timeout: any
HTTP answer proves connectivity, not authorization.

Native failures are `ResponseError`s with a stable `kind` and optional provider
`code` (the error body's or event's `code`, or its `type` when the code is
null), HTTP `status`, rate `limits` (Retry-After, `x-ratelimit-*` and the Codex
backend's `x-codex-*` plan windows), the redacted `body` the provider sent (an
error status's body, or the event that ended the stream), and partial
`items`/`evidence`. Its message is the provider's own: the code and message it
sent, and `(rate limited; asked to wait 2s)` for a rate limit. Fetch failures
include a bounded, redacted cause chain with URL parameters removed. The model
adapter uses the same retry defaults and stops replay after it has delivered a
public text delta, preventing duplicate streamed text. It accepts the transport
policies plus `refresh`, `signal`, and `event`; error mapping and continuation
behavior are described above. `frames(stream)` exposes the same SSE decoder
without transport policies or redaction and releases its reader on exit.

Completed Responses usage is returned as provider-neutral `Reply.usage` and
persisted by the session on the model-request entry's `usage` component. Counts
include input, output, total, cached input, and reasoning output tokens when
reported. Cached tokens are part of input, and reasoning tokens are part of
output; neither should be added again. Missing counts remain unknown, not zero.
The provider does not report a cache expiration timestamp here; a cache hit
records past reuse, not a promise that the next request will hit the cache.

## Native image generation

Image generation is opt-in. Supply an external binary store through the existing
`@yaks/blob` backend interface:

```ts
import { artifactStore } from '@yaks/blob/identify'
import { fileBlobs } from '@yaks/file/blobs'
import { responses } from '@yaks/openai'

const apiKey = Deno.env.get('OPENAI_API_KEY')!
const model = responses({
  credential: () => ({ token: apiKey, base: 'https://api.openai.com/v1' }),
  images: {
    tool: { output_format: 'png', quality: 'auto' },
    store: artifactStore(fileBlobs('/private/artifacts')),
  },
})
```

The option adds OpenAI's native `image_generation` tool alongside function
tools. It is not a function tool implemented by the application. Use a Responses
model that supports it (for example `gpt-4.1`), with API access to image
generation. The adapter does not assume every model or the Codex subscription
endpoint supports the tool. See the current
[OpenAI image generation guide](https://developers.openai.com/api/docs/guides/tools-image-generation)
for model availability, permissions, settings, and pricing.

Completed `image_generation_call` items are decoded, checked against a default
32 MiB per-image limit and their PNG/JPEG/WebP signature, then persisted before
returning the reply. `reply.artifacts` contains addresses and metadata, never
base64. Partial or incomplete images are not published. Image payloads are
removed from the adapter's event callback, including nested completion events.
The low-level transport is still a raw protocol interface: consumers using it
directly must not log raw image events.

The check validates format signatures, not full image decoding. Dimensions are
not inferred. A storage error fails the response rather than claiming an image
was saved. A failed graph write after a successful external write can leave an
unreferenced blob; cleanup is not automatic. No live-provider generation was
used in the automated tests.

When `images` provides a storage callback, the tool is offered on every request,
including OAuth, unknown models, and custom endpoints. Omitting `images`
disables it. The legacy `auto` option is deprecated and ignored; it no longer
filters models or endpoints. The server decides whether the tool is supported.

Provider errors propagate without a speculative retry that removes the tool.
There is no reliable structured capability-rejection contract across these
endpoints, so the adapter does not infer support from error-message substrings
or cache negative observations. No paid capability probes are performed.

## GPT Image models

The `openai` provider answers a GPT Image model's name
(`gpt-image-2.6-sunburst`, `gpt-image-2.6-flare`, `gpt-image-2.5-sunburst`,
`gpt-image-2.5-flare` and their snapshots) through the Image API's
`/images/generations` door instead of Responses. With `kind: 'image'` items it
uses `/images/edits`, passing the bytes as data URLs in `images`. References are
PNG, JPEG or WebP, up to 16, at most 14 MiB each. Their labels precede the
newest user text in the prompt. Invalid references fail before submission; no
reference is silently dropped. Without image items the newest user text is the
prompt, as before. `Request.input` may carry `size`, `quality`, `background`,
`output_format` (`png`, `jpeg` or `webp`), `output_compression`, `moderation`
and `complexity`, and anything else is refused as `bad_request` before a call.
One image is made. Its answer is saved as a private media receipt before its
bytes are stored in the lent store, so `recover(call)` delivers it again without
buying it twice; `reply.artifacts` carries its address, never the payload.
`info(name)` lists it with image output.

`quote(req, remaining)` reserves twice what OpenAI's cost calculator says the
image makes at its quality and size (`max` and 2880x2880 where `auto`), plus the
prompt's bytes as text tokens. For reference inputs, it uses the same calculator
at each reference's dimensions and max quality as a finite estimate. OpenAI
publishes no input-token estimator for these image families; this estimate is
not a spending limit. The host settles measured usage even when it exceeds the
quote, and later calls see that full debit. `reply.cost` is what the answer's
`usage` says it used at OpenAI's published rates: $5 per million text input
tokens, $8 per million image input tokens and $30 per million output tokens. A
ChatGPT grant cannot use the Image API and is refused.

## Hosted web tools

`responses()` offers OpenAI's native `web_search` tool by default, alongside
function and image tools. Set `web: false` to disable it. The provider executes
search actions; supported reasoning models can also open pages (`open_page`) and
find text within them (`find_in_page`). There is no separate generic fetch tool
in this integration. These actions do not run as local function calls.

Final response URL citations are preserved as clickable Markdown source links.
During streaming, source links become available when the final response arrives.
Provider/model support and account permissions still apply; an unsupported-tool
error is reported rather than silently retrying without web access. This was
validated with mocked responses, not a paid live request.

See the
[OpenAI web search guide](https://developers.openai.com/api/docs/guides/tools-web-search)
for provider behavior and supported models.

## Cached-prefix expiry

Each reply's mark records when its cached prefix expires as
`openai.cache_expires_at`: the response's own `cache_expires_at` (ISO instant or
Unix seconds) where it sends one, else the request's start plus a retention
(`responses({ retention })`, or a provider row's `cache_retention`), else
unknown. See [cached-prefix expiry](../model/README.md#cached-prefix-expiry) for
the reader. A session keeps sending the instructions its newest ask cached until
then, so a prompt that changed meanwhile does not change the prefix.

OpenAI's
[prompt caching documentation](https://developers.openai.com/api/docs/guides/prompt-caching)
keeps a prefix 5–10 minutes for earlier models and at least 30 minutes for
GPT-5.6 and later. The `openai` provider (`./provider`) marks replies from
OpenAI's own API, on a key or through the AI Gateway, with the shortest of
these, 300 seconds. Nothing documents a lifetime for the Codex backend or
another endpoint (`base`), so there the expiry stays unknown.
