# @yaks/memory

Marks what a person said, in their own words, where the graph already holds it,
reads it back at the start of the next conversation, and reads around it. It
also declares what is built from those words: `belief`, a conclusion a builder
drew from memories about a subject, often a topic
([@yaks/topic](../topic/README.md)). This package supplies the components, the
write and read helpers, and seven tools; storage and optional semantic ranking
come from elsewhere.

An entity is a record identified by `entity.eid`. A bundle is a JSON object
containing that identifier and the entity's named components, such as `doc` and
`memory`. The graph and its storage adapter persist these objects; this package
constructs writes, queries and display text.

## Install

```sh
deno add jsr:@yaks/memory
# or: npx jsr add @yaks/memory
```

## Use

```ts
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { memoryDoc, saved } from '@yaks/memory'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'

const vocab = loadVocab([docDoc, memoryDoc])
const g = graph({ vocab, storage: ram(vocab) })

await g.apply(saved({
  eid: crypto.randomUUID(),
  said: 'use grams, never cups',
  about: 'recipes',
  context: 'looking at the recipe app',
}))

console.log(await g.read('.memory ?doc'))
// For persistent storage, replace ram with a database adapter. For full-text
// queries, configure @yaks/fts on a compatible SQL adapter.
```

## The component

A memory is a mark on the entity holding the words: a session entry, a comment,
a doc. The words are that entity's own text, and nothing here edits them:

```json
{
  "entity": { "eid": "e1" },
  "entry": { "session": "s1", "seq": 12 },
  "content": { "body": "use grams, never cups" },
  "memory": { "context": "the recipe app", "at": "…", "by": "a1", "via": "s1" }
}
```

Words the graph holds nowhere yet (said in a chat, say) get a doc of their own,
whose `doc.body` is the sentence verbatim; on yaks.app that is most of them.
`words(bundle)` reads the words from whichever component holds them, a doc's
body, else a transcript entry's content, else a doc's title (a task filed as one
line), so a memory renders and is found the same way whatever it marks. `memory`
holds the rest:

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
  case [@yaks/trial](../trial) scores context on.
- `about` — the app it was about, by slug, when it was about one.
- `context` — the line or two needed to understand the words. Never a
  restatement of them.

Who said the words, and when, is the entity's own `created{at, by}`. A mark says
what happened to an entity, never what it is: a comment marked as a memory is
still a comment, and only a doc that is nothing but a memory is shown as one
(@yaks/vocab `kindOrder`).

## Beliefs

A memory is what happened; a belief is what was built from it. A belief is a
builder's output ([@yaks/builders](../builders)): `doc{title, body}` says it,
`built` names the build that made it, `cites` edges name the memories or beliefs
it was built from, and `belief` says where it stands:

- `about` — its subject: a topic, a project, a package, a component (`_comp`) or
  a design.
- `scope` — the project it holds for; absent for a principle that holds
  everywhere.

Nobody edits a belief. A wrong one is fixed in the builder that made it, and the
builder makes it again.

A topic, the subject most beliefs are about, is
[@yaks/topic](../topic/README.md)'s, with the tools that find and make one.

## Writing

`marked()` returns the bundle that marks an entity already holding the words:
`memory` and, for a correction, `feedback`, nothing about the words. `saved()`
returns the bundle for words the graph holds nowhere: a doc whose body is `said`
trimmed, marked the same way; it rejects an empty `said`. Both keep context as
at most `LINES` (two) trimmed, non-blank lines. The caller passes the list to
`g.apply()`.

## Reading

`line()` builds the query string that finds memories, in the filter grammar
understood by yaks storage adapters. With `said`, it adds search terms as a
filter; without `near` or explicit ids, the newest words come first (descending
`created.at`). Every component comes back, since the words may be a doc's body
or an entry's content. Search terms do not request BM25 ranking. A `.near` query
requires a configured embedding index. A memory carrying a `quarantined` stamp
(@yaks/kernel) is never in the line, so no recall, passage or ranking returns
one.

Ranking by meaning is the host's: `host.meaning` ([@yaks/host](../host)) takes
words and a filter line and answers the entities nearest them in meaning among
what the line admits, closest first. `ordered(ids, bundles)` puts what a store
returned into that order. Nothing here knows how the ranking is done: on the box
it is [@yaks/embedding](https://jsr.io/@yaks/embedding)'s graph facet, and on
yaks.app it is the store's own vectors, embedded by Workers AI.

## The passage

`passage({ name, space }, memories)` builds the text an agent is given at the
start of a conversation. Pass `Memory` records in the desired order; use
`heard(bundle)` to convert graph results. Each statement is quoted in full with
its context below. The helper includes at most `LAST` (8) records and targets
`BYTES` (2048) UTF-8 bytes of record text. The first record is always included
even if oversized, and the heading and omitted-results notice are additional
bytes. This is not a strict total-output bound. If records are omitted, a notice
names `memory_recall`, so the application should expose that tool.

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

| Tool             | Answers                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `memory_around`  | the transcript entries around an entry: `before` ahead, the entry, `after` behind (default 3 each) |
| `memory_target`  | what it is aimed at: the entity each of its components' `target` names (a comment's, a letter's)   |
| `memory_thread`  | what its comments are about, past every reply, then every comment below that, oldest first         |
| `memory_session` | the session it was written in, then what that session worked on (`worked` edges) or claims         |

They know other packages' components (`entry`, `comment`, `worked`, `claim`)
only by the names their queries speak and the rows those answer.

## Exports

The root exports `memoryDoc`, `marked`, `saved`, `clamped`, `words`, `terms`,
`line`, `heard`, `ordered`, `passage`, the `Marking`, `Saving`, `Asked`,
`Memory`, and `Ranker` types, and constants `MEMORY`, `FEEDBACK`, `LINES`,
`EMPTY`, `LAST` and `BYTES`. `clamped` performs context-line trimming; `terms`
turns words into search terms the query grammar cannot misread; `EMPTY` is the
empty-statement error message. `@yaks/memory/vocab` exports `memoryDoc` and its
`docs` array for schema loaders; `@yaks/memory/tools` supplies the tool
implementations described above. `@yaks/memory/views` exports the asynchronous
`inspectViews()` accessor, how the inspector (@yaks/inspect) draws a belief: it
says what it says, what it is about and where it holds, then each memory it
cites, the words verbatim with who said them, when and where, the context line,
and the conversation around them (as @yaks/session draws it). In a topic's lists
(`Topic.List.Tile`, [@yaks/topic](../topic/README.md)'s page) a belief reads as
what it states and where it holds. `@yaks/memory/inspect` exports the inspector
components directly.

## Compatibility

Pure TypeScript. It imports no platform API — no `Deno`, no Node built-in, no
DOM global beyond `TextEncoder` — and type-checks under
`lib: ["dom", "es2023"]`, so it runs unchanged in a **browser**, on **Deno**,
and on **Node** (via JSR / npm). The library depends on sibling schema and graph
libraries. The optional `./tools` implementations additionally require the
configured graph and, for search queries, the appropriate search extensions.

## License

Apache-2.0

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

Both floors belong to the embedder's space and were measured on the box's model
(the constants say how). `yak trial score --arrive said` replays this door over
the cases a graph holds (@yaks/trial).
