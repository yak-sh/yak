# @yaks/key

Unique typed values that identify entities: an ISBN, an email address, a short
name. Each value is stored as its own entity rather than as a property on the
thing it identifies, and its eid is derived from the value, so a value is unique
within its kind by construction.

[Entity, eid, component and bundle](../graph/README.md#data-model) are
@yaks/graph's terms. This package adds:

- A **key** is an entity carrying the `key{of, value}` component and a tag. `of`
  names the entity the value identifies, and `value` is the value.
- A **tag** is the second component on a key, saying which kind of value it
  holds, such as `isbn`, `email` or `alias`. The application declares its tags
  with `key: true`; this package declares only `key`.
- A **key kind** is the name a tag is known by, usually the tag's own name. It
  is unrelated to a vocabulary's [kind](../vocab/README.md#kinds-and-status).
- The **holder** of a value is the entity its key's `of` names.

## Install

```sh
deno add jsr:@yaks/key
# or: npx jsr add @yaks/key
```

## Claiming a value

One entity can have as many keys as you write, the same tagged-component pattern
[@yaks/edge](../edge/README.md) uses for links. Key records live in the graph's
own storage.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { keyDoc, keyed, keyEid, keyKeywords, keys } from '@yaks/key'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let library = {
  $defs: {
    book: { component: true, type: 'object', kind: true, properties: {} },
    // a tag: `isbn` is a key kind
    isbn: { component: true, type: 'object', key: true },
  },
}
let vocab = loadVocab([keyDoc, library], [keyKeywords])
let g = graph({ storage: ram(vocab), vocab, plugins: [keys(vocab)] })

await g.apply([
  { entity: { eid: 'b1' }, book: {} },
  keyed('isbn', 'b1', '9780441013593'),
])

let [key] = await g.get([keyEid('isbn', '9780441013593')])
equal(key.key, { of: 'b1', value: '9780441013593' })
equal(key.isbn, {})
```

`keyed(tag, of, value)` returns the key as a bundle for `g.apply()`, and
`keyEid(tag, value)` its eid.

## What `keys(vocab)` enforces

- **A key's eid is derived from the value.** `keyEid(tag, value)` is
  `sha256("<tag>|<value>")` formatted as a UUID, so a value is unique within its
  key kind without a separate uniqueness index, and a key is read with `get`
  rather than searched for by value. A key written at any other eid is refused.
- **An incomplete key is refused.** A key with no tag, no `value` or no `of`
  never reaches storage.
- **A key lives only as long as what it identifies.** `of` is a
  [reference](../vocab/README.md#routing-and-references) declared
  `death: release`: the key goes when the holder is deleted, and the value is
  free again.
- **A value already held resolves to its holder.** When a write mints an entity
  under an [alias](../graph/README.md#ids-and-names) and gives it a held value,
  the write patches the holder instead of creating a second entity, so a seed, a
  chunked import or a page that saves on every open is idempotent. A caller who
  wrote the eid of `of` itself is refused, with the holder named. Deleting the
  holder in the same batch permits a transfer, guarded against the holder
  changing before the batch commits.

`held(tx, tag, values)` reads who holds each value, with one `get`:

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { held, keyDoc, keyed, keyKeywords, keys, unkeyed } from '@yaks/key'
import { ram } from '@yaks/ram'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([keyDoc, {
  $defs: {
    book: { component: true, type: 'object', kind: true, properties: {} },
    isbn: { component: true, type: 'object', key: true },
  },
}], [keyKeywords])
let g = graph({ storage: ram(vocab), vocab, plugins: [keys(vocab)] })
let value = '9780441013593'
await g.apply([
  { entity: { eid: 'b1' }, book: {} },
  { entity: { eid: 'b2' }, book: {} },
  keyed('isbn', 'b1', value),
])

// An alias lands on the holder.
let [book] = await g.apply([
  { entity: { eid: '$book' }, book: {} },
  { entity: { eid: '$key' }, key: { of: '$book', value }, isbn: {} },
])
equal(book.entity.eid, 'b1')

// An eid the caller wrote does not.
await throws(() => g.apply([keyed('isbn', 'b2', value)]), "is b1's")

equal(
  await g.storage.tx((tx) => held(tx, 'isbn', [value])),
  new Map([[value, 'b1']]),
)

// Releasing the value removes `key` and the tag.
await g.apply([unkeyed('isbn', value)])
equal(await g.storage.tx((tx) => held(tx, 'isbn', [value])), new Map())
```

`unkeyed(tag, value)` removes both components, leaving an empty entity at that
eid. The same entity or another can claim the value again.

## Tags and key kinds

`key: true` on a component makes it a tag whose key kind has its own name. A
string names the key kind separately: `key: 'mailbox'` on `email` means a key
carries the `email` component and its key kind is `mailbox`. The eid is derived
from the tag. `keyKeywords` registers the `key` keyword, so pass it to
`loadVocab`; `kinds(vocab)` and `names(vocab)` read the declarations.

```ts
import { loadVocab } from '@yaks/vocab'
import { keyDoc, keyed, keyKeywords, kinds, names, tagOf } from '@yaks/key'
import { equal } from '@yaks/testing'

let vocab = loadVocab([keyDoc, {
  $defs: { email: { component: true, type: 'object', key: 'mailbox' } },
}], [keyKeywords])
equal(kinds(vocab), { mailbox: 'email' })
equal(names(vocab), { email: 'mailbox' })
equal(tagOf(keyed('email', 'p1', 'ada@example.com'), names(vocab)), 'email')
```

## Exports

| import            | has                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@yaks/key`       | `keys`, `keyed`, `unkeyed`, `keyEid`, `held`, `keyDoc`, `keyKeywords`, `kinds`, `names`, `tagOf`, `keyOf`, `ofOf`, `valueOf` and the hooks `keys` is made of |
| `@yaks/key/vocab` | the `key` component's vocabulary document and keywords, with no storage or runtime API                                                                       |
| `@yaks/key/graph` | `plugins`, the factory a host that loads packages by name calls                                                                                              |

## Composed with

[@yaks/alias](../alias/README.md) builds on keys: a key whose value is a name a
person or an agent types instead of an eid, resolved wherever an eid is
accepted.
