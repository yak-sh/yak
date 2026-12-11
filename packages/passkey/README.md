# @yaks/passkey

Passkeys (WebAuthn) for a relying party: the options a browser makes or uses one
with, the checks on what it answers, the forms that run each ceremony in a page,
and the `passkey` word a person's passkeys are kept in.

Passkeys are made with `attestation: 'none'`, so the server reads no
authenticator certificate and decodes no CBOR: the browser hands over the new
key as SPKI, and Web Crypto verifies each signature (ES256, Ed25519, RS256).

## Exports

- `@yaks/passkey`: the options as JSON, `creation(rp, user, challenge, held)`
  and `request(rp, challenge)`; the passkey to keep from a browser's answer to
  `creation`, `enrolled(said, rp, challenge)`; the signature counter to keep
  from its answer to `request`, `asserted(said, kept, rp, challenge)`; and
  `challenge()`, `handle(said)`, `encode` and `decode` (base64url).
  `PasskeyError` is what both checks throw for an answer that proves nothing.
- `@yaks/passkey/browser`: `bind(root)` runs the ceremony of every form marked
  `data-passkey` and offers passkeys in the page's autofill; `reveal(root)`
  shows those forms where the browser can do passkeys; `make(url)` and
  `use(url, mediation)` are each ceremony on its own.
- `@yaks/passkey/vocab`: the word
  `passkey{person, credential, key, alg, signs, transports, agent, used}`, whose
  eid is derived from its credential id.
- `@yaks/passkey/testing`: `authenticator(origin, user, alg)`, an authenticator
  in software that answers both ceremonies as a browser would.

## A ceremony

Each ceremony is two posts. The first answers the options, and the server keeps
their challenge (yaks.app seals it in a short-lived cookie); the second hands
back the browser's answer, checked against that challenge.

```ts
import { asserted, creation, enrolled, request } from '@yaks/passkey'
import { authenticator } from '@yaks/passkey/testing'
import { assertEquals } from '@std/assert'

let rp = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }
let device = await authenticator(rp.origin, 'person-1')

let made = await device.create(
  creation(rp, { id: 'person-1', name: 'ada@example.com' }, 'c1'),
)
let kept = await enrolled(made, rp, 'c1')

let used = await device.get(request(rp, 'c2'))
assertEquals(await asserted(used, kept, rp, 'c2'), 0)
```

## In a page

```html
<input name="address" autocomplete="username webauthn">
<form data-passkey="sign-in" data-passkey-options="/login/passkey/options"
  action="/login/passkey" method="post" hidden>
  <button>Sign in with a passkey</button>
  <p data-passkey-said></p>
</form>
```

`bind(document)` shows the form, offers the browser's passkeys in the field's
autofill, and submits the form with the chosen one's answer in its `passkey`
field. A form marked `data-passkey="add"` makes a passkey instead, and posts it
to its action with `fetch`, following the page that answers.
