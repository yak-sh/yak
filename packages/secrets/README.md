# @yaks/secrets

Secrets that flow through the graph and are kept somewhere else: a write's value
is sealed into a vault and the graph keeps a random handle in its place. The
graph, its journal, its sync and its backups never hold the value.

## Terms

A **secret** is an entity with `secret{name, value}`. Its eid is derived from
its name, so one name is one secret. A **vault** is where the values are kept,
apart from the graph.

A **handle** is what the graph keeps where the value was written: `yak_secret_`
and 256 random bits, minted when the secret is first written and kept for as
long as it lives. A new value goes behind the same handle. A handle says nothing
about the value and is safe to show anyone.

A **sentinel** is what code that calls out is given: `yak_sentinel_` and the
handle hashed under the vault's salt. It is the only string a swap on the way
out replaces with the value. The salt stays in the vault, so nobody reading the
graph can compute a sentinel from a handle.

[Entity, eid, bundle, batch, plugin and hook](../graph/README.md#data-model) are
[@yaks/graph](../graph)'s terms.

## Writing and reading a secret

`secrets(vault, write, vocab)` is the plugin. `write` is how it says, through
the graph, what happened to a seal: the graph's own `apply`, trusted.
`sealed(name, value)` is the bundle that writes a secret, and
`reveal(vault,
name)` reads the value back.

```ts
import { loadVocab } from '@yaks/vocab'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { provisionalDoc } from '@yaks/effects'
import {
  isHandle,
  ramVault,
  reveal,
  sealed,
  secrets,
  secretsDoc,
  unsealed,
} from '@yaks/secrets'
import { equal, ok } from '@yaks/testing'

let vocab = loadVocab([secretsDoc, provisionalDoc])
let vault = ramVault()
let write = (b: Bundle[]) => g.apply(b, { trusted: true })
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [secrets(vault, write, vocab)],
})

let [made] = await g.apply([sealed('MAIL_TOKEN', 'first')])
let held = (made.secret as { value: string }).value
ok(isHandle(held))
equal(await reveal(vault, 'MAIL_TOKEN'), 'first')

// Reads through the graph never show the handle.
let [row] = await g.read('.secret')
equal((row.secret as { value: string }).value, '[set]')

// A new value rotates behind the same handle.
await g.apply([sealed('MAIL_TOKEN', 'second')])
equal(await reveal(vault, 'MAIL_TOKEN'), 'second')
equal(vault.all()[0][1].handle, held)

// Removing the secret takes the value out of use.
await g.apply(unsealed('MAIL_TOKEN'))
equal(await reveal(vault, 'MAIL_TOKEN'), undefined)
```

## What the plugin does to a write

1. In `normalize`, the first phase, it takes each written value out of the batch
   and puts the handle there. It does the same inside a tool call's arguments,
   so a recorded call never holds the value.
2. The batch commits with the handle, marked
   [`provisional`](../effects/README.md) while the value is on its way.
3. After the commit it seals the value into the vault and removes the mark.
   `apply` waits for this, so the writer gets an answer once the value is
   sealed.

A vault error carrying `retryable: true` is tried up to five times. Any other,
or a fifth failure, leaves `failed{reason}` ([@yaks/kernel](../kernel)) on the
secret and is reported; write the value again. Compose those vocabularies to
record this. A refused batch seals nothing. Deleting a secret, or an entity that
takes it along, moves its value to the vault's trash after the commit.

Writing back a handle or `[set]` changes nothing, so a row read and written
again keeps its value. `carries(batch)` says whether a batch holds a value, for
a host that logs writes before applying them.

## Reading values

`reveal(vault, name, sources?)` is for trusted code, at the moment it uses the
value. A name the vault has nothing for comes from `sources.env` when the host
supplies one. `revealOf(graph, vault, eid)` reads the secret an entity carries,
`reveals(vault, names)` reads several with one outcome each, and `peek` reads a
vault that answers at once.

A written value can be a 1Password reference, `op://vault/item/field`
(`isOpRef`). The vault keeps it unresolved and `reveal` answers nothing for it,
so a reference is never sent as a credential.

```ts
import { isOpRef, peek, ramVault, reveals, secretEid } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let vault = ramVault()
vault.seal(secretEid('API'), { handle: 'yak_secret_a', value: 'key' })
vault.seal(secretEid('LATER'), {
  handle: 'yak_secret_b',
  op: 'op://Shared/Mail/credential',
})

equal(peek(vault, 'API'), 'key')
equal(peek(vault, 'LATER'), undefined)
equal(peek(vault, 'HOME', { env: () => '/root' }), '/root')
equal(isOpRef('op://Shared/Mail/credential'), true)
let many = await reveals(vault, ['API', 'MISSING'])
equal(many.get('API'), { status: 'fulfilled', value: 'key' })
equal(many.get('MISSING'), { status: 'fulfilled', value: undefined })
```

`@yaks/secrets/op` talks to the `op` command for a person's interactive use:
`opRead()` resolves a reference, and `opKeep()` writes a key to
`<vault>/<item>[/<field>]`, passing the value on stdin. Runtime readers never
start `op`.

```ts ignore
// Needs the `op` command and a signed-in 1Password account.
import { opKeep, opRead } from '@yaks/secrets/op'

await opKeep()('Shared/Mail', 'key')
await opRead()('op://Shared/Mail/credential', AbortSignal.timeout(10_000))
```

## Sentinels and the swap

Code that runs untrusted requests gets `sentinelOf(vault, name)` in place of the
value. `sentinels(text)` finds the sentinels a request carries, and `swap` (or
`swapBytes`, for a body) puts the values in as the request leaves.

```ts
import { ramVault, secretEid, sentinelOf, sentinels, swap } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let vault = ramVault()
vault.seal(secretEid('API'), { handle: 'yak_secret_a', value: 'key' })

let stand = (await sentinelOf(vault, 'API'))!
let header = `Bearer ${stand}`
equal(sentinels(header), [stand])
equal(swap(header, new Map([[stand, 'key']])), 'Bearer key')
```

## Vaults

A `Vault` is the interface a host implements: `salt`, `resalt`, `read`, `seal`,
`drop`, `lock`, `all`, the trash methods, and optionally `readMany` and
`sealMany`. Every method may answer at once or with a promise. `ramVault()`
keeps values in memory, for a test or a graph that lasts as long as its process.
A vault that stores somewhere lives with that storage: private files on yak.sh
in [@yaks/cli](../cli), a D1 database in [@yaks/d1](../d1).

A rotated or removed value goes to the vault's trash. `trash()` lists it without
values, `past(id)` reads one without restoring it, `restore(id)` makes it
current again, keeping the value it displaces, and `purge(id)` removes it for
good.

```ts
import { ramVault } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let vault = ramVault()
vault.seal('e1', { handle: 'h', value: 'old' })
vault.seal('e1', { handle: 'h', value: 'new' })

let [was] = vault.trash()
equal(vault.past(was.id)?.value, 'old')
vault.restore(was.id)
equal(vault.read('e1')?.value, 'old')
```

## Exports of a vault

`exported(vault, recipients)` answers everything a vault keeps, its salt
included, as one text file encrypted to [age](https://age-encryption.org)
recipients (public keys). Any one of the matching identities (private keys)
opens it, here or with the `age` command. `restored(vault, text, identity)` puts
it all back into another vault, whatever key that vault encrypts under: each
secret keeps its entity id, handle and terms, and the salt comes back, so
sentinels already handed out keep working. `opened(text, identity)` reads an
export without writing anything. Trash is not exported. At a terminal these are
`yak vault restore`, `open` and `check`
([@yaks/connections](../connections/README.md), "Exports").

`packed({secrets, salt?, worker?}, recipients)` encrypts an export a host puts
together itself: one owner's part of a vault several share, without the salt, or
a whole one with the credentials the host was started with (`worker`), which
`restored` answers and never seals into the vault. `accepts(recipients)` says
whether an export can be encrypted to them together.

Restore into an empty vault. When a vault's key is lost, that means a new
database: rows the lost key encrypted can't be opened, so in the old one `all()`
and `trash()` would keep failing. In a vault already in use, a secret the export
also holds is replaced, its old value going to trash, and sentinels made under
the replaced salt stop working.

```ts
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { ramVault, secretEid, sentinelOf } from '@yaks/secrets'
import { exported, restored } from '@yaks/secrets/export'
import { equal } from '@yaks/testing'

let identity = await generateIdentity()
let vault = ramVault()
vault.seal(secretEid('API'), { handle: 'yak_secret_a', value: 'the key' })
let text = await exported(vault, [await identityToRecipient(identity)])
equal(text.includes('the key'), false)

let next = ramVault()
await restored(next, text, identity)
equal(next.all(), vault.all())
equal(await sentinelOf(next, 'API'), await sentinelOf(vault, 'API'))
```

## Private records

`records(graph, vault, prefix, check?, detach?)` keeps JSON objects as secrets,
such as the tokens an OAuth client holds between runs. `read(key)` returns one.
`update(key, fn)` holds the vault's lock while `fn` changes the record, then
writes it back through the graph, so two processes never refresh one token at
once.

```ts
import { loadVocab } from '@yaks/vocab'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { provisionalDoc } from '@yaks/effects'
import { ramVault, records, secrets, secretsDoc } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let vocab = loadVocab([secretsDoc, provisionalDoc])
let vault = ramVault()
let write = (b: Bundle[]) => g.apply(b, { trusted: true })
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [secrets(vault, write, vocab)],
})

let grants = records<{ access?: string }>(g, vault, 'oauth/')
await grants.update('mail', async (grant) => {
  grant.access = 'token'
})
equal((await grants.read('mail'))?.access, 'token')
```

## Signed tokens and sessions

`@yaks/secrets/signed` makes tokens only a holder of a server secret can have
written, so a server trusts them with no store. `signed(label, value, secret)`
makes one and `opened(label, token, secret)` returns the value, or `null` for a
forged token or one signed under another label. Expiry is the caller's to carry
and check. `claimed(token)` reads a token without the secret, unverified.

```ts
import { claimed, opened, signed } from '@yaks/secrets/signed'
import { equal } from '@yaks/testing'

let token = await signed('upload', { file: 'a.png' }, 'server-secret')
equal(await opened('upload', token, 'server-secret'), { file: 'a.png' })
equal(await opened('download', token, 'server-secret'), null)
equal(claimed(token), { file: 'a.png' })
```

`@yaks/secrets/session` puts such a token in a cookie with an expiry:
`session({cookie, maxAge})` returns `issue`, `read` and `ended`.

```ts
import { session } from '@yaks/secrets/session'
import { equal } from '@yaks/testing'

let party = session<string>({ cookie: 'party', maxAge: 3600 })
let header = await party.issue('family', 'secret', 0)
let asked = new Request('https://a.test', { headers: { cookie: header } })
equal(await party.read(asked, 'secret', 1000), 'family')
equal(await party.read(asked, 'secret', 3600_000), null)
```

## Views

`@yaks/secrets/views` is a [@yaks/render](../render) registry that shows a
secret by its name and title, never its value.

```ts
import { views } from '@yaks/secrets/views'
import { loadVocab } from '@yaks/vocab'
import { secretsDoc } from '@yaks/secrets'
import { render } from '@yaks/text'
import { equal } from '@yaks/testing'

let row = { entity: { eid: 'x' }, secret: { name: 'stripe' } }
equal(render(views, row, 'Title', loadVocab([secretsDoc])), 'stripe')
```

## Exports

| Import path             | Exports                                                                          |
| ----------------------- | -------------------------------------------------------------------------------- |
| `@yaks/secrets`         | The plugin, `secretsDoc`, handles and sentinels, readers, vault types, `records` |
| `@yaks/secrets/vocab`   | `secretsDoc`, the vocabulary.                                                    |
| `@yaks/secrets/graph`   | `plugins(host)`, the plugin over the host's vault.                               |
| `@yaks/secrets/sealed`  | `sealed`, `unsealed`, `secretEid`, without loading anything that reads values.   |
| `@yaks/secrets/vault`   | `Vault`, `Local`, `ramVault`, `queue`.                                           |
| `@yaks/secrets/export`  | `exported`, `packed`, `accepts`, `opened`, `restored`, `Export`.                 |
| `@yaks/secrets/op`      | `opRead`, `opRun`, `opKeep`, `opKeeper`. Needs an operating system.              |
| `@yaks/secrets/signed`  | `signed`, `opened`, `claimed`, `signedWith`, `openedWith`, key functions.        |
| `@yaks/secrets/session` | `session`.                                                                       |
| `@yaks/secrets/views`   | `views`.                                                                         |

A config names a secret as `{"secret": "NAME"}`, which [@yaks/cli](../cli)
reads. This package stores nothing itself and swaps nothing on the network: a
host brings the vault and the code that sends requests.
