# @yaks/memory

Marks what a person said, in their own words, where the graph already holds it,
reads it back at the start of the next conversation, and reads around it. This
package supplies the components, the write and read helpers, and seven tools;
storage and optional ranking by meaning come from elsewhere.

[Entity, eid, component, bundle, plugin](../graph/README.md#data-model) and
[tool](../graph/README.md) are @yaks/graph's terms. This package adds:

- A **memory** is an entity carrying `memory`: a mark on words a person said, on
  the entity that already holds them.
- The **words** of a memory are that entity's own text: `doc.body`, else a
  transcript entry's `content.body`, else `doc.title`.
- **Feedback** is a memory that records a correction, carrying `feedback` too.
- A **belief** is a conclusion a builder drew from memories, carrying `belief`.
- A **recall** is a read of memories.
- A **passage** is the text of recent memories an agent is given at the start of
  a conversation.

## Install

```sh
deno add jsr:@yaks/memory
# or: npx jsr add @yaks/memory
```

## Use

```ts
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { line, memoryDoc, saved, words } from '@yaks/memory'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

// `created`, which a recall orders by, is @yaks/provenance's.
let vocab = loadVocab([docDoc, memoryDoc, provenanceDoc])
let g = graph({ vocab, storage: ram(vocab) })

await g.apply(saved({
  eid: '$memory',
  said: 'use grams, never cups',
  about: 'recipes',
  context: 'looking at the recipe app',
}))

let [found] = await g.read(line({ limit: 8, said: 'grams' }))
equal(words(found), 'use grams, never cups')
```

For persistent storage, replace `ram` with a database adapter. Search words in a
query need [@yaks/fts](../fts/README.md) on a SQL adapter.

## The component

A memory is a mark on the entity holding the words: a session entry, a comment,
a doc. Nothing here edits them:

```json
{
  "entity": { "eid": "e1" },
  "entry": { "session": "s1", "seq": 12 },
  "content": { "body": "use grams, never cups" },
  "memory": { "context": "the recipe app", "at": "…", "by": "a1", "via": "s1" }
}
```

Words the graph holds nowhere yet (said in a chat, say) get a doc of their own,
whose `doc.body` is the sentence verbatim. `words(bundle)` reads the words from
whichever component holds them, so a memory renders and is found the same way
whatever it marks. `memory` holds the rest:

- `space` — the space the statement belongs to. Deleting the space deletes its
  memories. Space membership and read access require application access
  controls; this schema alone does not enforce them.
- `scope` — an optional project reference; the memory survives project deletion.
- `last_confirmed_at` — a stamped timestamp for the latest confirmation.
- `at`, `by`, `via` — who marked the words, when, and through what. They make
  `memory` a mark in @yaks/graph's sense: stamped the first time the component
  is written, and left alone after. Nothing needs approving.
- `feedback{by}` — a separate component marking a correction and, when known,
  the entity identifying the person who supplied it.
- `miss{entry, needed, across, told, kind}` — worn beside `feedback` on the
  entity recording a correction: the agent's `entry` that erred, the entity that
  held the fact it lacked (`needed`, absent when nothing did), the compaction,
  clear, fork or spawn between them (`across`), and whether the person
  `restated` it or `pointed` at the graph (`told`, absent when an agent found
  it), and which known error it was (`kind`: `reserve`, keeping back budget the
  person said to spend; `offer`, ending on "Want me to…?"; `directive`, posting
  their remark as a directive; absent when it was none of them). A miss is a
  case [@yaks/trial](../trial/README.md) scores context on.
- `about` — the app it was about, by slug, when it was about one.
- `context` — the line or two needed to understand the words. Never a
  restatement of them.

Who said the words, and when, is the entity's own `created{at, by}`. A mark says
what happened to an entity, never what it is: a comment marked as a memory is
still a comment, and only a doc that is nothing but a memory is shown as one
(@yaks/vocab `kindOrder`).

## Beliefs

A memory is what happened; a belief is what was built from it. A belief is a
builder's output ([@yaks/builders](../builders/README.md)): `doc{title, body}`
says it, `built` names the build that made it, `cites` edges name the memories
or beliefs it was built from, and `belief` says where it stands:

- `about` — its subject: a topic, a project, a package, a component (`_comp`) or
  a design.
- `scope` — the project it holds for; absent for a principle that holds
  everywhere.

Nobody edits a belief. A wrong one is fixed in the builder that made it, and the
builder makes it again.

A topic, the subject most beliefs are about, is
[@yaks/topic](../topic/README.md)'s, with the tools that find and make one.

```ts
import { loadVocab } from '@yaks/vocab'
import { memoryDoc } from '@yaks/memory'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, memoryDoc])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 'baking' }, doc: { title: 'Baking' } },
  {
    entity: { eid: 'b1' },
    doc: { title: 'Weigh ingredients', body: 'Recipes are written in grams.' },
    belief: { about: 'baking' },
  },
])

let [belief] = await g.read('.belief.about=baking ?doc')
equal(belief.entity.eid, 'b1')
```

## Writing

`marked()` returns the bundles that mark an entity already holding the words:
`memory` and, for a correction, `feedback`, nothing about the words. `saved()`
returns the bundles for words the graph holds nowhere: a doc whose body is
`said` trimmed, marked the same way. Both keep `context` as at most `LINES`
(two) trimmed, non-blank lines. Pass the result to `g.apply()`.

```ts
import { marked, saved } from '@yaks/memory'
import { equal, throws } from '@yaks/testing'

equal(marked({ eid: 'c1', feedback: true, context: ' one\n\n two\nthree' }), [{
  entity: { eid: 'c1' },
  memory: { context: 'one\ntwo' },
  feedback: {},
}])
equal(saved({ eid: 'm1', said: '  use grams  ' })[0].doc, { body: 'use grams' })
await throws(() => saved({ eid: 'm2', said: ' ' }), 'said')
```

## Reading

`line()` builds the [query](../query/README.md#query-model) that finds memories.
With `said`, it adds search terms as a filter; without `near` or `eids`, the
newest words come first (descending `created.at`). Every component comes back,
since the words may be a doc's body or an entry's content. Search terms do not
request BM25 ranking. A `near` query requires a configured embedding index. A
memory carrying [@yaks/kernel](../kernel/README.md)'s `quarantined` is never in
the line, so no recall, passage or ranking returns one.

Ranking by meaning is the host's: `host.meaning`
([@yaks/host](../host/README.md)) takes words and a filter line and answers the
entities nearest them in meaning among what the line admits, closest first.
`ordered(ids, bundles)` puts what a store returned into that order.

```ts
import { heard, ordered, terms } from '@yaks/memory'
import { equal } from '@yaks/testing'

equal(terms('grams, never "cups"!'), 'grams never cups')

let held = [
  { entity: { eid: 'm1' }, doc: { body: 'use grams' } },
  { entity: { eid: 'm2' }, content: { body: 'commit often' } },
]
equal(ordered(['m2', 'm1', 'gone'], held).map((b) => heard(b).said), [
  'commit often',
  'use grams',
])
```

## The passage

`passage({ name, space }, memories)` builds the passage. Pass `Memory` records
in the order wanted; `heard(bundle)` makes one from a read. Each statement is
quoted in full with its context below. It includes at most `LAST` (8) records
and aims for `BYTES` (2048) UTF-8 bytes of record text. The first record is
always included even if oversized, and the heading and the notice of omitted
records are additional bytes, so this is not a strict bound on output. The
notice names `memory_recall`, so the application should expose that tool.

```ts
import { passage } from '@yaks/memory'
import { match } from '@yaks/testing'

let text = passage({ name: 'Ada', space: 'the recipe box' }, [{
  eid: 'm1',
  said: 'use grams, never cups',
  context: 'looking at a recipe',
  about: 'recipes',
  by: 'Ada',
  at: '2026-01-02T00:00:00Z',
}])
match(text, /## What Ada has said/)
match(text, /"use grams, never cups"\n  about the recipes app/)
```

## Quoting what an entity cites

Work that comes from a memory points at it with a `cites`
[edge](../edge/README.md). `quotes(g, eids)` returns, for each of those entities
that cites one, the words whole with who said them, when and where, the context,
and what they answered. A person's transcript entry counts without a `memory`
mark. `quoted(g, ids)` renders the memories named; `citedBy(g, eids)` and
`answersOf(g, eids)` return the bundles.

```ts
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { memoryDoc, quoted, quotes, saved } from '@yaks/memory'
import { ram } from '@yaks/ram'
import { equal, match } from '@yaks/testing'

let ref = { type: 'string', ref: 'entity', death: 'cascade' } as const
let vocab = loadVocab([docDoc, memoryDoc, {
  $defs: {
    edge: {
      component: true,
      type: 'object',
      properties: { from: ref, to: ref },
    },
    cites: { component: true, type: 'object', properties: {} },
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  ...saved({ eid: 'm1', said: 'drop the goals page' }),
  { entity: { eid: 't1' }, doc: { title: 'Remove the Goals page' } },
  { entity: { eid: 'l1' }, edge: { from: 't1', to: 'm1' }, cites: {} },
])

let handed = await quotes(g, ['t1'])
match(handed.get('t1'), /> drop the goals page/)
equal(await quoted(g, ['m1']), handed.get('t1'))
```

## The tools

`vocab.json` declares seven tools, and `@yaks/memory/tools` exports the `runs()`
factory that implements them (`yak memory save`, `yak memory recall`, and the
rest the same way, and each over `/mcp`):

```sh
yak memory save 'always commit your changes' --scope P-1 --feedback jeff
yak memory save --on C-38041 --context 'on the persona gates'
yak memory recall 'commit'
yak memory recall --near T-37666
yak memory source 'always commit your changes' --by jeff
yak memory around '#c625160bfa' -B 5 -A 2
yak memory target C-38041
yak memory thread C-38041
yak memory session '#c625160bfa'
```

`memory save` marks the words where the graph holds them: the entity `on` names,
or, given `said` and a `feedback` naming who said them, the earliest entity that
person wrote whose text holds those words verbatim. The same words in anybody
else's text are a quote, so words it cannot place become a new doc. Passing `id`
patches an existing memory instead, leaving alone whatever the call did not
mention. Replacing the words requires `was` — the token `memory recall` returns
beside them, which the graph's own precondition check reads — so a memory
another writer changed since you read it is rejected as a whole rather than
overwritten; the words of anything a memory marks (a comment, an entry, a task)
are what happened there and are never replaced.

`memory recall` returns complete memories, not excerpts. `said` says what the
memory is about. Where the host ranks by meaning (`host.meaning`), the memories
nearest it come first, among those the recall's space, `scope` and `feedback`
admit, whether or not they share a word with it. Where it does not, or it names
none yet (a memory saved a moment ago), `said` becomes search terms the memory
must all contain, newest first. A ranking that fails is reported to
`host.report` and the words select instead. `near` names an existing entity to
rank by its meaning, and `said` then selects by its words. With neither, the
newest come first.

`memory source` answers where a person said words: the earliest entity they
wrote holding them verbatim, the same entity a save given `said` and `feedback`
marks, or a refusal where there is none. A model finding the source of a quote
marks it with `on`, and never makes a doc for words it could not place.

The other four read around a memory, the way `grep -C` reads around a line, for
a model building beliefs from memories. Each takes any entity and answers
bundles, each whole:

| Tool             | Answers                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `memory_around`  | the transcript around an entry or a received item taken into one entry: `before` ahead, the entry, `after` behind (default 3 each) |
| `memory_target`  | what it is aimed at: the entity each of its components' `target` names (a comment's, a letter's)                                   |
| `memory_thread`  | what its comments are about, past every reply, then every comment below that, oldest first                                         |
| `memory_session` | the session it was written in, then what that session worked on (`worked` edges) or claims                                         |

They know other packages' components (`entry`, `intake`, `comment`, `worked`,
`claim`) only by the names their queries speak and the rows those answer.

```ts
import { loadVocab, type PropSchema } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { heard, memoryDoc } from '@yaks/memory'
import { runs } from '@yaks/memory/tools'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { ram } from '@yaks/ram'
import { equal, match } from '@yaks/testing'

let comp = (properties: Record<string, PropSchema> = {}): PropSchema => ({
  component: true,
  type: 'object',
  properties,
})
let vocab = loadVocab([docDoc, memoryDoc, provenanceDoc, {
  $defs: {
    entry: comp({
      session: { type: 'string', ref: 'entity', death: 'cascade' },
      seq: { type: 'number' },
    }),
    content: comp({ body: { type: 'string' } }),
    ask: comp(),
  },
}])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([
  { entity: { eid: 's1' }, doc: { title: 'A session' } },
  {
    entity: { eid: 'e1' },
    entry: { session: 's1', seq: 1 },
    content: { body: 'use grams, never cups' },
  },
])

let tools = runs()
let call = (args: Record<string, unknown>) => ({
  entity: { eid: 'c1' },
  call: { args },
})

await g.apply(await tools.memory_save!(call({ on: 'e1' }), g))
let [back] = await tools.memory_recall!(call({ said: 'grams' }), g)
equal(heard(back).said, 'use grams, never cups')

let [around] = await tools.memory_around!(call({ id: 'e1' }), g)
match(around, { content: { body: /use grams, never cups/ } })
```

`@yaks/memory/listed-vocab` and `@yaks/memory/listed-tools` declare and run
`memory_save` and `memory_recall` as a connector directory still lists them,
over a `Reach` the host lends. They go at the next listing.

## Citing what work quotes

With `{"use": "@yaks/memory", "with": {"cites": true}}`, the effect
`words_cited` reads each task, commit and comment on a task as it is written.
Where the text names the config's `person` and quotes them, it writes a `cites`
edge from the task or commit to the entry, comment or memory holding those exact
words. A comment cites for its task. A quote under six words counts only within
two days of being said, since a short label is often quoted from somewhere else.
`quotedIn(text)` lists what a text quotes, and `citing(g, row, person)` returns
the edges a row owes.

## Exports

| import                 | has                                                                                                                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/memory`         | `memoryDoc`, `marked`, `saved`, `clamped`, `words`, `terms`, `line`, `heard`, `ordered`, `passage`, `quotes`, `quoted`, `quoting`, `citedBy`, `answersOf` and their types and constants |
| `@yaks/memory/vocab`   | `memoryDoc` and its `docs` array for schema loaders                                                                                                                                     |
| `@yaks/memory/tools`   | `runs(host, options)`, the tool implementations                                                                                                                                         |
| `@yaks/memory/earlier` | `earlier`, `bearing`, `ownWords` (below)                                                                                                                                                |
| `@yaks/memory/graph`   | `reply(host)` and `preload(host)` (below)                                                                                                                                               |
| `@yaks/memory/effects` | `effects(host)`, the code behind `words_cited`, and `citing` (above)                                                                                                                    |
| `@yaks/memory/views`   | `inspectViews()`, how [@yaks/inspect](../inspect/README.md) draws a belief                                                                                                              |
| `@yaks/memory/inspect` | the inspector components themselves                                                                                                                                                     |

A belief's page says what it says, what it is about and where it holds, then
each memory it cites: the words verbatim with who said them, when and where, the
context line, and the conversation around them. In a topic's list
([@yaks/topic](../topic/README.md)) a belief reads as what it states and where
it holds.

## Earlier words beside a prompt

`@yaks/memory/earlier` offers `earlier(graph, options)`: a bounded read of
strictly earlier person-authored transcript inputs, comments the person wrote
and comments explicitly attributing a verbatim quotation to that person, and of
the memories, answered decisions and designs nearest the prompt in meaning,
nearest first, at least `FLOOR` similar. It returns at most three quotations, a
line each with its source id and date, cut at 280 characters with a closing `…`,
and at most four memories, decisions and designs by id and title (a decision
with its choice, a design with its verdict or `proposed`). A design is offered
proposed, approved or declined. A quarantined row is not offered, nor one
already quoted; a memory kept on an untitled entry shows its words. Agent prose
outside a quotation is not returned, and duplicate quotations are shown once.

A person the graph has no name for has no attributed quotations, only their own
inputs. `held` names what the agent answering already has in front of it (its
session's lines since a checkpoint), and none of it is quoted. With `wait`, a
recall slower than that many milliseconds answers nothing.

```ts
import { ownWords } from '@yaks/memory/earlier'
import { equal } from '@yaks/testing'
const words = ownWords(
  {
    entity: { eid: 'source' },
    comment: { target: 'discussion' },
    doc: { body: 'Ada, 2026-01-01, verbatim: "keep files immutable"' },
    created: { at: '2026-01-02T00:00:00Z' },
  },
  'ada',
  'Ada',
)
equal(words[0].words, 'keep files immutable')
```

Each search is among a filter line that is the same at every prompt, so a
read-only store holds the ids it admits; what was written after the cutoff is
ranked too and left out once read. The graph facet's `preload` reads those ids
as a read worker starts, before its first prompt, and follows them after.

The caller supplies the person's id, the prompt words and its cutoff instant.
Full-text search supplies lexical candidates when meaning search has no
candidates; the optional host `meaning` function supplies semantic candidates.
The selector verifies authorship and cutoff again after reading the candidates.
No model composes an answer, no recall event is written, and no historical
quotation becomes an instruction. The similarity floor is calibrated for
Granite's 30M English embedding space; other embedding spaces need their own
measurement.

## Earlier words beside a write

A prompt recalls by the person's message. What an agent then does about it is
often nearer to something they said before than the message was, so a write is
answered with it too. As a plugin, `@yaks/memory/graph` exports `reply(host)`:
what a direct tool call's answer carries beside the tool's own
([@yaks/tools](../tools/README.md) `Reply`), next to the neighbours
@yaks/embedding answers with. For each entity the call's write made, up to
three, it answers `bearing(graph, options)`:

- the configured person's nearest earlier words, three at most, each at least
  `SAID` similar to the entity's title and words;
- the nearest answered decisions and designs, two at most, each at least `FLOOR`
  similar.

Each is a `hit` naming under `said` the entity it bears on and under `by` the
person, so a model reads
`Ada earlier, on T-12: C-7 · comment on T-3 (meaning) —
2026-01-03 "test with the other number"`.
What the calling session wrote or was told since its latest compaction is left
out, since it holds that already, and the person's own writes are answered with
nothing. The recall waits a second and then answers nothing; it never fails or
holds the write. A host with no configured person or no meaning index answers
nothing.

Both floors belong to the embedder's space and were measured on yak.sh's model
(the constants say how). `yak trial score --arrive said` replays this over the
cases a graph holds ([@yaks/trial](../trial/README.md)).

## Compatibility

Pure TypeScript. It imports no platform API — no `Deno`, no Node built-in, no
DOM global beyond `TextEncoder` — and type-checks under
`lib: ["dom", "es2023"]`, so it runs unchanged in a **browser**, on **Deno**,
and on **Node** (via JSR / npm). The library depends on sibling schema and graph
libraries. The optional `./tools` implementations additionally require the
configured graph and, for search queries, the appropriate search extensions.

## License

Apache-2.0
