# @yaks/provenance

Who made an entity and who last changed it, when, and through what: the
`created` and `updated` stamps the graph fills in on every write. A graph
composed without this package keeps neither.

## Terms

A **stamp** is a component the graph writes itself to record who did something,
when, and through what: `{at, by, via}`. Its properties are server-owned:
clients read them and never write them. `by` and `via` come from the write's
[actor](../graph/README.md#data-model), and `at` from the write's clock.

The **writers** of a row are the actors whose words or values it still holds,
which can differ from who made it and who edited it last. **Attribution** is the
record of them, kept per field.
[Entity, component, bundle and plugin](../graph/README.md#data-model) are
[@yaks/graph](../graph)'s terms.

## Components

- `created{at, by, via}` is set once, when the entity is made.
- `updated{at, by, via}` records the last write after that, and is absent until
  the first one.
- `authorship{fields}` holds attribution, in a store that composes the tracker.
- A property declaring `turn` is filled by a model's turn, in a store that
  composes [`turns`](#what-a-models-turn-wrote).

The [stamp phase](../graph/README.md#stamps-and-actors) of @yaks/graph fills
them in. None of them keeps history: the journal does that.

## Stamps

```ts
import { provenanceDoc } from '@yaks/provenance'
import { graph, signed } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
let ada = { by: '00000000-0000-4000-8000-000000000001' }
let write = (title: string, now: string) =>
  g.apply(signed([{ entity: { eid: 'b1' }, book: { title } }], ada), { now })
await write('Dune', '2026-01-01T00:00:00.000Z')
await write('Emma', '2026-01-02T00:00:00.000Z')
let [book] = await g.get(['b1'])
equal(book.created, { at: '2026-01-01T00:00:00.000Z', by: ada.by })
equal(book.updated, { at: '2026-01-02T00:00:00.000Z', by: ada.by })
```

## Attribution

`authorship(vocab)` from `@yaks/provenance/tracker` is a plugin that records the
writers of every value, in the same transaction as the value. A store opts in by
composing it, after other storage trackers such as
[@yaks/archetype](../archetype)'s; yaks.app's app stores do through
[@yaks/platform](../platform)'s `yak/authorship`. A graph that only lists this
package keeps the stamps alone.

`authorship.fields` maps a field, the JSON text of its component, property and
any path inside the value, to spans of `{from, to, by, via}`. A string's `from`
and `to` are UTF-16 offsets; any other value's are `0` and `1`. `authors(row)`
from `@yaks/provenance/authorship` lists the writers of a row, and its second
argument selects spans by field.

Words are matched across the whole row, so a word moved to another property or
array position keeps its writers. Two occurrences of one word can't be told
apart after a move, so both keep every writer of either. Removing a word's last
occurrence removes its writers, and whitespace and punctuation alone keep none.

```ts
import { provenanceDoc } from '@yaks/provenance'
import { authorship } from '@yaks/provenance/tracker'
import { authors } from '@yaks/provenance/authorship'
import { graph, signed } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    note: {
      component: true,
      properties: { title: { type: 'string' }, body: { type: 'string' } },
    },
  },
}])
let g = graph({ vocab, storage: ram(vocab), plugins: [authorship(vocab)] })
let ada = '00000000-0000-4000-8000-000000000001'
let bob = '00000000-0000-4000-8000-000000000002'
let write = (note: Record<string, string | null>, by: string) =>
  g.apply(signed([{ entity: { eid: 'n1' }, note }], { by }))
let read = async () => (await g.get(['n1']))[0]

await write({ title: 'Picnic' }, ada)
await write({ body: 'Bring plates' }, bob)
equal(authors(await read()).map((a) => a.by), [ada, bob])
let inBody = authors(await read(), (path) => path[1] == 'body')
equal(inBody.map((a) => a.by), [bob])

await write({ body: null }, ada)
equal(authors(await read()).map((a) => a.by), [ada])
```

A row written before the tracker was composed has no `authorship`, and `authors`
returns its `created` and `updated` stamps. Its first tracked edit starts
attribution from those two. Writers who were already overwritten can't be
recovered.

`retained(old, next, actor, vocab)` computes the spans for `next` without a
graph, which is what the tracker calls.

## Reading only the writers

The spans of a long row are large. `@yaks/provenance/writers` reads just the
distinct writers as `authorship.writers`: `writers` is that read in SQL, to pass
as a [@yaks/sqlite](../sqlite) store's `derived`, and `computed` is the same
read over rows in memory, for [@yaks/match](../match).

```ts
import { computed } from '@yaks/provenance/writers'
import { equal } from '@yaks/testing'

let span = { by: 'ada', from: 0, to: 6 }
let row = {
  entity: { eid: 'n1' },
  authorship: { fields: { '["note","title"]': [span, span] } },
}
equal(computed['authorship.writers'](row, {} as never), [
  { by: 'ada', via: null },
])
```

## What a model's turn wrote

A transcript can be private while what its turn writes is for everyone, and a
reader who can't see the transcript reads `created.via` as empty. A property
declaring `"turn": "component.property"` (and `"stamped": true`) keeps that one
value of the transcript on the row: the host that runs the turn names it in the
write's `$actor.turn`, and `turns(vocab)` from `@yaks/provenance/turn` copies
the value. Any other write of the component clears it, so a reader can trust it
came from that turn. Register `turnKeywords` when loading the vocabulary.
yaks.app's app stores compose it, through `yak/authorship`.

## Exports

| Import path                   | Exports                                        |
| ----------------------------- | ---------------------------------------------- |
| `@yaks/provenance`            | `provenanceDoc`, the vocabulary document.      |
| `@yaks/provenance/vocab`      | `provenanceDoc`, `docs`, `description`.        |
| `@yaks/provenance/tracker`    | `authorship(vocab)`, the attribution plugin.   |
| `@yaks/provenance/authorship` | `authors`, `retained`; types `Span`, `Fields`. |
| `@yaks/provenance/writers`    | `writers`, `computed`.                         |

It has no storage and no tools, and calls no platform API, so it runs on Deno,
Node, browsers and Cloudflare Workers.
