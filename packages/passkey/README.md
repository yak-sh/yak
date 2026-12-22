# @yaks/passkey

Passkeys (WebAuthn): the options a browser makes or uses one with, the checks on
its answers with Web Crypto, the forms that run each ceremony in the browser,
and the `passkey` component a graph keeps them in.

## Terms

- A **passkey** is a key pair an authenticator holds for one person on one site.
  The server keeps the public key and the credential id (`Passkey`).
- An **authenticator** is the device or software that makes passkeys and signs
  with them.
- The **relying party** is the site asking for passkeys (`Relying`):
  `{ id, name, origin }`, where `id` is its domain.
- A **challenge** is random bytes the server makes for one ceremony.
- A **ceremony** is one exchange that either makes a passkey or signs in with
  one. It is two posts: the first answers the options, and the server keeps
  their challenge; the second hands back the browser's answer, which is checked
  against that challenge.

## Making a passkey and signing in

`creation` and `request` give the options of the two ceremonies, and `enrolled`
and `asserted` check the answers. `@yaks/passkey/testing` is an authenticator in
software, so both ceremonies run without a browser.

```ts
import {
  asserted,
  challenge,
  creation,
  enrolled,
  handle,
  PasskeyError,
  request,
} from '@yaks/passkey'
import { authenticator } from '@yaks/passkey/testing'
import { equal, ok } from '@yaks/testing'

let rp = { id: 'yaks.app', name: 'yaks.app', origin: 'https://yaks.app' }
let device = await authenticator(rp.origin, 'person-1')

let first = challenge()
let made = await device.create(
  creation(rp, { id: 'person-1', name: 'ada@example.com' }, first),
)
let kept = await enrolled(made, rp, first)

let second = challenge()
let used = await device.get(request(rp, second))
equal(handle(used), 'person-1') // whose passkey the browser says it used
equal(await asserted(used, kept, rp, second), 0) // the new signature counter

// an answer to another challenge proves nothing
let refused = await asserted(used, kept, rp, challenge()).catch((e) => e)
ok(refused instanceof PasskeyError)
```

`encode` and `decode` are the base64url the options and answers carry:

```ts
import { decode, encode } from '@yaks/passkey'
import { equal } from '@yaks/testing'

equal(encode(new Uint8Array([251, 255])), '-_8')
equal(decode('-_8'), new Uint8Array([251, 255]))
```

A passkey is made with `attestation: 'none'`, so the server reads no
authenticator certificate and decodes no CBOR: the browser hands over the new
key as SPKI, and Web Crypto verifies each signature (ES256, Ed25519, RS256).

## The `passkey` component

`@yaks/passkey/vocab` declares
`passkey{person, credential, key, alg, signs, transports, agent, used}`. Its eid
is derived from the credential id, so the row a sign-in needs is found from the
browser's answer. Deleting the `person` deletes their passkeys.

```ts
import { passkeyDoc } from '@yaks/passkey/vocab'
import { loadVocab } from '@yaks/vocab'
import { graph, mint } from '@yaks/graph'
import { eidOf } from '@yaks/graph/identity'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let vocab = loadVocab([passkeyDoc])
let g = graph({ vocab, storage: ram(vocab) })
let eid = eidOf(passkeyDoc, 'passkey')('cred-1')
let ada = mint()
await g.apply([{
  entity: { eid },
  passkey: { person: ada, credential: 'cred-1', key: 'spki', alg: -7 },
}])
let [row] = await g.read('.passkey.credential="cred-1"')
equal(row.entity.eid, eid)
```

## In a page

A form marked `data-passkey` runs a ceremony, so a page needs no script of its
own beyond the call that binds its forms:

```html
<input name="address" autocomplete="username webauthn">
<form data-passkey="sign-in" data-passkey-options="/login/passkey/options"
  action="/login/passkey" method="post" hidden>
  <button>Sign in with a passkey</button>
  <p data-passkey-said></p>
</form>
```

It is not run here, since it needs a browser:

```ts ignore
import { bind, reveal } from '@yaks/passkey/browser'

reveal(document) // shows the forms where the browser can do passkeys
bind(document)
```

`bind` offers the browser's passkeys in the field's autofill and submits the
form with the chosen one's answer in its `passkey` field. A form marked
`data-passkey="add"` makes a passkey instead, and posts it to its action with
`fetch`, following the page that answers. `make(url)` and `use(url, mediation)`
run each ceremony on its own.

## Exports

| export                  | what it holds                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------- |
| `@yaks/passkey`         | `creation`, `request`, `enrolled`, `asserted`, `challenge`, `handle`, `encode`, `decode`, `PasskeyError` |
| `@yaks/passkey/browser` | `bind`, `reveal`, `make`, `use`                                                                          |
| `@yaks/passkey/vocab`   | `passkeyDoc`, `docs`                                                                                     |
| `@yaks/passkey/testing` | `authenticator(origin, user, alg)`, which answers both ceremonies as a browser would                     |

## Limits

The package keeps no challenge and no session, and answers no HTTP request: a
host keeps each challenge for its ceremony (in a short-lived sealed cookie, for
example), stores the passkey and signs the person in. It reads no attestation,
so it can't tell which kind of authenticator made a passkey.
