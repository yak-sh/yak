# @yaks/context

Instruction text and large tool results, kept as they were for graph
transcripts. This package constructs prompt entries and hashes source text; the
caller decides which sources are trusted enough to include in a model request,
and persists those entries. It also gives a model a short view of a tool result
too large to send.

- A **snapshot** (`Snapshot`) is one text as it was read:
  `{ body, source,
  revision }`, where `revision` is the SHA-256 of `body`.
- A **prompt entry** is the [bundle](../graph/README.md#data-model) that puts a
  snapshot's text into a session's transcript, as `entry`, `prompt` and
  `content` components.
- An **output view** is the text a model is sent for one tool result: the result
  itself while it is within the limit, a summary of it beyond that.

## Snapshot and prompt entry

`snapshot(body, source)` hashes one text. `promptEntry` returns a prompt entry
and does not persist it:

```ts
import { promptEntry, snapshot } from '@yaks/context'
import { equal } from '@yaks/testing'

let source = await snapshot('Answer in English.', 'application:instructions')
let entry = promptEntry(
  'session-1',
  1,
  source.body,
  source.source,
  'shared',
  source.revision,
)
equal(entry.entry, { session: 'session-1', seq: 1 })
equal(entry.content, { body: 'Answer in English.' })
equal(entry.prompt, {
  scope: 'shared',
  source: 'application:instructions',
  revision: source.revision,
})
```

To persist one, compose the [session](../session/README.md) vocabulary, which
declares `entry` and `content`, and optionally [@yaks/blob](../blob/README.md)
for content-addressed storage of the text. The session must exist, and the
caller allocates `seq` to preserve transcript order. The calling program decides
when to load sources and when to admit their snapshots. `revision` hashes one
text, not an entire provider request, and does not imply provider cache
validity.

Keeping a prompt entry unchanged is a convention, not a graph write guard: a
caller with graph write access can still edit historical entries.

## Instruction files

`instructionFiles(cwd, home?)` from `@yaks/context/host` reads
`~/.agents/AGENTS.md` first, followed by `AGENTS.md` files from the filesystem
root down to `cwd`, and returns a snapshot of each. It resolves symlinks,
deduplicates real paths, skips missing files, and propagates other read errors.
Each `source` is the file's real path; a generated file's header is not resolved
back into the graph.

```ts
import { instructionFiles } from '@yaks/context/host'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir()
await Deno.writeTextFile(dir + '/AGENTS.md', 'Use tabs.')
let found = await instructionFiles(dir, dir)
equal(
  found.filter((s) => s.body == 'Use tabs.').map((s) => s.source),
  [await Deno.realPath(dir + '/AGENTS.md')],
)
await Deno.remove(dir, { recursive: true })
```

This module uses Deno filesystem APIs and is POSIX-oriented. The rest of the
package has no filesystem dependency.

## Large tool results

`outputView(graph, resultEntry, limit = OUTPUT_LIMIT)` produces the output view
of a stored tool result. Results within the limit (16,384 by default) are
unchanged. Larger results get a JSON summary with its id, byte size, shape,
preview, revision and inspection instructions. The limit counts UTF-8 bytes.
Plain text is cut sooner, past 12,000 bytes (`TEXT_LIMIT`), to about 4,000
characters: its start, its end and the numbered lines between that report a
failure, under a line naming the kept copy. An answer that has both words and
rows (`result{value: {result: [...]}}`) is shown as its words, cut to the same
length, and its kept copy is the rows. A host that supplies `keep` words its
own. User messages and admitted instructions are not shortened.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { contextDoc, outputView } from '@yaks/context'
import { equal } from '@yaks/testing'

let vocab = loadVocab([contextDoc])
let g = graph({ vocab, storage: ram(vocab) })
let result = (body: string) => ({
  entity: { eid: crypto.randomUUID() },
  content: { body },
})
equal(await outputView(g, result('3 rows'), 512), '3 rows')

let large = JSON.stringify({ rows: Array(100).fill({ title: 'Dune' }) })
let view = JSON.parse(await outputView(g, result(large), 512))
equal([view.bytes, view.shape.rows], [large.length, 100])
let [kept] = await g.read('.context_output')
equal(kept.entity.eid, view.id)
equal(kept.context_output, {
  source: (kept.context_output as { source: string }).source,
  revision: view.revision,
  body: large,
})
```

The full original entry remains available to the UI. A `context_output` row
stores a revisioned copy, using the existing blob-backed body property.
Structured answers retain their full data and accompanying content; JSON text is
parsed for shape inspection, while ordinary prose stays text. A multi-user host
supplies `outputView`'s optional `keep` callback to scope snapshots to the
reader. Identical text is deduplicated by `@yaks/blob`; editing the original
entry does not alter the copy. Its source is the original entry EID. These rows
are data, not instructions or transcript entries, and do not wake sessions. A
fork uses the same snapshot address for inherited results. The session package
accepts an optional `resultText` projection callback; it does not depend on the
context package.

The harness applies this projection to every tool, including third-party MCP
servers, and supplies `result_query` and value-inspection tools even for custom
tool sets. `agent({ outputLimit })` configures the per-result byte limit
(integer at least 512). There is no aggregate request budget yet: many
individually small results can still produce a large request. Previously sent
provider context is not retroactively removed. Snapshot generation hashes and
reads the full text; it bounds model input, not storage I/O or memory use.
Changing policy changes future model-facing projections, not stored transcript
history.

Snapshots are regular graph data with the same access policy as other entities.
They are not a security boundary against callers with graph write access.
Passing the advertised revision to an inspection tool detects a modified value
rather than silently reading its replacement. Automatic snapshot garbage
collection is not implemented.

## Summaries and jq

`@yaks/context/result` is the summary format and the jq reader behind
`result_query`, usable without a graph. `resultSummary(id, value)` describes a
value too large to send; `jqOver(filter, value)` runs a jq filter over it and
returns the outputs. A failed filter throws with a correction to retry.

A filter runs on the caller's thread, so its work is bounded by a step limit.
Compiling and searching a regex count against that limit
(`patches/@gabrielbryk__jq-ts@1.8.0.patch`): a wide repeat such as `.{0,300}`
over a long string costs hundreds of instructions per character. A filter past
the limit is refused with a cheaper way to search.

```ts
import { jqOver, resultSummary } from '@yaks/context/result'
import { equal } from '@yaks/testing'

let value = { rows: [{ title: 'Dune' }, { title: 'Emma' }] }
let summary = resultSummary('r1', value)
equal([summary.shape.rows, summary.shape.path], [2, '.rows'])
equal(jqOver('.rows[].title', value), ['Dune', 'Emma'])
```

## Exports

| Import                 | What it offers                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/context`        | `contextDoc`, `snapshot`, `promptEntry`, `outputView`, `outputValue`, `OUTPUT_LIMIT`, the `Snapshot` and `SourceResolver` types |
| `@yaks/context/host`   | `instructionFiles`                                                                                                              |
| `@yaks/context/result` | `resultSummary`, `resultBytes`, `jqOver`, `jqRegex`, `RESULT_LIMIT`, `RESULT_MAX`, `RESULT_SCHEMA`                              |
| `@yaks/context/vocab`  | the component document and its `docs` list, without filesystem code                                                             |

### Kept results and pending calls

`@yaks/context/kept-result` stores a complete answer with `keepResult` and reads
it with `readResult` in the graph that retained it. A multi-user host supplies
the reader and chooses the graph. `@yaks/context/result-query` applies a jq
filter to the kept answer after checking that reader. A public reader cannot
distinguish another reader's result from a missing result.

`@yaks/context/result-scope` (`resultStore`) finds which graph a caller's result
is in: the space, public app or public catalogue of the call that kept it. The
host lends the caller's admission and its call to that graph.

The `./tools` facet defines the implementations for `result_query` and
`result_wait`, with arguments declared by `./result-tools-vocab`. The host
supplies the scope-aware query and wait operations.
