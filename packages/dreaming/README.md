# @yaks/dreaming

Standing intentions an agent works on when nobody is asking it anything, the
record of how often each memory has been recalled, and an `.order=hot` ranking
that record decays along.

```sh
deno add jsr:@yaks/dreaming
```

## Terms

A **dream** is a standing intention filed under a project. A **recall** is one
time a memory was brought back to mind. An entity's **warmth** is how high it
ranks in `.order=hot`: it rises with recalls and falls with time. The memories
themselves are [@yaks/memory](../memory/README.md)'s; this package covers what
happens to them between conversations.

## The components

- `dream{scope}`: a dream, filed under the project `scope`.
- `recall{count, first_at, last_at}`: how many times an entity has been
  recalled, first and last when.
- `recalled{source, at}`: an [edge](../edge/README.md) relation saying an entry
  recalled an entity, at this time.
- `meta{}`: marks text in a transcript as a note, never delivered to anyone live
  and read later by a dream.

```ts
import { dreamingDoc } from '@yaks/dreaming/vocab'
import { equal } from '@yaks/testing'

equal(Object.keys(dreamingDoc.$defs!).sort(), [
  'dream',
  'meta',
  'recall',
  'recalled',
])
```

## Warmth: `.order=hot`

`@yaks/dreaming/graph` adds `.order=hot` to a store's queries, warmest first
(`.order=-hot` reads coldest first). Pass its `extend()` to the store that
compiles them, such as [@yaks/sqlite](../sqlite/README.md)'s.

```ts
import { extend } from '@yaks/dreaming/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let at = { type: 'string' as const, format: 'date-time' }
let vocab = loadVocab({
  $defs: {
    doc: { component: true, properties: { title: { type: 'string' } } },
    created: { component: true, properties: { at } },
    recall: {
      component: true,
      properties: { count: { type: 'number' }, first_at: at, last_at: at },
    },
  },
})
let ago = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString()

let db = open(':memory:')
let store = storage(db, vocab, { extend: extend() })
store.install()
store.tx((tx) =>
  tx.patch([
    {
      entity: { eid: 'cold' },
      doc: { title: 'a' },
      created: { at: ago(60) },
    },
    { entity: { eid: 'new' }, doc: { title: 'b' }, created: { at: ago(0) } },
    {
      entity: { eid: 'recalled' },
      doc: { title: 'c' },
      created: { at: ago(60) },
      recall: { count: 5, first_at: ago(50), last_at: ago(2) },
    },
  ])
)
let found = store.read('.doc .order=hot').map((b) => b.entity.eid)
equal(found, ['new', 'recalled', 'cold'])
db.close()
```

Each recall earns a day of stability, spacing multiplies it (by the mean
interval between recalls, in weeks), and warmth falls off exponentially past the
last recall. An entity never recalled counts its own last touch (`updated.at`,
else `created.at`) as one recall. A retired project (one wearing `archived`),
and whatever is filed under one, ranks at a tenth. A limited page such as
`.order=hot&.limit=400` is looked for among the recalled and the newest touches,
by the indexes on `created.at` and `updated.at`, and ranks every row only when
those cannot make it.

## A dream is a builder

A dream runs as a [@yaks/builders](../builders/README.md) builder. It wears
`builder` beside `dream`; `content.body` is its template and `builder.query`
selects its inputs. It reads as a `dream` (its `Z-` id) rather than as a builder
or a doc:

```ts
import { builderDoc } from '@yaks/builders/vocab'
import { modelToolEid } from '@yaks/builders/model'
import { dreamingDoc } from '@yaks/dreaming/vocab'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([
  {
    $defs: {
      project: { component: true },
      content: { component: true },
      tool: { component: true },
      doc: { component: true },
    },
  },
  builderDoc,
  dreamingDoc,
])
let dream = {
  entity: { eid: mint() },
  dream: { scope: mint() },
  builder: { to: modelToolEid() },
  content: { body: 'Write up what is waiting.' },
}
equal(vocab.kindOf(dream), 'dream')
```

When it runs, which session opens and where the session's answer is kept are
@yaks/builders' decisions and configuration: list that package beside this one
and configure its schedule. This package runs nothing itself.

## Exports

| Export                 | What it offers                                 |
| ---------------------- | ---------------------------------------------- |
| `@yaks/dreaming`       | `dreamingDoc`, `DREAM` and `RECALL`            |
| `@yaks/dreaming/vocab` | `dreamingDoc`, `docs` for plugin loaders       |
| `@yaks/dreaming/graph` | `extend`, `HOT` and `SUNK`, the retired factor |
