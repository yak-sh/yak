# @yaks/hook

An incoming webhook request, kept as it arrived: the payload, the route it came
in on, and whether it was signed. This package declares the `hook`
[component](../graph/README.md#data-model), turns a captured request into the
bundles that record it, and checks a request's signature under a scheme and
secret the receiver supplies. It exposes no HTTP endpoint and chooses no secret.
[@yaks/mail](../mail/README.md#pulling-from-an-edge) records the requests it
pulls from a mail edge this way.

The **receiver** is the application that was sent the request. A **scheme** says
how a sender signs: plain data, so a receiver can store it beside the secret it
goes with.

## Checking and recording a request

```ts
import { checked, hooked } from '@yaks/hook'
import { match } from '@yaks/testing'

// What GitHub sends: the body, signed with the secret the receiver shares.
let request = {
  id: 'r1',
  source: 'github',
  body: '{"action":"opened"}',
  headers: JSON.stringify({
    'x-hub-signature-256':
      'sha256=5607d3374e7be3c79bb6530a2776fcf125a622b670b1ae24188ff4910a0b9221',
  }),
}

let [bundle] = hooked(await checked(request, 'github', 'a shared secret'))
match(bundle, {
  doc: { title: 'github: opened' },
  hook: { source: 'github', event: 'opened', verified: true },
})
```

`checked(request, scheme, secret, now?)` returns the captured request with
`verified` set. `hooked(request, about?)` returns a bundle with the `hook`
component and a `doc` title, plus an `about` link when you pass the entity the
request is for. It is pure: apply what it returns with `trusted: true`, since
every `hook` property is server-owned.

```ts
import { mint } from '@yaks/graph'
import { event, hooked, hookEid } from '@yaks/hook'
import { equal, match } from '@yaks/testing'

let request = { id: 'r2', source: 'app', method: 'POST', path: '/hook/a' }
equal(event(request), 'POST /hook/a')

let order = mint()
let [bundle, about] = hooked(request, order)
equal(bundle.entity.eid, hookEid(request))
match(about, { edge: { from: hookEid(request), to: order }, about: {} })
```

`event(request)` names the event: the sender's `X-GitHub-Event` or `X-Event-Key`
header, else a JSON body's `event`, `type` or `action`, else the method and
path. `hookEid(request)` derives the entity id from `source` and the receiver's
request `id`, so recording one request twice writes one entity.

## Stored data

`hook{source, event, payload, method, path, headers, verified}`:

- `source` and `event`: the sender and its event name.
- `payload` and `headers`: the original body and headers as strings, not parsed
  objects. Both declare `store: "blob"`: load [@yaks/blob](../blob) to store
  their text by content hash, or leave it unloaded for ordinary text properties.
- `method` and `path`: the HTTP method and request path.
- `verified`: whether the receiver verified the sender's signature.

All of them are `stamped`: an ordinary write cannot set them. An unsigned
request can still be recorded with `verified: false`, and readers decide whether
to trust it. Recording a request does not authorize anything.

The root exports the vocabulary as `hookDoc`, and `@yaks/hook/vocab` exports
`docs` for plugin loaders.

```ts
import { docDoc } from '@yaks/doc'
import { hookDoc } from '@yaks/hook'
import { loadVocab } from '@yaks/vocab'
import { ok } from '@yaks/testing'

ok(loadVocab([docDoc, hookDoc]).comp('hook'))
```

## Schemes

- `'stripe'`: the `Stripe-Signature` header, `t=<unix>,v1=<hex>`, an HMAC-SHA256
  of `<t>.<raw body>`. Every `v1` is tried, so a secret being rolled still
  verifies.
- `'github'`: the `X-Hub-Signature-256` header, `sha256=<hex>` of the body.
- `{header, prefix?, encoding?, timestamp?}`: an HMAC-SHA256 of the body in the
  named header, in hex (the default) or base64, after an optional prefix. With
  `timestamp: {header, separator, version?}`, what is signed is the version, the
  time and the body, joined by the separator.
- `'telnyx'`: the `telnyx-signature-ed25519` header, a base64 Ed25519 signature
  of `<telnyx-timestamp>|<raw body>`.
- `'standard'`: [Standard Webhooks](https://www.standardwebhooks.com), as OpenAI
  signs: `webhook-signature` carries `v1,<base64>`, several space apart while a
  secret is rolled, each an HMAC-SHA256 of
  `<webhook-id>.<webhook-timestamp>.<raw body>` under the bytes of the secret's
  base64 after `whsec_`.
- `{signature, timestamp, join}`: the same for any sender signing with Ed25519:
  the signature header, the timestamp header, and what joins the timestamp to
  the body. The secret is the sender's public key, base64.
- `{header, token: true}`: no signature. The header must equal the secret.

A signed timestamp more than `SKEW` seconds (300) from now is refused, so a
captured request can't be replayed later.

## Why a check failed

`refusal(scheme, secret, body, headers, now?)` returns `''` when the request is
signed and otherwise the reason, such as `'no Stripe-Signature header'` or
`'the signature does not match'`. `headers` is anything with `get(name)`, such
as a fetch `Headers`.

`ours(reason)` says whether a reason can mean the receiver's own secret is
wrong, and so is worth reporting. Only `'the signature does not match'` can: a
sender holding the secret always sends a complete, fresh, well-formed signature.
Anything short of that is the caller's own bad input, which anyone can send.

```ts
import { ours, refusal } from '@yaks/hook'
import { equal } from '@yaks/testing'

let scheme = { header: 'x-token', token: true } as const
let none = await refusal(scheme, 'secret', '{}', new Headers())
equal([none, ours(none)], ['no x-token header', false])

let wrong = await refusal(
  scheme,
  'secret',
  '{}',
  new Headers({ 'x-token': 'other' }),
)
equal([wrong, ours(wrong)], ['the signature does not match', true])
```

The body must be the raw text that arrived: a signature covers bytes, and a
parsed and re-serialized body is not what the sender signed. Signatures and
tokens are compared through WebCrypto's `verify`, in constant time.
