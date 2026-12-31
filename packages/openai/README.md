# @yaks/openai

`@yaks/openai` implements the
[model interface](../model/README.md#model-interface) over OpenAI's streaming
Responses API using `fetch`, with API-key or Codex sign-in authentication. It
also serves OpenAI's image and batch APIs. It opens no database and keeps no
conversation: an application calls it directly, or uses
[@yaks/session](../session/README.md#sessions-and-transcripts) to keep requests,
replies, usage and response ids in a graph.

```sh
deno add jsr:@yaks/openai
```

## Terms

A
[model, a model request (`Request`), a reply and its
items](../model/README.md#model-interface), a
[provider](../model/README.md#providers-and-models-in-a-graph), an
[anchor](../model/README.md#anchors-and-provider-components), a
[media receipt](../model/README.md#generated-media-recovery), a
[submission checkpoint](../model/README.md#submission-checkpoints) and a
[cached prefix](../model/README.md#cached-prefix-expiry) are defined by
@yaks/model. This package adds:

- A **credential** is `{ token, base, account? }`: a bearer and the endpoint it
  opens.
- The **public API** is the endpoint an API key reaches (`OPENAI`).
- The **Codex backend** is the endpoint a ChatGPT OAuth bearer reaches
  (`CODEX`), under the account in that bearer.
- The **transport** is what `transport()` returns: the Responses API over HTTP,
  without the model interface.
- A **frame** is one server-sent event of a response.

## A complete example

`responses()` returns a model. Every example here lends a scripted `fetch`, so
it runs without a network or a key.

```ts
import { responses } from '@yaks/openai'
import { equal } from '@yaks/testing'

let posts: Record<string, unknown>[] = []
let model = responses({
  credential: () => ({
    token: 'sk-example',
    base: 'https://api.openai.com/v1',
  }),
  store: true,
  web: false,
  fetch: async (_url, init) => {
    posts.push(JSON.parse(String(init?.body)))
    return new Response(
      'data: ' + JSON.stringify({
        type: 'response.completed',
        response: {
          id: 'resp_1',
          model: 'gpt-6-luna',
          status: 'completed',
          output: [{
            type: 'message',
            content: [{ type: 'output_text', text: 'Hello back' }],
          }],
          usage: { input_tokens: 12, output_tokens: 3, total_tokens: 15 },
        },
      }) + '\n\n',
    )
  },
})

let reply = await model({
  model: 'gpt-6-luna',
  items: [{ kind: 'user', text: 'hi' }],
  tools: [],
})
equal(reply.items, [{ kind: 'assistant', text: 'Hello back' }])
equal(reply.usage?.input_tokens, 12)
equal(posts[0].stream, true)

// The reply's mark is what a caller stores; the anchor read from it continues
// the stored response.
let mark = model.mark!(reply)
equal(mark.openai.response_id, 'resp_1')
await model({
  model: 'gpt-6-luna',
  items: [{ kind: 'user', text: 'and again' }],
  tools: [],
  anchor: model.anchor!(mark),
})
equal(posts[1].previous_response_id, 'resp_1')
```

An application owns credential storage and refresh. `fromEnv` reads
`OPENAI_API_KEY` through an environment function the application supplies, for
the public API. `fromChatGPT` takes an OAuth bearer, derives its account and
opens the Codex backend. Pass `refresh` to `responses()` to replace a rejected
bearer once.

```ts
import { CODEX, fromChatGPT, fromEnv, OPENAI } from '@yaks/openai'
import { equal } from '@yaks/testing'

equal(fromEnv(() => 'sk-example'), { token: 'sk-example', base: OPENAI })
equal(fromEnv(() => undefined), undefined)

let claims = { 'https://api.openai.com/auth': { chatgpt_account_id: 'a1' } }
let bearer = 'header.' + btoa(JSON.stringify(claims)) + '.signature'
equal(fromChatGPT(bearer), { token: bearer, account: 'a1', base: CODEX })
```

## Requests and replies

Every request streams and is read to the end; the reply holds completed items.
`request.onText` receives text deltas while the request runs. Reasoning and
other provider-specific items are read through [the transport](#the-transport).

`store` defaults to `false`. `model.mark(reply)` returns
`openai{response_id, cache_expires_at}` for the caller to keep; it writes no
graph. With `store: true`, `model.anchor(components)` returns the response id,
so a caller sends only what followed it. Without it, `anchor` returns nothing
and the caller replays the conversation. The Codex backend takes `store: false`
only. A request whose anchor the API no longer holds (past its retention, or
deleted) fails with a `ModelError` coded `UNANCHORED` (@yaks/model), and the
caller sends the whole conversation again.

`body()` builds the Responses request, `input()` converts items into Responses
input, and `items()` converts output back.

### Cache prefixes

A request with `cachePrefix` sends its instructions as the conversation's first
items, the shared part ending at a breakpoint. On GPT-6 models the tools only
some requests have are declared after it, in an `additional_tools` item. An
anchored request sends neither again, since the conversation OpenAI holds has
them. It declares only the tools its anchor's request lacked (`Request.held`),
so loading a tool mid-conversation keeps the cached prefix.

Don't send such a request in background mode (`background`): OpenAI then
declares the `additional_tools` ahead of the breakpoint, and the cached prefix
is not read after the tools change.

```ts
import { body } from '@yaks/openai'
import { equal } from '@yaks/testing'

let tool = (name: string) => ({ name, description: name, parameters: {} })
let sent = body({
  model: 'gpt-6-luna',
  instructions: 'Shared rules. This conversation.',
  cachePrefix: {
    length: 'Shared rules.'.length,
    key: 'app',
    retention: 1800,
    tools: ['search'],
  },
  items: [{ kind: 'user', text: 'hi' }],
  tools: [tool('search'), tool('deploy')],
})
equal(sent.instructions, undefined)
equal(sent.prompt_cache_key, 'app')
equal((sent.tools as { name: string }[]).map((t) => t.name), ['search'])
```

### Errors

A transport failure reaches the model's caller as a `ModelError` (@yaks/model).
It keeps the provider's message, `retry` for a failure that may pass, and
`response{body, headers}`: the redacted body and the limit headers, never the
request's. A provider `invalid_request_error` stays a `ResponseError`, so a
caller can inspect the invalid history. Other exceptions, an application
callback's among them, pass through unchanged.

## Submission checkpoints and recovery

The model awaits `request.onSubmit` immediately before the paid POST, and calls
`request.onAck` with `openai{response_id}` at the first provider
acknowledgement. Supplying `onSubmit` prevents automatic paid retries, including
a refresh after a 401. If the endpoint rejects the effort setting with HTTP 400,
the model sends the request once more without it, under the same checkpoint.

`receipts` saves private media receipts before image conversion or reply
delivery, text responses included. A partial image event is kept with
`complete: false` and cannot be recovered as a finished reply. `onReceipt` runs
after each receipt is saved, `onMedia` only for a complete one. Keep both
callbacks and the storage private, since receipts contain image payloads.

`model.recover(call)` delivers a complete receipt without another paid POST. A
missing receipt stays missing: recovery asks the provider for no replacement.

```ts
import { equal } from '@yaks/testing'
import type { MediaReceipt } from '@yaks/model'
import { responses } from '@yaks/openai'

let receipt: MediaReceipt | undefined
let posts = 0
let model = responses({
  credential: () => ({ token: 'example', base: 'https://api.openai.com/v1' }),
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

## The transport

`responses()` is the transport plus the model interface. A caller that needs
encrypted reasoning, rate limits, unknown provider events or the details of a
partial failure uses the transport directly. `run()` reads one response to the
end, and `reach()` probes `/models` with a five-second timeout: any HTTP answer
proves connectivity, not authorization.

```ts
import { OPENAI, transport } from '@yaks/openai'
import { equal } from '@yaks/testing'

let frames = [
  { type: 'response.output_text.delta', delta: 'Hi' },
  {
    type: 'response.output_item.done',
    item: { type: 'message', content: [{ type: 'output_text', text: 'Hi' }] },
  },
  {
    type: 'response.completed',
    response: {
      id: 'resp_1',
      model: 'gpt-6-luna',
      status: 'completed',
    },
  },
]
let client = transport({
  credentials: { get: () => ({ token: 'sk-example', base: OPENAI }) },
  redact: true,
  fetch: async () =>
    new Response(
      frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join(''),
    ),
})

let seen: string[] = []
let result = await client.run({ model: 'gpt-6-luna', input: [] }, {
  event: (frame) => {
    seen.push(frame.type)
  },
})
equal(seen, [
  'response.output_text.delta',
  'response.output_item.done',
  'response.completed',
])
equal([result.model, result.items.length], ['gpt-6-luna', 1])
```

- **Stall watchdog.** It covers connection, first frame, the gaps between frames
  and an HTTP error body. `stallMs` defaults to 300 seconds (@yaks/model/stall
  `STALL_TIMEOUT`); `0` disables it. A caller's abort stays an abort, not a
  stall.
- **Retries.** Two by default (`retries`) for credential loading and transient
  failures: a connection that failed or was cut, a stalled stream, a stream that
  ends without completing or in `response.failed` or `error`, a 5xx or 429, and
  a provider code saying it is out of capacity. A stream that fails with only
  "Request blocked." is one of these, under the code `request_blocked`.
  Authentication and validation refusals, and codes saying the request cannot
  succeed, fail at once. `Retry-After` or a rate limit's "try again in" extends
  the backoff, up to 60 seconds. `patienceMs` keeps retrying past the attempt
  limit, and `pause` and `clock` (an @yaks/fp `Clock`) supply the waiting and
  the time. `observe` hears of each failed attempt
  ([@yaks/outside](../outside/README.md)).
- **Replay.** `run(request, { noRetry: true })` prevents it, and `noRetry` as a
  function decides after a failure. `submit` is the transport's submission
  checkpoint: it receives the wire request, and its presence forbids replay. The
  `event` hook is awaited before the next frame, and its failure ends the run.
- **Redaction.** With `redact: true`, credential token and account values are
  scrubbed from frames and error text. It is not a filter for personal data.
- **Shape.** `shape` replaces the default request shaping for a compatible
  provider. Without it, requests stream, default to `store: false` and ask for
  encrypted reasoning.

A failed run throws a `ResponseError` with a `kind`, and where the provider sent
them a `code`, an HTTP `status`, rate `limits`, the redacted `body` and the
partial `items`. `frames(stream)` is the event decoder alone, with no retries or
redaction.

## Usage

A completed response's usage is `reply.usage`, and
[@yaks/session](../session/README.md) keeps it on the request entry's `usage`
component. Cached tokens are part of input and reasoning tokens part of output:
add neither again. A count the provider didn't send is unknown, not zero.

## Native image generation

The `images` option adds OpenAI's `image_generation` tool beside the function
tools. It is offered on every request except one that withholds images
(`Request.withholds`), whatever the model or endpoint; the server decides
whether it supports the tool, and its error is not retried without it. Without
`images` the tool is not offered.

```ts
import { artifactStore } from '@yaks/blob/identify'
import { responses } from '@yaks/openai'
import { equal } from '@yaks/testing'

let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let kept = new Map<string, Uint8Array>()
let model = responses({
  credential: () => ({
    token: 'sk-example',
    base: 'https://api.openai.com/v1',
  }),
  images: {
    tool: { output_format: 'png', quality: 'auto' },
    store: artifactStore({
      has: (key) => kept.has(key),
      get: (key) => kept.get(key),
      put: (key, bytes) => {
        kept.set(key, bytes)
      },
    }),
  },
  fetch: async () =>
    new Response(
      'data: ' + JSON.stringify({
        type: 'response.completed',
        response: {
          id: 'resp_1',
          model: 'gpt-4.1',
          status: 'completed',
          output: [{
            type: 'image_generation_call',
            id: 'ig_1',
            status: 'completed',
            result: png,
          }],
        },
      }) + '\n\n',
    ),
})
let reply = await model({ model: 'gpt-4.1', items: [], tools: [] })
equal(reply.artifacts?.length, 1)
equal(kept.size, 1)
```

A completed image is decoded, checked against a 32 MiB limit (`maxBytes`) and
its PNG, JPEG or WebP signature, then stored before the reply is returned.
`reply.artifacts` holds addresses and metadata, never base64, and image payloads
are removed from the model's `event` callback. The transport's own frames still
carry them, so don't log them. The check validates the signature, not a full
decode. A storage error fails the response. See OpenAI's
[image generation guide](https://developers.openai.com/api/docs/guides/tools-image-generation)
for models, permissions and pricing.

## GPT Image models

The `openai` provider answers a GPT Image model's name (`gpt-image-2` and later,
such as `gpt-image-2.5-flare`) through the Image API instead of Responses:
`/images/generations`, or `/images/edits` where the request has `kind: 'image'`
items.

```ts
import { artifactStore } from '@yaks/blob/identify'
import { providers } from '@yaks/openai/provider'
import { equal } from '@yaks/testing'

let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
let asked = ''
let kept = new Map<string, Uint8Array>()
let { openai } = providers({
  env: (name) => name == 'OPENAI_API_KEY' ? 'sk-example' : undefined,
  key: async () => undefined,
  refresh: async () => undefined,
  store: artifactStore({
    has: (key) => kept.has(key),
    get: (key) => kept.get(key),
    put: (key, bytes) => {
      kept.set(key, bytes)
    },
  }),
  fetch: async (url) => {
    asked = String(url)
    return Response.json({
      data: [{ b64_json: png }],
      usage: {
        input_tokens_details: { text_tokens: 10 },
        output_tokens: 1000,
      },
    })
  },
})
let reply = await openai({
  model: 'gpt-image-2.5-flare',
  items: [{ kind: 'user', text: 'a red square' }],
  tools: [],
})
equal(asked, 'https://api.openai.com/v1/images/generations')
equal(reply.artifacts?.length, 1)
equal(reply.cost, 0.03005)
```

- **References** are PNG, JPEG or WebP, up to 16, at most 14 MiB each. Their
  labels precede the newest user text in the prompt. An invalid one fails before
  submission; none is dropped. Without image items the newest user text is the
  prompt.
- **Settings** in `Request.input` are `size`, `quality`, `background`,
  `output_format`, `output_compression`, `moderation` and `complexity`. Anything
  else is refused as `bad_request`. One image is made.
- **Retries.** A refusal that may pass (429, 5xx and capacity codes) is asked
  again twice, after one second and then four, or longer where `Retry-After`
  asks. A dropped connection is not, since its image may have been made, and
  supplying `onSubmit` prevents every retry.
- **Recovery.** The answer is saved as a media receipt before its bytes are
  stored, so `recover(call)` delivers it again without buying it twice.
- **Quote.** `quote(req, remaining)` reserves twice what OpenAI's cost
  calculator says the image makes at its quality and size (`max` and 2880x2880
  for `auto`), plus the prompt's bytes as text tokens and an estimate for each
  reference. It is not a spending limit: the host settles measured usage even
  above it.
- **Cost.** `reply.cost` is the answer's `usage` at the model's listed price,
  else $5 per million text input tokens, $8 per million image input tokens and
  $30 per million output tokens.

A ChatGPT bearer cannot use the Image API and is refused.

## Hosted web tools

`responses()` offers OpenAI's `web_search` tool unless `web: false`, or a
request sets `web: false`. `Request.sites` limits it to those domains. The
provider runs the search, and on models that support it opens pages
(`open_page`) and finds text in them (`find_in_page`); none of these is a local
function call. An endpoint that rejects the tool fails the request. See OpenAI's
[web search guide](https://developers.openai.com/api/docs/guides/tools-web-search).

A response's URL citations become Markdown links in the text, once the final
response arrives.

```ts
import { items } from '@yaks/openai'
import { equal } from '@yaks/testing'

equal(
  items([{
    type: 'message',
    content: [{
      type: 'output_text',
      text: 'It shipped.',
      annotations: [{
        type: 'url_citation',
        url: 'https://example.com/notes',
        title: 'Release notes',
      }],
    }],
  }]),
  [{
    kind: 'assistant',
    text: 'It shipped. [Release notes](<https://example.com/notes>)',
  }],
)
```

## Cached-prefix expiry

A reply's mark records when its cached prefix expires, as
`openai.cache_expires_at`: the response's own `cache_expires_at` where it sends
one, else the request's start plus a retention (a provider row's
`cache_retention`, else `responses({ retention })`), else unknown (`null`). See
[cached-prefix expiry](../model/README.md#cached-prefix-expiry) for the reader.

The `openai` provider on OpenAI's own API, with a key or through the AI Gateway,
takes the retention from the model's name (`retention: 'openai-default'`): 30
minutes for GPT-5.6 and later, 24 hours for GPT-4.1, GPT-5, GPT-5-Codex and the
GPT-5.1, 5.2, 5.4 and 5.5 models, else 1 hour. For the Codex backend and another
endpoint (`base`) it sets none, so a `codex` provider row's `cache_retention`
says it. The Codex backend finds a cached prefix by its `session_id` header: a
fork (`Request.forkedFrom`) sends the conversation it came from. A request with
a `cachePrefix` on GPT-5.6 and later records 30 minutes.

```ts
import { responses } from '@yaks/openai'
import { equal } from '@yaks/testing'

let model = responses({
  credential: () => ({
    token: 'sk-example',
    base: 'https://api.openai.com/v1',
  }),
  retention: 300,
})
let reply = { id: 'resp_1', model: 'gpt-6-luna', items: [] }
equal(model.mark!(reply, { requestedAt: 0 }), {
  openai: {
    response_id: 'resp_1',
    cache_expires_at: '1970-01-01T00:05:00.000Z',
  },
})
```

## The `openai` provider

`@yaks/openai/provider` is the plugin a config names
([`ProviderFacet`](../model/README.md#model-interface)). It serves `openai`,
signed in with its `key` option, the `OPENAI_API_KEY` the host keeps (its
`secret`, else its `env`) or the person's ChatGPT sign-in, and, where the host
lends account files, `codex`: the Codex backend, signed in with the Codex
account each request names and nothing else. On the public API or through the AI
Gateway it stores responses and anchors each request on the reply before it;
elsewhere it replays.

| option               | what it does                                                                     |
| -------------------- | -------------------------------------------------------------------------------- |
| `images`             | image settings, or `false` for none (also `HARNESS_IMAGES=0`)                    |
| `web`                | `false` offers no web search (also `HARNESS_WEB=0`)                              |
| `store`              | `false` stores no responses                                                      |
| `background`         | lets an acknowledged response be read after a disconnect                         |
| `socket`             | names that reuse a Worker WebSocket for saved continuations                      |
| `base`, `headers`    | another OpenAI-compatible endpoint, and headers for every request                |
| `gateway`            | a Cloudflare AI Gateway: `account`, `id`, and the `token` of one holding the key |
| `key`, `textKey`     | the API key, and a separate one for conversational models                        |
| `credentialFallback` | `false` uses configured keys only                                                |
| `aliases`            | the names [the native door](#native-door) answers                                |

`hosts(options)` says where those models call, so a host sends a credential it
lends them nowhere else.

```ts
import { hosts } from '@yaks/openai/provider'
import { equal } from '@yaks/testing'

equal(hosts(), ['api.openai.com'])
equal(hosts({ gateway: { account: 'a', id: 'g' } }), [
  'gateway.ai.cloudflare.com',
])
```

### Native door

`native(lent, options, spending)` is the provider's own door
([`Native`](../model/README.md#model-interface)), for a host that passes a
caller's chat input on. It answers only the names `aliases` maps to OpenAI
models, one Chat Completions call each. It takes the dialect OpenAI-compatible
servers share (`prompt`, `max_tokens`, flat tools, a bare JSON schema), drops
sampling and template settings, and asks for no reasoning unless asked. The
answer is OpenAI's completion with the text as `response` and its calls flat
beside it. Each call is held to the model's list price and published window
before it is made and settled at its usage; nothing OpenAI refused is paid for.
A refusal that may pass (429, 5xx, capacity codes and an unsupported country) is
asked again twice, after one second and then four, or longer where OpenAI asks
for up to ten seconds. A dropped connection is not, since it may have been
answered.

```ts
import { native } from '@yaks/openai/provider'
import type { Lent, Spending } from '@yaks/model'
import { equal } from '@yaks/testing'

let lent = {
  env: () => undefined,
  fetch: async (url: string | URL | Request) =>
    String(url).endsWith('.md')
      ? new Response('1,050,000 context window')
      : Response.json({
        choices: [{ message: { content: 'Hi.' } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
      }),
} as unknown as Lent
let settled: number[] = []
let spending: Spending = {
  hold: async (quote) => ({
    value: quote(1)!,
    settle: async (dollars) => settled.push(dollars),
  }),
}
let door = native(
  lent,
  { key: 'sk-example', aliases: { quick: 'gpt-6-luna' } },
  spending,
)

equal([door.serves!('quick'), door.serves!('other')], [true, false])
let answer = await door.run('quick', { prompt: 'hi', max_tokens: 10 })
equal((answer as { response: string }).response, 'Hi.')
// Past 272,000 input tokens, the whole request is billed at the long rate.
equal(settled, [0.25])
```

## Chat Completions servers

`completions({ url, name })` (`@yaks/openai/completions`) puts one Chat
Completions request to an OpenAI-compatible server that asks no key (Ollama,
llama.cpp, vLLM) and answers with the server's own JSON. A bare
`response_format.json_schema` is sent named, as that API takes it.

```ts
import { completions } from '@yaks/openai/completions'
import { equal } from '@yaks/testing'

let ask = completions(
  { url: 'http://127.0.0.1:11434/v1', name: 'gemma3:4b' },
  () => Promise.resolve(Response.json({ choices: [] })),
)
equal(await ask({ messages: [] }), { choices: [] })
```

## Model listing

`listing(credential, fetch?, refresh?, headers?, options?)` reads the
credential's `/models` catalog, and `model.list()` is the same for a model's
credential. Transient HTTP failures (408, 409, 429, 5xx and capacity codes) and
dropped connections retry twice by default (`retries`, `pause`), waiting from
one second up to a minute, or longer where `Retry-After` asks. Exhausted retries
are a retryable `ModelError`; authentication, validation and spent quota fail at
once. A Codex `refresh` runs once on a 401. Error messages never repeat the
provider's body.

```ts
import { listing, OPENAI } from '@yaks/openai'
import { equal } from '@yaks/testing'

let catalog = await listing(
  { token: 'sk-example', base: OPENAI },
  async () => Response.json({ data: [{ id: 'gpt-6-luna' }] }),
)
equal(catalog, [{ name: 'gpt-6-luna' }])
```

## Batches

`@yaks/openai/batches` is [`@yaks/model/batch`](../model/README.md#exports)'s
`Batches` over OpenAI's Batch API: the requests are uploaded as one JSON-lines
file of Responses requests and run at half the price within a day, and `results`
reads the output and error files back as answers. Requests naming the same
`cache` are sent with it as `prompt_cache_key`, so the prefix they share is read
from OpenAI's cache. `lineOf` and `answerOf` convert one request and one line.

```ts
import { batches } from '@yaks/openai/batches'
import { equal } from '@yaks/testing'

let line = {
  custom_id: 'one',
  response: {
    status_code: 200,
    body: {
      output: [{
        type: 'message',
        content: [{ type: 'output_text', text: 'Hello' }],
      }],
    },
  },
}
let api = batches({
  key: () => 'sk-example',
  fetch: async (url) => {
    let path = new URL(String(url)).pathname
    return path == '/v1/files'
      ? Response.json({ id: 'file-1' })
      : path == '/v1/batches'
      ? Response.json({ id: 'batch-1' })
      : path == '/v1/batches/batch-1'
      ? Response.json({ status: 'completed', output_file_id: 'file-2' })
      : new Response(JSON.stringify(line))
  },
})

let id = await api.submit([
  { id: 'one', model: 'gpt-6-luna', system: 'Be brief.', text: 'hi', max: 20 },
])
equal(await api.ended(id), true)
equal((await api.results(id)).map((a) => [a.id, 'text' in a && a.text]), [[
  'one',
  'Hello',
]])
```

## Organization spend and project keys

`@yaks/openai/organization` reads what an OpenAI organization spent, with an
admin key. `orgRead(admin, path, query)` reads one page of its costs, usage,
projects or keys. `orgSpend(read, from, until)` pages and sums through any
reader into totals by day, model, project and key; a key's cost is an estimate,
its project's line items shared by request count. `spendLines` prints it.

```ts
import { orgSpend, type Read, spendLines } from '@yaks/openai/organization'
import { equal } from '@yaks/testing'

let start_time = Date.parse('2026-12-01T00:00:00Z') / 1000
let bucket = (result: object) => [{ start_time, results: [result] }]
// With a key: (path, query) => orgRead(admin, path, query)
let read: Read = async (path) => ({
  data: path == 'costs'
    ? bucket({
      project_id: 'proj_a',
      line_item: 'gpt-6-luna, input',
      amount: { value: 2 },
    })
    : path == 'usage/completions'
    ? bucket({
      project_id: 'proj_a',
      api_key_id: 'key_1',
      model: 'gpt-6-luna',
      num_model_requests: 4,
    })
    : path == 'projects'
    ? [{ id: 'proj_a', name: 'App' }]
    : path == 'projects/proj_a/api_keys'
    ? [{ id: 'key_1', name: 'server' }]
    : [],
})

let spend = await orgSpend(read, '2026-12-01', '2026-12-01')
equal(spend.dollars, 2)
equal(spend.keys.map((k) => [k.name, k.dollars]), [['server', 2]])
equal(
  spendLines(spend).split('\n')[0],
  '$2.00 from 2026-12-01 through 2026-12-01',
)
```

`@yaks/openai/project-keys` issues a project's own API key through a new service
account. OpenAI returns the key only when it is created.

```ts
import { projectKey } from '@yaks/openai/project-keys'
import { equal } from '@yaks/testing'

let key = await projectKey(
  'sk-admin-example',
  'proj_a',
  'server',
  async () => Response.json({ api_key: { value: 'sk-svcacct-example' } }),
)
equal(key, 'sk-svcacct-example')
```

## Exports

| entry point                 | what it exports                                                                                                                                                                                                                               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/openai`              | `responses`, `transport`, `frames`, `listing`, `body`, `input`, `items`, `fromEnv`, `fromChatGPT`, `OPENAI`, `CODEX`, `ResponseError`, `CREDENTIAL_FAULT`, `openaiDoc`, `OPENAI_COMP`, `generatedBytes`, `generatedMedia`, `mediaRoom`, types |
| `@yaks/openai/provider`     | `providers`, `native`, `subscription`, `signedIn`, `hosts`, `modelOptions`, `configuredImages`                                                                                                                                                |
| `@yaks/openai/vocab`        | `openaiDoc` (the `openai{response_id, cache_expires_at}` component), `responseAnchor`, `docs`, `description`                                                                                                                                  |
| `@yaks/openai/batches`      | `batches`, `lineOf`, `answerOf`                                                                                                                                                                                                               |
| `@yaks/openai/organization` | `orgRead`, `orgSpend`, `spendLines`, `orgPath`, `itemModel`                                                                                                                                                                                   |
| `@yaks/openai/project-keys` | `projectKey`, `projectId`                                                                                                                                                                                                                     |

## Limits

- It stores no conversation and writes no graph. @yaks/session does.
- It stores no credentials. The application or its host keeps and refreshes
  them.
- It declares no observation vocabulary.
- A failed graph write after a stored image can leave a blob nothing refers to;
  nothing cleans it up.
- Image generation and web search are tested against scripted responses, not
  live requests.
