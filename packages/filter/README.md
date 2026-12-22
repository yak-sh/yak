# @yaks/filter

The query field: completion wherever a query is typed, the same in a browser and
in a terminal. It binds [@yaks/query](../query/README.md#completion)'s
completion to the field behavior of
[@yaks/ux/completion](../ux/README.md#completion), and is built of
[@yaks/ui](../ui/README.md)'s `Field` and `Choices`.

## Terms

A **field** is one place a query is typed, named by an id its host chooses
(`search`, `filter:<board>`). Its host, in [@yaks/ux](../ux/README.md)'s sense,
is the code that shows it and supplies what it cannot know. The **page graph**
is the host's front-end graph, a local [@yaks/client](../client/README.md) over
RAM. A field's **list** is the candidates offered at the caret; it is open while
it has any.

## Use

`filters(front, opts)` binds the fields of one page graph. This example types a
query, takes a candidate with a key, and reads what the field holds:

```ts
import { client } from '@yaks/client'
import { desk, draftDoc, drafts } from '@yaks/draft'
import { filters } from '@yaks/filter'
import { docs } from '@yaks/filter/vocab'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

// The vocabulary the queries speak.
let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      properties: { status: { type: 'string', enum: ['open', 'done'] } },
    },
  },
})
let front = client(loadVocab(docs), [], { vault: false })
let by = mint()
let kept = desk(client(loadVocab([draftDoc]), [drafts()], { vault: false }), {
  by: () => by,
})
let f = filters(front, { vocab, drafts: kept })

f.type('search', '.st')
equal(f.row('search')?.cands.map((c) => c.text), ['.task.status'])
equal(f.press('search', 'Tab'), true) // the list took the key
equal(f.text('search'), '.task.status')
equal(f.row('search')?.cands[0].text, '.task.status=')

equal(f.press('search', 'Escape'), true) // closes the list
equal(f.press('search', 'Enter'), false) // no list: the key is the host's

f.set('search', '') // clears the field and its draft
equal(f.text('search'), '')
f.dispose()
```

A page draws a field with the `Filter` component that `filters()` returns:
`<Filter id='search' placeholder='search…' onKey={key} />`.

The options are:

- `vocab`: the [vocabulary](../vocab/README.md#vocabulary) its queries speak.
- `drafts`: where what is typed is kept, such as
  [@yaks/draft](../draft/README.md)'s `desk`.
- `source`: what only a graph can answer, the entity ids a reference could name
  and the values a property holds (@yaks/query `Source`, answering at once or
  with a promise).
- `Float`: where the list floats beside its field. Without it the list paints in
  the flow, under the field.

A source that answers later opens the list when its answer arrives, unless the
person has typed on since:

```ts
import { client } from '@yaks/client'
import { filters } from '@yaks/filter'
import { docs } from '@yaks/filter/vocab'
import type { Cand } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      properties: { owner: { type: 'string', ref: 'entity' } },
    },
  },
})
let typed = new Map<string, string>()
let ids: Cand[] = [{ text: 'T-12', kind: 'task' }]
let f = filters(client(loadVocab(docs), [], { vault: false }), {
  vocab,
  drafts: {
    text: (id) => typed.get(id) ?? '',
    type: (id, text) => void typed.set(id, text),
  },
  source: { ids: () => Promise.resolve(ids) },
})

f.type('q', '.task.owner=T')
equal(f.row('q')?.cands, [])
await new Promise((r) => setTimeout(r))
equal(f.row('q')?.cands.map((c) => c.text), ['.task.owner=T-12'])
f.dispose()
```

## State

Each field is one entity in the page graph, under the field's id, with the
`filter` [component](../graph/README.md#data-model) this package declares
(`vocab.json`, `sync: none`, gone with the page):

| property | what it is                                                  |
| -------- | ----------------------------------------------------------- |
| `caret`  | where the caret stands                                      |
| `from`   | where the word being completed starts                       |
| `to`     | where it ends                                               |
| `cands`  | what can replace it (@yaks/query `complete`), at most eight |
| `pick`   | which of those is picked, -1 for none                       |

What is typed in a field is not in that component: it is the person's draft, at
the place named by the field's id. Drafts kept in a graph show the same text,
and not its list, after a reload, in another tab or in a terminal, until the
host clears it. `row(id)` is the draft's text over the `filter` component.
Anything on the page reads what is typed in a field by reading its row: a board
narrows what it lists by its field, a palette searches for its search field's
text.

## Actions

Each action is a patch to the field's component, its draft or both:

| action                  | what it does                                                 |
| ----------------------- | ------------------------------------------------------------ |
| `type(id, text, caret)` | what the person typed; completes at the caret                |
| `set(id, text)`         | text the host put there, offering nothing; `''` clears it    |
| `move(id, d)`           | moves the pick `d` places                                    |
| `accept(id, i?)`        | takes the pick, or candidate `i`, and completes on from it   |
| `dismiss(id)`           | closes the list                                              |
| `press(id, key)`        | a key, named as a browser names it; whether the list took it |

Taking a candidate completes on from it, so `.task.status` rolls on to
`.task.status=` and then its values. What each action makes of a row is pure, in
[@yaks/ux/completion](../ux/README.md#completion); this package exports those
functions too (`typed`, `placed`, `moved`, `taken`, `dismissed`, `act`, `CAP`):

```ts
import { placed, taken, typed } from '@yaks/filter'
import { equal } from '@yaks/testing'

let cands = [{ text: '.task.status=', kind: 'is' }]
let row = typed('.task .s', 8, { from: 6, to: 8, cands, whole: false })
equal(taken(row), { text: '.task .task.status=', caret: 19 })
equal(placed('.task').cands, [])
```

## Keys

While the list is open, Tab or Enter takes the pick, ↑ and ↓ move it, and Escape
closes the list. Where what is typed already reads whole (@yaks/query's
`whole`), nothing is picked: Tab takes the first, and Enter is the host's and
closes the list, so `.effect` then Enter runs `.effect` as typed. Every other
key, and any key with a modifier, is the host's: `Filter` hands it to `onKey`.
In a browser the element does the editing and `Filter` wires it; a terminal
calls `type` and `press` from its own key loop and passes `active`, so the field
paints its caret (@yaks/tui paints a `data-caret`).

## Files

| file         | owns                                                |
| ------------ | --------------------------------------------------- |
| `vocab.json` | the `filter` component                              |
| `filters.ts` | `filters()`: query completion bound to a page graph |
| `state.ts`   | the re-export of @yaks/ux's pure transitions        |
