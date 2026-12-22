# @yaks/alias

Persistent names for entities in an [@yaks/graph](../graph/README.md) store. Use
aliases when callers need a stable, readable identifier, or when a repeated
import should update the same entity without first looking up its
[eid](../graph/README.md#data-model).

An **alias** is a name kept in the store that is accepted wherever that entity's
eid is, in any later write or request. It is written as `alias: { name }` in a
[bundle](../graph/README.md#data-model). This is not the same thing as a
`$temporary` name, which resolves only within the one
[batch](../graph/README.md#data-model) it appears in. This plugin stores aliases
through [@yaks/key](../key/README.md).

## Use

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { aliasDoc, aliases } from '@yaks/alias'
import { equal } from '@yaks/testing'

const vocab = loadVocab([keyDoc, aliasDoc, {
  $defs: {
    recipe: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}], [keyKeywords])
const g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [keys(vocab), aliases()],
})
await g.install()
await g.apply([{
  entity: { eid: '$recipe' },
  alias: { name: 'recipe:lemon-cakes' },
  recipe: { title: 'Lemon cakes' },
}])
await g.apply([{
  entity: { eid: 'recipe:lemon-cakes' },
  recipe: { title: 'Lemon cupcakes' },
}])
let [recipe] = await g.read('.recipe')
equal(recipe.recipe, { title: 'Lemon cupcakes' })
let eid = recipe.entity.eid
equal((await g.address(['recipe:lemon-cakes'])).get('recipe:lemon-cakes'), eid)

// A second name for the same entity.
await g.apply([{ entity: { eid }, alias: { name: 'cakes' } }])
equal((await g.address(['cakes'])).get('cakes'), eid)

// The first write again, by name: the same entity, not a second one.
await g.apply([{
  entity: { eid: '$recipe' },
  alias: { name: 'recipe:lemon-cakes' },
  recipe: { title: 'Lemon cakes' },
}])
equal((await g.read('.recipe')).map((b) => b.entity.eid), [eid])
```

Repeating the first write with the same `alias.name` also updates the named
entity rather than creating a duplicate. The `keys` plugin must be listed before
`aliases`.

## Exports

The root module exports `aliasDoc` (the schema document), `aliases()` (the graph
plugin), and helpers for constructing and reading alias keys. `./vocab` exports
the declarations for plugin loaders; `./graph` exports the plugin factory. This
package does not provide its own database: the graph's storage adapter stores
the key entities. The example above uses memory only.

## How an alias is stored and looked up

A new entity's first name stays on it as `alias{name}`, and its eid is derived
from the name, so the name costs the entity one row rather than a second entity.
Any further name, or a name given to an entity that already has an eid, becomes
a separate key entity holding `key{of, value}` with an `alias` component beside
it, its id derived from its value. Either way a name is unique in the store, and
one entity can have several names. Names kept as key entities before names were
kept on their entities keep working: a new entity named by one lands on its
holder. Deleting the named entity releases its names. Restoring it with
`restoreTrash` from `@yaks/graph/trash` brings each name back when free. A name
somebody took receives a free numbered suffix (`-2`, `-3`, …), keeping the new
owner's name intact. Pass a `notice` callback to `restoreTrash` or `restoring`
to tell the person which names changed.

Names can be used as bundle eids and as reference values. `g.address(names)`
also resolves them explicitly. A live eid (one with components and no tombstone)
wins over an alias spelled the same way. Empty identities and tombstones do not
shadow names. Aliases can also preserve former UUIDs and content hashes after a
data migration. A live entity at that address still wins over the alias.

A colon in a name carries no namespace meaning; it is ordinary text. Choose a
naming convention in the application if names from different sources must not
collide. This package provides name resolution, not authorization or ownership
policy.

## Restoring a deleted entity

`restoreTrash` brings back a deleted entity's aliases. One that somebody else
took in the meantime comes back under a numbered one, and `notice` says so:

```ts
import { graph } from '@yaks/graph'
import { restoreTrash } from '@yaks/graph/trash'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { aliasDoc, aliases } from '@yaks/alias'
import { equal } from '@yaks/testing'

let vocab = loadVocab([keyDoc, aliasDoc, {
  $defs: {
    note: { component: true, properties: { text: { type: 'string' } } },
  },
}], [keyKeywords])
let storage = ram(vocab)
let g = graph({ storage, vocab, plugins: [keys(vocab), aliases()] })
let write = async (text: string) => {
  let applied = await g.apply([{
    entity: { eid: '$note' },
    alias: { name: 'notes' },
    note: { text },
  }])
  return applied.find((b) => b.$alias == '$note')!.entity.eid
}

let first = await write('first')
await g.apply([{ entity: { eid: first }, $delete: true }])
let second = await write('second') // the name is free again

let [deleted] = await storage.trash!([first])
let notices: string[] = []
await restoreTrash(g, deleted, { notice: (text) => notices.push(text) })
let found = await g.address(['notes', 'notes-2'])
equal([found.get('notes'), found.get('notes-2')], [second, first])
equal(notices, ['Alias "notes" was taken; restored as "notes-2".'])
```
