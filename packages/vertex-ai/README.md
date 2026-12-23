# @yaks/vertex-ai

Serves Gemini text and image models, Veo video models and Lyria music models
through Google Cloud Vertex AI. It streams text, supports tool calls through the
model interface, and writes images, videos and music to the host's artifact
store.

A **model** and a **provider** are [@yaks/model's](../model/README.md): this
package is the provider `vertex-ai`, over the Vertex AI global endpoint. Its
**key** is a Google Cloud service account's JSON key.

| Export                     | What it offers                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `@yaks/vertex-ai`          | `vertex`, `catalogue`, `PROVIDER`, `NANO_BANANA`, `NANO_BANANA_PIXELS`, `VERTEX_HOST` |
| `@yaks/vertex-ai/provider` | the plugin facet: `providers`, `native`, `hosts`, `available`                         |
| `@yaks/vertex-ai/auth`     | `authorizing`, `TOKEN_HOST`                                                           |

## Asking a model

`vertex({ fetch, key, store, receipts?, now?, poll? })` is a model. `key()` is
read on each request, so a key rotated in the vault is picked up.

```ts
import { toBase64 } from '@yaks/fp'
import { equal } from '@yaks/testing'
import { vertex } from '@yaks/vertex-ai'
import { authorizing } from '@yaks/vertex-ai/auth'

// A throwaway service account key, shaped as Google Cloud hands one out.
let pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 1024,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)
let pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
let key = JSON.stringify({
  type: 'service_account',
  project_id: 'demo',
  client_email: 'demo@example.invalid',
  private_key_id: 'demo',
  private_key: `-----BEGIN PRIVATE KEY-----\n${
    toBase64(new Uint8Array(pkcs8))
  }\n-----END PRIVATE KEY-----\n`,
})
let token = Response.json({ access_token: 'token', expires_in: 3600 })

// Google at its HTTP boundary: a token, then a streamed answer.
let fetch: typeof globalThis.fetch = (url) =>
  Promise.resolve(
    String(url).includes('oauth2') ? token.clone() : new Response(
      'data: ' + JSON.stringify({
        candidates: [{
          content: { parts: [{ text: 'A blue cup.' }] },
          finishReason: 'STOP',
        }],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4 },
      }) + '\n\n',
    ),
  )

// The key is exchanged for a short-lived token and the project it names.
equal((await authorizing(fetch, () => key, Date.now)()).project, 'demo')

let model = vertex({
  fetch,
  key: () => key,
  store: () => Promise.reject(new Error('no media in this example')),
})
equal((await model.info?.('gemini-3.5-flash-lite'))?.grade, 'small')
let reply = await model({
  model: 'gemini-3.5-flash-lite',
  items: [{ kind: 'user', text: 'What is on the table?' }],
  tools: [],
})
equal(reply.items, [{ kind: 'assistant', text: 'A blue cup.' }])
```

## Text models

`yak model list --provider vertex-ai` lists the catalogue, each text model with
its grade: `gemini-4-carbon` (frontier, deep reasoning), `gemini-4-neon`
(strong, code and agents), `gemini-4-hydrogen` and `gemini-3.8-flash` (mid), and
`gemini-3.5-flash-lite` (small).

## Images, videos and music

`gemini-nano-banana-3` makes PNG and JPEG images. A request can include
reference images, and its `input` accepts `size`, `quality`, `background` and
`output_format`. A `size` in pixels, `1616x2048`, is at most about 4.2
megapixels in all, 2048x2048 (`NANO_BANANA_PIXELS`).

`veo-3.1-generate-001`, `veo-3.1-fast-generate-001` and the preview
`veo-3.1-lite-generate-001` make MP4 videos. A request's words since the last
reply are the prompt, and one PNG or JPEG among them is the first frame. Its
`input` accepts `duration` (4, 6 or 8 seconds), `resolution`, `audio` and
`aspect_ratio`. The provider starts a long-running prediction and asks after it
every 10 seconds (`poll`, in milliseconds) until the video is ready, for up to
10 minutes. Veo bills each second at a rate set by the resolution and the sound,
so the request's **quote**, what it may cost at most, is its cost.

`lyria-3-pro-preview` makes a full song as MP3 and `lyria-3-clip-preview` a
30-second one, from the same words and any PNG or JPEG images among them. The
reply's text is what Lyria wrote beside the music, its lyrics or a description.
Lyria bills each song, so its quote is its cost too.

A host that keeps private media **receipts**, the provider's saved results, can
`recover(call)` an image, a video or a song without purchasing it again.

```ts
import { toBase64 } from '@yaks/fp'
import type { MediaReceipt } from '@yaks/model'
import { equal } from '@yaks/testing'
import { NANO_BANANA, vertex } from '@yaks/vertex-ai'

// A throwaway service account key, shaped as Google Cloud hands one out.
let pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 1024,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)
let pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
let key = JSON.stringify({
  type: 'service_account',
  project_id: 'demo',
  client_email: 'demo@example.invalid',
  private_key_id: 'demo',
  private_key: `-----BEGIN PRIVATE KEY-----\n${
    toBase64(new Uint8Array(pkcs8))
  }\n-----END PRIVATE KEY-----\n`,
})
let token = Response.json({ access_token: 'token', expires_in: 3600 })

let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9WQAAAAASUVORK5CYII='
let fetch: typeof globalThis.fetch = (url) =>
  Promise.resolve(
    String(url).includes('oauth2') ? token.clone() : Response.json({
      candidates: [{
        content: {
          parts: [{ inlineData: { data: png, mimeType: 'image/png' } }],
        },
        finishReason: 'STOP',
      }],
      usageMetadata: {
        promptTokenCount: 10,
        candidatesTokenCount: 1120,
        candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }],
      },
    }),
  )
let receipts = new Map<string, MediaReceipt>()
let model = vertex({
  fetch,
  key: () => key,
  store: (bytes, media_type) =>
    Promise.resolve({ address: 'a1', media_type, size: bytes.length }),
  receipts: {
    read: (call) => Promise.resolve(receipts.get(call)),
    save: (receipt) =>
      Promise.resolve(void receipts.set(receipt.call, receipt)),
  },
})
let ask = { items: [{ kind: 'user' as const, text: 'a blue cup' }], tools: [] }

let image = { ...ask, model: NANO_BANANA, call: 'cup' }
equal(model.quote?.(image, 0.0001), null) // more than what remains
let reply = await model(image)
equal(reply.artifacts?.length, 1)
equal(await model.recover?.('cup'), reply)

let video = {
  ...ask,
  model: 'veo-3.1-fast-generate-001',
  input: { duration: 4 },
}
equal(model.quote?.(video, 100)?.tokens, 0) // billed by the second
```

Usage is metered at Google Cloud's
[global Standard PayGo rates](https://cloud.google.com/model-garden/pricing),
and video at
[Veo's rates](https://cloud.google.com/vertex-ai/generative-ai/pricing#veo). A
host may reserve and settle the call against its own budget. Credits applied by
Google Cloud depend on the project's billing account.

## As a plugin

Add the package to a host's plugin list with a vault reference.

```json
{
  "use": "@yaks/vertex-ai",
  "with": {
    "key": { "secret": "GOOGLE_VERTEX_SERVICE_ACCOUNT" }
  }
}
```

Store a dedicated service account JSON key under that name. The service account
needs `aiplatform.endpoints.predict` in its billing-enabled project, with the
Vertex AI API enabled. Requests use the project in the key, and there is no
dependency on the interactive `gcloud` login.

`providers` is what a host calls to get the model, and `native` is its direct
door for the text models alone, each call held to a budget:

```ts
import type { Lent, Spending } from '@yaks/model'
import { equal } from '@yaks/testing'
import { available, hosts, native, providers } from '@yaks/vertex-ai/provider'

let lent = {} as Lent // nothing is called until a model is asked
let spending = {} as Spending
equal(available({}), false)
equal(hosts(), ['oauth2.googleapis.com', 'aiplatform.googleapis.com'])
equal(Object.keys(providers(lent, {})), ['vertex-ai'])
let door = native(lent, {}, spending)
equal(door.serves?.('gemini-3.5-flash-lite'), true)
equal(door.serves?.('gemini-nano-banana-3'), false)
```
