# @yaks/id

Formatting and resolution of human ids such as `B-7`, with opt-in entity numbers
and vocabulary-declared prefixes. Use it to give people an id they can read and
type while keeping the [eid](../graph/README.md#data-model) as the entity's
durable identity.

## Human ids

A **human id** is a prefix and a number joined by a hyphen, such as `B-7`. A
**prefix** is the letter a [kind](../vocab/README.md#kinds-and-status) declares,
such as `prefix: 'B'`, and names a **series**: each prefix counts its own
numbers in a store, so `B-7` and `A-7` are two entities. The store keeps the
pair as `entity{prefix, num}`, fixed when the entity is first numbered. A row
numbered before series had letters keeps only `num`; it prints with the prefix
its components declare (`seriesOf`). Only a declared prefix numbers an entity:
one whose components declare none is not numbered.

A **short handle** is `#` followed by the first ten characters of the eid, with
dashes removed and letters lowercased, such as `#a3f19c024b`. It is what
`idOf()` and `human()` display for an entity without a nonzero number and a
letter.

## Format and parse

`idOf(vocab)` accepts an eid, a [kind](../vocab/README.md#vocabulary), and an
optional number and prefix; `human(vocab)` accepts a
[bundle](../graph/README.md#data-model) and reads the pair from its `entity`
row. Either prints the stored pair, and the short handle for a row stored
without a prefix.

```ts
import { human, idKeywords, idOf, parse } from '@yaks/id'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, kind: true, prefix: 'B', properties: {} },
  },
}, [idKeywords])
const eid = 'a3f19c02-4b00-4000-8000-000000000001'
equal(idOf(vocab)({ eid, kind: 'book', num: 7, prefix: 'B' }), 'B-7')
equal(human(vocab)({ entity: { eid, num: 7, prefix: 'B' }, book: {} }), 'B-7')
equal(human(vocab)({ entity: { eid, num: 7 }, book: {} }), '#a3f19c024b')
equal(idOf(vocab)({ eid, kind: 'book' }), '#a3f19c024b')
equal(parse('b-7'), { prefix: 'B', num: 7 })
equal(parse('7'), { prefix: '', num: 7 })
equal(parse('#a3f19c024b'), undefined)
```

`parse()` accepts letters followed by a hyphen and digits, or bare digits. It
uppercases the prefix and refuses numbers outside JavaScript's safe integer
range. It does not look up an entity or validate its prefix.

## Install

```sh
deno add jsr:@yaks/id
# Node: npx jsr add @yaks/id
```

## Exports

| Import           | Exports                                                                                                                                                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/id`       | `idKeywords`, `ID_URI`, `short`, `SHORT`, `hexOf`, `BARE`, `HUMAN`, `LETTERED`, `WRITTEN`, `prefixes`, `prefixOf`, `seriesOf`, `format`, `parse`, `idOf`, `human`, `idsIn`, `replaceIds`, `mentions`, `key`, `names`; `Named`, `Parsed`, `Wearing`; `idDoc` |
| `@yaks/id/vocab` | `idDoc`, `docs`, `idKeywords`, `keywords`, `description`                                                                                                                                                                                                    |
| `@yaks/id/graph` | `numbers`, `ids`, `starting`, `plugins`; `held`, `called`, `Held`, `Known`, `SMALL`                                                                                                                                                                         |

## Prefixes and short handles

`prefixes()` returns the declared prefixes; `prefixOf()` answers one
component's, and undefined for a component without one. `seriesOf()` picks the
letter an entity holding several components is numbered with: the kind's
(`kindOf`), else the first declared. `SHORT` recognizes typed short handles with
6–64 hex characters, or with a whole uuid, dashes and all; `hexOf` reads the hex
either names. `BARE` recognizes a short handle copied without its `#`, as a
shell or a sentence leaves it: hex at least as long as a handle is shown, so a
word somebody chose (`facade`) is not taken for one. `short()` formats the eid
without checking whether it is hex.

```ts
import {
  BARE,
  format,
  idKeywords,
  prefixes,
  prefixOf,
  SHORT,
  short,
} from '@yaks/id'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, prefix: 'B', properties: {} },
    author: { component: true, properties: {} },
  },
}, [idKeywords])
equal(prefixes(vocab), { book: 'B' })
equal(prefixOf(vocab)('author'), undefined)
equal(format('B', 7), 'B-7')
equal(short('ABCDEF01-2345-4000-8000-000000000001'), '#abcdef0123')
equal(SHORT.test('#abcdef'), true)
equal(SHORT.test('abcdef'), false)
equal(BARE.test('abcdef0123'), true)
equal(BARE.test('facade'), false)
```

The meta-schema requires one uppercase letter. Formatting a prefix does not
allocate a number.

## Ids in text and in maps

Every door that prints, parses or matches a human id does it here, so the shape
of an id is decided in one package. `HUMAN` recognizes an id as typed with its
letter, in either case. `WRITTEN` is the pattern of an id in prose, one capital
letter, a hyphen and digits, for a grammar that composes it with other patterns
(@yaks/markdown). `idsIn()` lists the ids written in a text, each a word of its
own, so neither `COVID-19` nor the `T-14429` inside `T-144294` is one;
`replaceIds()` rewrites them; `mentions()` asks whether a text names one id
whole. `names()` asks whether a typed id names an entity: the same number, and
the same letter unless the id was typed as a bare number. `answering()` picks,
among the entities holding a number, those an id of that number names: the ones
holding its pair; for a bare number, every holder. A client resolving ids over
the rows it holds keeps them by number and asks it.

```ts
import { answering, idsIn, mentions, names, replaceIds } from '@yaks/id'
import { equal } from '@yaks/testing'

equal(idsIn('T-12 needs M-3, not COVID-19'), ['T-12', 'M-3'])
equal(replaceIds('T-12 failed', () => '#'), '# failed')
equal(mentions('see T-144294', 'T-14429'), false)
let held = [{ eid: 'b', prefix: 'B' }, { eid: 'old' }]
equal(answering(held, 'B', (e) => e), [held[0]])
equal(answering(held, 'A', (e) => e), [])
equal(answering(held, '', (e) => e), held)
equal(names('A-7', { num: 7, prefix: 'B' }), false)
equal(names('7', { num: 7, prefix: 'B' }), true)
```

## Allocate numbers and resolve ids

`idDoc` [extends](../vocab/README.md#composition) the `entity` component with
`num` and `prefix`, which a write may set, change or clear like any other
property: `{ entity: { eid, prefix: 'B', num: 40 } }` makes the entity B-40, a
`num` stated alone keeps the prefix the entity has, and
`{ entity: { eid, num: null } }` leaves it none. A pair another entity holds is
refused, since it names that entity; two entities may swap ids in one write.
`numbers(allocate)` contributes that document and answers the
[request](../graph/README.md#data-model) `$num: true` for a live entity. The
allocator runs inside the write transaction and must return the same number
whenever it is asked for the same eid.

`ids(vocab)` is a [plugin](../graph/README.md#data-model) whose `address`
resolves human ids and short handles. A human id names the entity holding its
pair, and nothing else: a row stored without a prefix answers to no letter. A
bare number names the entity holding it while one does; several, and the graph
refuses it, naming them. A deleted entity keeps its number, so its id names it
still (read with `graves`, @yaks/graph `ReadOpts`) for a reader who could see it
alive: its page and its history answer, and a write to it brings it back. To
anyone else its number names nothing, as a number no entity carries, which is
refused. A short handle several entities share is answered with all of them, and
the graph refuses it, naming them. Eids and other strings are left to the
graph's other addressing.

A handle copied without its `#` is the graph's to resolve
([@yaks/graph](../graph/README.md) `address`): it is asked after every plugin,
so a name, a number or a title of that spelling keeps what it names, and it
reads the eids with `starting(tx, hex)`, which this plugin uses for its own
handles.

```ts
import { graph } from '@yaks/graph'
import { human, idDoc, idKeywords } from '@yaks/id'
import { numbers } from '@yaks/id/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab([idDoc, {
  $defs: {
    entity: { component: true, properties: {} },
    book: { component: true, kind: true, prefix: 'B', properties: {} },
  },
}], [idKeywords])
// This store numbers on write, books in the B series; the allocator returns
// the number it keeps.
const storage = ram(vocab, { number: { book: 'B' } })
const allocate = (eid: string) => storage.get([eid])[0].entity
const allocator = numbers(allocate)
const g = graph({ storage, vocab, plugins: [allocator] })
const eid = 'a3f19c02-4b00-4000-8000-000000000001'
g.apply([{ entity: { eid }, $num: true, book: {} }])
// The plugin answers a later numbering request with the same number.
const repeated = await allocator.hooks!.cascade!([{
  entity: { eid },
  $num: true,
}], storage)
equal(repeated.at(-1)!.entity.num, 1)
const [book] = storage.get([eid])
equal(book.entity.num, 1)
equal(human(vocab)(book), 'B-1')
```

The resolver's `address` accepts a read transaction and the ids to resolve:

```ts
import { idDoc, idKeywords } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab([idDoc, {
  $defs: {
    entity: { component: true, properties: {} },
    book: { component: true, kind: true, prefix: 'B', properties: {} },
  },
}], [idKeywords])
const eid = 'a3f19c02-4b00-4000-8000-000000000001'
const storage = ram(vocab, { number: { book: 'B' } })
storage.tx((tx) => tx.patch([{ entity: { eid }, book: {} }]))
const resolver = ids(vocab)
const said = ['B-1', 'b-1', '1', 'A-1', '#a3f19c024b']
const resolved = await resolver.address!(storage, said)
equal(Object.fromEntries(resolved), {
  'B-1': eid,
  'b-1': eid,
  '1': eid,
  'A-1': null,
  '#a3f19c024b': eid,
})
```

Allocation policy does not invalidate an address already given out. The CLI
leaves existing numbers intact when excluding people, sessions, letters, knocks
and internal records from new allocations. Old `U-…`, `S-…`, `E-…` and `K-…`
references keep resolving; a person is also called by name, and other new
unnumbered entities use the short handles above, including in
`yak session peek '#…'`, the same hex without its `#`, and web paths with `%23`
in place of `#`.

Numbers are opt in. Without `numbers()`, a graph refuses `$num` unless another
plugin declares it. A storage adapter can instead number entities as it writes
them, as [@yaks/sqlite](../sqlite/README.md) does, given a table of letters
(component → letter, `prefixes(vocab)`): an entity is numbered once, on the
write that first gives it a component in the table, in that component's series.
With two, the kind the vocabulary names (`kindOf`) picks. Each series counts on
from the last number it gave, stepping over one an entity holds. The
`plugins(host)` factory installs `ids(host.vocab)`; it does not install an
allocator. A host using [@yaks/cli](../cli/README.md) loads the vocabulary and
that factory when its config names `@yaks/id`.

## Small series held in memory

`held(vocab, tx)` returns `Held`, a function a door awaits before it draws
prose, given the eids the prose names. It answers `Known`,
`(eid) => id | undefined`: the id of each entity in a small series, and of each
eid it was given, read as that entity's number and letter alone, so a task a
comment names reads back as `T-12`. `called(tx, eids)` is that read alone, for a
door that holds no series. A series is small when fewer than `SMALL` (1,000)
entities wear its component, among the components that declare a `prefix`:
projects, personas, goals, boards, topics and people on the box. Nothing is read
until the first call. What is held is read again on the first call once it is
older than `fresh` (a minute by default), so an entity another process made
shows its short handle until then. A host passes `Known` to
[@yaks/markdown](../markdown/README.md) as its `Ids`, so an eid in prose is
drawn as `P-1` without reading the project ([@yaks/tools](../tools/README.md)
`drawing` does both for a tool's answer).

## Limits

This package does not generate eids:
[@yaks/graph](../graph/README.md#data-model) owns `mint()`. It does not persist
numbers or choose an allocation strategy; those belong to the storage adapter or
calling program. Human ids are local to a store, so use eids for durable
references.

A short handle's `#` must be encoded as `%23` in a URL path. Quote a short
handle in a shell (`yak graph show '#a3f19c024b'`) so a leading `#` is not read
as a comment, or leave the `#` off (`yak graph show a3f19c024b`). Without its
`#`, a handle must be at least eight hex characters, a uuid's first segment, and
one of digits alone is read as a number first.

The formatting exports are pure TypeScript and depend on @yaks/vocab. The
plugins accept synchronous or asynchronous graph reads and allocators, and
preserve synchronous writes when their inputs are synchronous.
