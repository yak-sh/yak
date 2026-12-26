# @yaks/embedding

Maintains text vectors for graph entities and ranks entities by vector
similarity, in SQLite. It embeds text in the background, answers
`.near=<entity>` queries from the stored vectors without making network requests
during compilation, searches by the meaning of words, and tells whoever just
wrote an entity what the graph already holds that is like it.

- An **embedder** turns a text into a `Float32Array` under a model name
  (`Embedder`). That array is the text's **vector**.
- A **sweep** brings the stored vectors up to date with the text entities hold
  (`sweep()`).
- The **neighbours** of an entity are the entities whose vectors are closest to
  its vector. `.near=<entity>` selects them.
- A **meaning search** ranks the stored vectors against the vector of some words
  (`meaning()`).

The graph's terms ([bundle](../graph/README.md#data-model), plugin) and the
[host](../host/README.md) that loads plugins are defined in their packages.

## Install

```sh
deno add jsr:@yaks/embedding
# or: npx jsr add @yaks/embedding
```

## Use

Here `db` is @yaks/sql's synchronous `Statements` capability, which runs a
statement with `query(statement)`, over an in-memory database holding two books.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import {
  fields,
  hashEmbedder,
  meaning,
  schema,
  semantic,
  sweep,
} from '@yaks/embedding'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title, price: { type: 'number' } } }
let vocab = loadVocab([{ $defs: { book } }])
let driver = open(':memory:')
let db = statements(driver)
for (let statement of storage(driver, vocab).ddl()) db.query(statement)
graph({ storage: storage(driver, vocab), vocab }).apply([
  { entity: { eid: 'book-1' }, book: { title: 'The Hobbit', price: 12 } },
  { entity: { eid: 'book-2' }, book: { title: 'The Silmarillion', price: 18 } },
])

let text = fields(vocab)
for (let statement of schema()) db.query(statement)

let embedder = hashEmbedder()
await sweep(db, text, embedder)

let near = semantic(db, embedder)
let store = storage(driver, vocab, { extend: [near] })
let rows = store.read('.near=book-1&.order=similar .book.price<20')
equal(rows.map((b) => b.entity.eid), ['book-2'])
let [ranked] = near.rank(rows) // adds rank: { score } to matching bundles
equal(typeof (ranked.rank as { score: number }).score, 'number')

let [hit] = await meaning(db, text, embedder, 'hobbit')
equal([hit.entity, hit.excerpt], ['book-1', 'The Hobbit'])
```

`hashEmbedder()` is deterministic and needs no network. It measures hashed word
counts, not semantic meaning; use a model-backed embedder for semantic search.
Call `sweep()` after text changes or schedule it through the plugin below.

`meaning()` embeds new search words and ranks the stored vectors. Each excerpt
comes from the configured text that made the vector, including resolved text for
a property stored by address. An excerpt has no match markers: a semantic hit
need not contain any search word. It returns at most 20 hits by default;
`limit`, `floor` and an optional candidate `screen` can narrow them. The screen
is asked for once the words are embedded (@yaks/sql `Screen`), so a store's
`screen(query)` names the archetypes the search then reads.

## As a plugin

The plugin configuration names a provider and a model, the way a session names
what serves it, and the text fields:

```json
{
  "plugins": [
    "@yaks/doc",
    "@yaks/model",
    {
      "use": "@yaks/embedding",
      "with": {
        "embedder": {
          "provider": "ollama",
          "model": "granite-embedding-30m-english"
        },
        "text": ["doc.title"],
        "neighbours": 8,
        "after": 3000
      }
    }
  ]
}
```

A provider reached over HTTP is a row in the graph ([@yaks/model](../model)):
`provider{name, base, api}` says where it answers and which API it speaks
(`ollama`, or `openai` for an OpenAI-compatible server), and a `serves` edge
from it to the `model` row says what it calls that model (`serves.name`). So
choosing another model, or another server, is a write, never a release:

```json
[
  {
    "entity": { "eid": "$ollama" },
    "provider": {
      "name": "ollama",
      "base": "https://ollama.example",
      "api": "ollama"
    }
  },
  {
    "entity": { "eid": "$granite" },
    "model": { "name": "granite-embedding-30m-english" }
  },
  {
    "entity": { "eid": "$serves" },
    "edge": { "from": "$ollama", "to": "$granite" },
    "serves": { "name": "granite-embedding:30m" }
  }
]
```

The vector space is the model's own name (`granite-embedding-30m-english`), and
its width where `dim` cuts it (`qwen3-embedding-0.6b#256`), whoever serves it:
the same model moved to another provider keeps its vectors. A provider that
wants a token is given one beside it, `"key": { "secret": "NAME" }`. Workers AI
outside a Worker is such a row as well: `api: "openai"`, its base
`https://api.cloudflare.com/client/v4/accounts/<account>/ai`, and a token for
`key`. A provider that runs in this process needs no row: `hash`, the offline
embedder below, or one another plugin lends the host by name (@yaks/host
`embedders`), such as `model2vec` from @yaks/model2vec. This package imports no
embedder provider.

`@yaks/embedding/graph` creates the vector tables through the host's SQL driver.
Its `extend()` export registers the `.near` compiler; its `meaning()` factory is
the host's `meaning` (@yaks/host), which resolves the current embedder on each
search, so a key arriving later is used without rebuilding the host, and ranks
among what a `within` filter line admits, compiled by the storage's `screen`.
Its `embed` answers the words' vector: a caller with several searches of the
same words embeds them once and passes each the `vector`, as a recall does
([@yaks/memory](../memory)). `@yaks/embedding/service` is the plugin's service,
held by one process per graph: it sweeps the queue, takes the next batch at once
while work is left, and looks again after `after` once the queue is empty. The
graph write does not await embedding. The service stops when its signal aborts,
and a pass the host ended leaves its work queued. A pass that fails reports to
the host's `report`, when `drained` and `failed` (below) say to, tagged
`{ package: '@yaks/embedding', step: 'embedding pass' }`.

Options:

| Option       | Meaning                                                                                |
| ------------ | -------------------------------------------------------------------------------------- |
| `embedder`   | `{ provider, model?, dim?, key?, chars? }`: `hash`, a lent embedder, or a provider row |
| `text`       | Selected `component.property` names; defaults to the properties marked `search: true`  |
| `neighbours` | Maximum `.near` results, default 8                                                     |
| `floor`      | Minimum similarity for `.near`, default 0                                              |
| `after`      | How long an empty queue waits before the next look, in milliseconds, default 3000      |
| `batch`      | Queued entities one sweep takes, default 64                                            |
| `reply`      | Whether a call that made something is answered with its neighbours, default true       |
| `sleeper`    | The drains a sleeping host lends, started by each committed write                      |
| `image`      | The private image index a host lends to a read that may use it                         |

The `batch` option bounds one sweep; it does not mean a graph transaction.

Neighbours are read with no reader's scope, so a store whose readers see
different rows sets `reply: false`. `sleeper` and `image` are values a host
passes when it binds the plugin, not JSON a config holds.

Missing embedder configuration, a missing configured key, or a provider or model
row not written yet does not prevent startup. `vector_check` reports what is
missing, and the service keeps looking until it arrives, reading the rows again
on every pass. Invalid `text` names are also reported.

The CLI resolves `{ "secret": "NAME" }` through [@yaks/secrets](../secrets) each
time options are read, so a key written through the graph after the host started
is used on the next pass. A later export in a separate shell does not change an
already running process's environment. A writing host adds the vector tables
with the rest of its composed schema (`schema()` in `./graph`). Field watches
and the query extension are bound when the plugin is composed; changing their
configuration may require rebuilding them.

The package has a `vocab.json` declaring the `vector_check` tool, but no graph
component for stored vectors. Vectors are derived SQL data and are not included
in ordinary graph snapshots or client sync.

## Which text is embedded

```ts
import { loadVocab } from '@yaks/vocab'
import { fields, searched } from '@yaks/embedding'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    book: {
      component: true,
      properties: {
        title: { type: 'string', search: true },
        blurb: { type: 'string' },
        price: { type: 'number' },
      },
    },
  },
}])
equal(fields(vocab).map((f) => f.prop), ['title', 'blurb'])
equal(fields(vocab, searched).map((f) => f.prop), ['title'])
```

`fields(vocab)` selects stored scalar text properties in vocabulary order,
excluding computed properties and references. A `pick(prop)` argument replaces
that default predicate; combine it with `textual(prop)` to narrow the default
safely. After them come the fields a component's `search` list names
(@yaks/vocab): `entry` says `"search": ["content.body"]`, so a transcript entry
is embedded by its content and no other entity carrying `content` is. The same
list makes @yaks/fts index that text, so what a bare word finds, `.near` finds
too.

An entity wearing a component marked `embed: false` gets no vector, and neither
does one wearing a component marked `found: false`, which no search finds
(@yaks/kernel's `quarantined`). Each field carries those components as its
`not`; the sweep drops a vector when one is put on and makes it again when it
comes off.

Each entity gets one vector from its nonblank selected fields joined with
newlines. The source query reads component columns directly, except a column the
host reads through an expression: `resolved(fields, host.derived)` gives such a
field its `text` expression, so a `@yaks/blob` body is embedded as its prose
rather than its stored hash. The plugin's sweep does this; a caller running
`sweep()` itself passes resolved fields.

## The embedder is yours

```ts
type Embedder = {
  model: string
  embed: (text: string) => Float32Array | Promise<Float32Array>
}
```

`hashEmbedder()` and `remote()` make one. `remote` takes the `fetch` to call
through, so this example needs no server:

```ts
import { type Fetch, remote } from '@yaks/embedding'
import { equal } from '@yaks/testing'

let requests = 0
let fetch: Fetch = async (_url, init) => {
  requests++
  let { input } = JSON.parse(init!.body!) as { input: string[] }
  let data = input.map((_, index) => ({ index, embedding: [3, 4] }))
  let body = JSON.stringify({ data })
  return { ok: true, status: 200, text: async () => body }
}
let embedder = remote({
  api: 'openai',
  model: 'small',
  base: 'https://models.example',
  fetch,
})
let [one, two] = await Promise.all(['one', 'two'].map(embedder.embed))
equal([embedder.model, requests, [...one], [...two]], [
  'small',
  1,
  [3, 4],
  [3, 4],
])
```

The model name is stored beside each vector and included in the source hash.
Queries compare only vectors under the selected model name. Changing that name
makes existing text stale and causes the next sweep to recompute it.

`hashEmbedder(dim?)` defaults to 64 dimensions. It hashes words into counts and
normalizes the resulting vector. `remote({ api, model, base, key?, dim? })`
posts to Ollama's `/api/embed` or an OpenAI-compatible `/v1/embeddings`
endpoint, asking for `model` by the name the server knows it by; `space` names
the vectors otherwise. An Ollama server is also asked to keep the model loaded
(`keep_alive: -1`), so a search after an idle spell does not wait for it to
load. The calls made together, as `Promise.all(texts.map(...))` makes them, ride
in one request, up to `count` (64) inputs and `load` (128,000) characters each.
Credentials are arguments; `remote()` itself reads no environment variables.
Optional `dim` truncates and renormalizes vectors; use it with a model that
supports that operation. Two widths of one model are two spaces, so a `dim` is
part of the stored model name (`qwen3-embedding-0.6b#256`). `chars` (default
30,000) bounds the text sent for one vector. A server may refuse a text past its
model's context rather than truncate it, as Ollama does for some texts on a
512-token model, so a text refused alone is asked again as its opening half,
down to 256 characters. A status saying the input was refused (400, 413, 422)
rejects with `Refused`. A `ModelError` that is `permanent` (a model with no
published price, a store nothing binds to a space that pays) rejects at once as
itself, since asking again answers the same. Any other failure is the
provider's, which usually passes in seconds, so the request is sent again after
each pause of `retries.waits` (half a second, two, then six); one that outlasts
them rejects once with `Unanswered`. Its message names only the provider
(`@yaks/embedding: workers-ai did not answer`), so one outage reads as one
failure however many texts it met or in which words; its `context` holds the
model, how many texts and how many tries, and its `cause` is the provider's last
failure. `retrying(provider, model, ask, waits?)` is that, for any `ask`.
`observe` hears of each failed request ([@yaks/outside](../outside/README.md)).

`{ provider: 'model2vec', model: 'minishlab/potion-retrieval-32M@6fc8051', dim: 256 }`,
with the `@yaks/model2vec` plugin composed beside this one, runs a Model2Vec
static model in this process ([@yaks/model2vec](../model2vec)): about a
millisecond for a 500-token text on one core, fast enough to embed every prompt.
The model is fetched from the Hugging Face hub on the first embed and kept in
the platform's cache. Its space is the pinned model and its width
(`minishlab/potion-retrieval-32M@6fc8051#256`).

`{ provider: 'workers-ai', model: '@cf/qwen/qwen3-embedding-0.6b', dim: 256 }`,
with the `@yaks/workers-ai` plugin composed beside this one and lent a Worker's
`AI` binding, asks Cloudflare Workers AI through it
([@yaks/workers-ai](../workers-ai)). Outside a Worker, Workers AI is an
OpenAI-compatible endpoint for `remote`. `batched(model, ask, load?)` is the
batching such a provider shares with `remote`, for any that answers many texts
at once.

## The sweep

A host that stays up runs the plugin's service. `drain()` sweeps until nothing
is owed, and an entity whose text did not change asks the model for nothing.

`service(host, options, signal)` (`@yaks/embedding/service`) is that loop: it
drains, waits `after` ms (3000) and drains again until the signal aborts.
Without a signal it drains once:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { nearest, schema } from '@yaks/embedding'
import { service } from '@yaks/embedding/service'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title } }
let vocab = loadVocab([{ $defs: { book } }])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
let g = graph({ storage: store, vocab })
g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])

await service(
  { vocab, storage: { statements: db }, graph: g },
  { embedder: { provider: 'hash' } },
)
let space = { model: 'hash-64' }
let [found] = nearest(db, Float32Array.from({ length: 64 }, () => 1), {
  ...space,
  floor: -1,
})
equal(found.entity, 'b1')
```

`drain` on its own, and a `sleeper` for a host that does not stay up:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { drain, fields, hashEmbedder, schema, sleeper } from '@yaks/embedding'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let vocab = loadVocab([{
  $defs: { book: { component: true, properties: { title } } },
}])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
let g = graph({ storage: store, vocab })
let text = fields(vocab)
let embedder = hashEmbedder()
g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])

equal(await drain(db, text, embedder), { fresh: 1, refused: [] })
equal(await drain(db, text, embedder), { fresh: 0, refused: [] })

// A host that sleeps between requests drains once a write commits.
let drains = sleeper({
  texts: () => ({ statements: db, fields: text }),
  model: () => embedder,
  arm: async () => {},
  outage: { get: () => null, set: () => {} },
  report: (error) => {
    throw error
  },
})
drains.wrote(
  g.apply([{ entity: { eid: 'b2' }, book: { title: 'Emma' } }]) as [],
)
await drains.work()
equal(drains.owes(), false)
```

Triggers on each component a field lives on queue the entity a write touched in
`embedding_owed`, in the same statement as the write, whichever process made it.
`watch(db, fields)` makes the triggers match the fields. A trigger it makes,
drops or changes queues the entities in the table it is on, wearing a field or
holding a vector, which is how a new field is backfilled; a component whose
trigger stood is not queued, since its trigger saw every write. A new database,
or a vector table made again, moves the triggers on the vectors and the
tombstones and queues every entity (`moves` says which). With unchanged fields
and schema, `watch` issues no SQL. Both trigger inspection and
native-installation inspection reuse the statement capability's
`revision('schema')` token; DDL, rollback, and file-peer schema changes discard
those decisions.

Reconciliation keeps durable source-table cursors in `embedding_fill`. Each pass
visits at most 256 candidate rows by primary key before checking their fields or
exclusions; even an excluded tail advances. The queue and cursor advance in one
transaction. A restart resumes the cursor, and triggers cover writes made while
it advances. The service yields to the event loop between passes.

`sweep(db, fields, embedder, limit?)` calls `watch`, then takes the newest
`limit` (64) queued entities: it embeds those whose text changed, deletes the
vector of those with no text (emptied, deleted, or no longer wearing a field),
and settles each unless a write queued it again meanwhile. Source hashes avoid
model calls for unchanged text. Once the queue is empty, a vector made by
another model queues everything again. It returns `{ fresh, left, refused }`;
`left` counts queued owners plus one while reconciliation still has candidates
to visit. A text the embedder refuses loses its vector and is reported in
`refused`; any other embedder failure stops the pass, the caller receives the
error, and the work stays queued.

`drain(db, fields, embedder, { batch?, signal? })` sweeps pass after pass until
nothing is owed, registering the native scan or folding the pass into the
vectors held in memory after each (below), then codes every vector that has no
int8 codes (Native scans), and returns `{ fresh, refused }`: the service's loop
is a drain and a wait, and a host with nothing standing between requests (a
Durable Object sleeps) drains once a write commits. An aborted `signal` stops it
after the pass it is in.

A model that does not answer is an outage the drains ride out: its texts stay
owed, are still found by their words, and are embedded by the first drain after
it answers. So what fails is the wait, not each try. `drained` and
`failed(error)` say what one drain's outcome makes of the `Outage` a host keeps
between drains: an `Unanswered` starts an outage or rides on in it, and the
drain that answers ends it, each end a line to log; once its texts have waited
`OVERDUE` (a quarter of an hour) the outage reports once, as `Overdue`, the
`Unanswered` as its cause and the wait in its `context`. Any other failure
reports at once, and once while drains keep failing by it; the drain that next
answers logs that it did.

```ts
import { equal } from '@yaks/testing'
import { failed, OVERDUE, Overdue, Unanswered } from '@yaks/embedding'

let down = failed(
  new Unanswered('workers-ai', { model: 'm', texts: '1', tries: '4' }, '4009'),
)
let { outage, log } = down(null, 0)
equal([outage, typeof log], [{ since: 0 }, 'string'])
equal(down(outage, OVERDUE - 1).report, undefined)
equal(down(outage, OVERDUE).report instanceof Overdue, true)
```

A sweeping host that sleeps between requests is a `sleeper`: `wrote(bundles)`
starts a drain where a committed write queued a text, `arm` sets the host's
alarm for the rest of a long one or for its retry, and `run()` takes it up. Such
a host passes it to the plugin as the `sleeper` option, and
`@yaks/embedding/graph` calls `wrote` after each commit. Its model is an
embedder it lends by name; a lender that answers null has none yet and is asked
again.

A host whose effects are run by workers sets `pooled` instead, and lends `owes`,
the fields whose write owes a run. The write that queues a text then owes one
`embed_texts` run, unless one is still to start, and a deploy owes one too. The
run (`@yaks/embedding/effects`) takes a batch from the store's `Queue`
(`queueOf`), asks the model for it and gives the vectors back, until nothing is
owed. `queueDoor` and `queueOver` (`@yaks/embedding/door`) carry the queue over
a store's door, so the model is asked where its key is. A model that does not
answer, or whose budget is spent, puts the run off without spending a try. A run
cut off before its vectors are kept asks for that batch again.

`sources()`, `put()`, `watch()`, `moves()`, `owe()`, `due()` and `paid()` expose
the individual operations. Embedding can run asynchronously; source reads,
vector writes and query ranking use the synchronous database driver. A sweep is
not one graph transaction.

A newly created entity cannot be compared until its vector exists. The plugin's
reply (below) makes that vector at once for an entity a tool call created; an
application of its own can embed the new text and call `nearest()`.

## A write answers what it is near

As a plugin, `@yaks/embedding/graph` exports `reply(host, options)`: what a
direct tool call's answer carries beside the tool's own
([@yaks/tools](../tools/README.md) `Reply`). For each entity the call's write
created, up to five, it answers the three existing entities of the same kind
nearest to it, so whoever wrote a task, a memory or a comment sees at once
whether the graph already holds it. A read, a rehearsal and a refusal created
nothing and get nothing.

```ts
import { loadVocab } from '@yaks/vocab'
import { type Comp, graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { hashEmbedder, schema, semantic } from '@yaks/embedding'
import { reply } from '@yaks/embedding/graph'
import { neighbours } from '@yaks/embedding/neighbours'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let vocab = loadVocab([{
  $defs: {
    book: { component: true, kind: true, properties: { title } },
  },
}])
let driver = open(':memory:')
let db = statements(driver)
storage(driver, vocab).install()
for (let statement of schema()) db.query(statement)
let store = storage(driver, vocab, { extend: [semantic(db, hashEmbedder())] })
let g = graph({ storage: store, vocab })
let beside = reply(
  { storage: { statements: db }, vocab, graph: g },
  { embedder: { provider: 'hash' } },
)
let call = { entity: { eid: 'call-1' } }
let add = async (eid: string, title: string) => {
  let applied = await g.apply([{ entity: { eid }, book: { title } }])
  // What a tool call wrote, each new entity stamped `created` as a host's
  // @yaks/provenance stamps it.
  let wrote = applied.map((b) => ({ ...b, created: {} }))
  return (await beside(call, wrote, wrote)).map((b) => b.hit as Comp)
}

await add('b1', 'The Hobbit')
let [near] = await add('b2', 'The Hobbit, annotated')
equal([near.title, near.near, near.source], ['The Hobbit', 'b2', 'meaning'])

// `neighbours` is the same reply. A call that created nothing gets nothing.
let bare = neighbours({ storage: { statements: db }, vocab, graph: g })
equal(await bare(call, [], []), [])
```

The new entity's vector is made then, waiting at most a second for the model,
and stored as the sweep stores it, so the sweep finds it made and calls no
model. The neighbours are `.near=<entity>&.order=similar` among entities of that
kind. Where the model has not answered or no embedder is configured, the words
of the entity's first line (a document's title) are the query instead, ordered
by `.order=search`: a twin that says the same thing in the same words. A config
without this plugin answers no neighbours.

Each neighbour is a bundle carrying a query-only `hit`, the shape a search
answers with: its `kind`, its `title` (or an excerpt of its text as `snippet`),
its `status` where it has one, `source` (`meaning` or `text`), and `near`, the
eid of the new entity it was found near. The tool's own bundles come first,
unchanged. A model reads each neighbour as one line:

```text
near <new eid>: <eid> Fix the login page crash on submit · task open (meaning)
```

## How `.near` compiles

`semantic(db, { model }, options?)` supplies an `@yaks/sql` extension:

1. Read the target entity's stored vector.
2. Rank candidates admitted by the rest of the query's filters.
3. Compile the selected integer entity IDs into the SQL condition and a `CASE`
   expression for `.order=similar`.

The extension declares `.near` one of its `few` clauses (@yaks/sql
`Extension.few`), so the statement reads those few owners by key and tests the
rest of the query on each, rather than selecting every owner the other filters
admit to find them among.

The default limit is eight neighbours and the target itself is excluded. A
target without a vector selects nothing. A custom `rank` implementation receives
the same candidate filter and must honor it before limiting results.

`.near=book-1&.order=similar&.limit=5` returns the first five results. An
ordinary `.after=<num>` cursor continues after that entity's position in the
ranking; a cursor outside the selected neighbours returns an empty page.
`.order=similar` without `.near` throws `Unsupported`.

`near.rank(bundles)` adds a query-only `rank: { score }` component and sorts
matching bundles by similarity. It preserves unmatched bundles at the end and
stores nothing. The extension retains scores for the most recently compiled
query and resets them when another compilation begins. Read/decorate one query's
results before reusing the same extension for another query.

A query that asks for a whole by its component (`.near=T-1 .session`) ranks its
parts too, where a reference says `part: true` (@yaks/vocab): each session is as
near as its own text or the nearest entry said in it, and the neighbourhood
holds `limit` sessions, however many entries of one crowd it.
`.near=T-1 .entry.session=S-12` then reads that session's nearest entries.

## The ranking

A caller holding a vector of its own ranks with `nearest()`. Vectors of another
kind, such as pictures, go in an `imageIndex`, a separate table the text sweep
never touches:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { imageIndex, schema } from '@yaks/embedding'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: { book: { component: true, properties: {} } },
}])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
graph({ storage: store, vocab }).apply([
  { entity: { eid: 'b1' }, book: {} },
  { entity: { eid: 'b2' }, book: {} },
])

let covers = imageIndex(db, 'covers')
await covers.put('b1', Float32Array.of(1, 0))
await covers.put('b2', Float32Array.of(0, 1))
equal(covers.nearest(Float32Array.of(1, 0.1), 1).map((n) => n.entity), ['b1'])
```

`nearest()` takes the model whose vectors to search, a `limit` (8), a `floor`
and `without`, an entity to leave out:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { fields, hashEmbedder, nearest, schema, sweep } from '@yaks/embedding'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let vocab = loadVocab([{
  $defs: { book: { component: true, properties: { title } } },
}])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
graph({ storage: store, vocab }).apply([
  { entity: { eid: 'b1' }, book: { title: 'The Hobbit' } },
  { entity: { eid: 'b2' }, book: { title: 'Emma' } },
])
let embedder = hashEmbedder()
await sweep(db, fields(vocab), embedder)

let words = await embedder.embed('hobbit')
let found = nearest(db, words, { model: embedder.model, limit: 1 })
equal(found.map((n) => n.entity), ['b1'])
```

It ranks by cosine similarity over current stored vectors, among the entities a
screen admits, excluding tombstones immediately. A copy of the vectors held in
memory answers where the process holds one (below). Where it holds none, a
screen admitting at most 5000 entities, or an eighth of the corpus, reads only
its admitted int8 codes on shared storage, and broader local SQLite searches
scan the corpus with sqlite-vector. Candidates are rescored from their current
float vectors before the final cut. Missing codes or mixed models use the
ordinary float reader for a selective screen.

A screen whose store holds its ids (@yaks/sql `Selection.held`, a read-only
@yaks/sqlite store's) is ranked among those, without reading the screen.

Supply `semantic(db, space, { rank })` with a `Rank` implementation to use
another ranking; it receives the same screen.

## Native scans

The native `vector_full_scan` reads each vector's int8 codes on shared storage,
and the float vectors where some vector has none yet. The scan keeps the nearest
it draws itself, so SQLite sorts those few and never every stored vector, and
the corpus is counted only where a screen or a short draw needs its size. The
screen and exclusion of deleted entities are asked of the nearest the scan draws
(eight times the pool under a screen), not of every stored vector; too few
admitted draws eight times as many, up to the whole corpus, so the pool is the
one a screened scan would give. The pool is ranked by its float vectors. Writes
are visible immediately, including those made by another connection. There is no
quantized index or rebuild on the write path.

The codes live in `embedding_code`, one row per vector: each coordinate over the
vector's largest in 127 steps, whose cosine is the vector's within a step. A row
takes 384 bytes at 384 dimensions where the floats take 1,536 and only two fit a
4 KB page, so a scan of uncached pages reads about a fifth as much from disk.
The sweep codes each vector it stores, triggers delete a vector's codes when it
changes or goes, and `drain` codes whatever has none (`heal`: vectors another
writer stored, or stored before the table existed). A search uses the codes once
there are as many as vectors.

A row of `embedding` holds its vector as floats (`pack`) or as int8 codes with a
short tail (`packCodes`), a quarter of the bytes. The blob's length says which,
and every reader takes either (`vectorIn`, `widthOf`). On shared storage the
sweep stores codes; an exclusive store's sweep stores floats. The native float
scan passes over a row that holds codes, so whoever stores one stores its codes
in `embedding_code` in the same transaction.

Exact scans trade broad-search latency for predictable writes. Narrow screens
rank their admitted codes directly, then read only the best candidates' float
vectors.

`installNative(db)` loads the storage adapter's vector facility once on a
writable database. `prepare(db)` registers its vector shape before read-only
connections use it; the embedding service does this before storing a new batch.
While models of different widths share a table, the ordinary vector reader
scores only the requested model. Other SQL engines use the same reader or the
exclusive store's held vectors.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import {
  fields,
  hashEmbedder,
  installNative,
  prepare,
  schema,
  state,
  sweep,
} from '@yaks/embedding'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title } }
let vocab = loadVocab([{ $defs: { book } }])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
let g = graph({ storage: store, vocab })
g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])
let embedder = hashEmbedder()
await sweep(db, fields(vocab), embedder)

installNative(db)
equal(prepare(db), true)
equal([state(db).installed, state(db).model], [true, embedder.model])
```

## Held in memory

A process keeps a database's vectors in its memory as int8, one copy per driver,
loaded the first time a search asks for them, or before its first read where it
answers many (a read worker runs the graph facet's `preload`). On shared storage
with the native engine, a driver's first search scans the codes in place and its
second loads the copy, so a command that searches once never loads it. Each
vector is one signed byte per coordinate, its coordinates over its own largest
in 127 steps, and one float scaling them back. A search scans every held
vector's codes, then tests the best against the graph a few at a time until
`RESCORE` (100, or the limit where that is more) stand: an entity that is
buried, or one the rest of the query does not admit, is passed over for the
next. Where the rate so far says a screen admits too few to find by walking the
ranking, the screen is read whole instead. The float rows of those that stand
are read in the same statement, and they are ranked by their exact cosine, cut
to the floor and the limit.

Scaling each vector by its own largest coordinate suits an embedding model's
unit vectors: Qwen3-Embedding's largest coordinate is about 3.8 times its root
mean square and no one dimension holds it, so a step is about 1/33 of a typical
coordinate. It needs no ranges drawn from the data, so a vector codes the same
whenever it is coded. Over 1,000 queries among 1k, 10k and 25k Qwen3-Embedding
vectors of real texts, the scan alone finds 99.4% of the exact float32 top 8,
and the re-scored answer finds all of them.

A database only this process has open (a Durable Object's, or one in memory: the
driver sets no `file`) keeps its copy current by a dirty set. Whatever wrote a
vector, the dirty set names it, and a search codes what the set names from its
rows beside the copy. After each sweep pass, `absorb(db)` folds the set into
that process's copy, clears it and numbers a new build; a copy that sees a build
it did not make loads again. The answer is the one a copy loaded afresh gives,
to the last bit.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import {
  absorb,
  fields,
  hashEmbedder,
  nearest,
  schema,
  sweep,
} from '@yaks/embedding'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title } }
let vocab = loadVocab([{ $defs: { book } }])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
let g = graph({ storage: store, vocab })
let embedder = hashEmbedder()
let add = async (eid: string, title: string) => {
  g.apply([{ entity: { eid }, book: { title } }])
  await sweep(db, fields(vocab), embedder)
}
let words = await embedder.embed('hobbit')
let best = () =>
  nearest(db, words, { model: embedder.model, limit: 1 }).map((n) => n.entity)

await add('b1', 'The Hobbit')
equal(best(), ['b1']) // the first search loads the copy
await add('b2', 'Hobbit')
absorb(db) // folds what was written into it
equal(best(), ['b2'])
```

Shared storage, a database file other processes write too, loads its copy from
`embedding_code` once every vector has codes under one model, scaling each
vector's codes by their own length. Triggers append every vector written,
changed or deleted to `embedding_change`, whoever writes it, and a search first
folds in the changes past the last one its copy read, coding those vectors from
their floats. A copy more than `FOLLOW` (4096) changes behind, or behind what
the sweep trimmed (`absorb` keeps the newest `FOLLOW`), loads again. At 551k
vectors of 384 dimensions a load takes 5 to 6 s and holds 263 MB, an eighth of
it spare, so a vector written after the load is held without copying the rest.
At 314k a search over them takes 150–180 ms and reads only the rows it rescores.

A vector costs its width in bytes and 40 beside it: 1,064 bytes at 1024
dimensions, so 24,000 vectors hold 24 MB. Every copy in the process shares
`HELD` (48 MB of a Worker isolate's 128 MB, which every object in it shares),
and copies of shared storage share `SHARED` (512 MB of a process): the least
recently searched copy is dropped to make room, and a database whose vectors
alone would pass it is not held, and every search reads its vectors.

## Storage

The vector table is:

```sql
create table embedding (
  owner integer primary key references entity(id),
  model text not null,
  hash text not null,
  vec blob not null,
  at text not null
)
```

The primary key allows one stored vector per entity, including only one model at
a time. It is named `owner`, as are `embedding_dirty`'s and `embedding_owed`'s:
`@yaks/sqlite` takes a table keyed by an integer `entity` for a component table,
and a vector is not a component. `vec` holds packed Float32 bytes or int8 codes
with a short tail, and `widthOf` reads its dimension. `schema()` creates the
table and its maintenance objects idempotently; it does not migrate incompatible
existing definitions. `rekey(db)`, run before it, renames the key of tables made
while it was named `entity`.

The package assumes `@yaks/sqlite`'s integer `entity.id`, public `entity.eid`,
component owner columns, and `tombstone` table. The vector data can be rebuilt
from the selected text: after deleting its tables, recreate them with `schema()`
before running another sweep.

`vector_check` reports missing embedding configuration and hosts with no vector
table. On a shared file it warns when the native facility is not installed or
models share the table, so searches must use the ordinary reader. Old vectors do
not owe an index rebuild.

`@yaks/embedding/vocab` declares the tool and `runs(host, options)` from
`@yaks/embedding/tools` implements it:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { schema } from '@yaks/embedding'
import { runs } from '@yaks/embedding/tools'
import { embeddingDoc } from '@yaks/embedding/vocab'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title } }
let vocab = loadVocab([{ $defs: { book } }, embeddingDoc])
let driver = open(':memory:')
let db = statements(driver)
let store = storage(driver, vocab)
store.install()
for (let statement of schema()) db.query(statement)
let g = graph({ storage: store, vocab })
let host = { storage: { statements: db }, graph: g }
let check = async (options: object) => {
  let call = { entity: { eid: 'c1' }, call: { args: {} } }
  let [said] = await runs(host, options).vector_check!(call, g)
  return (said.finding as { level: string } | undefined)?.level
}
equal(await check({}), 'warn') // no embedder is named
equal(await check({ embedder: { provider: 'hash' } }), undefined)
```

## Exports

The root exports field selection, `Embedder`, `hashEmbedder`, `remote`,
`batched`, `retrying`, `halving`, `answered`, vector math/packing helpers, the
schema, sweep operations, native scans (`installNative`, `prepare`, `state`),
the vectors held in memory (`absorb`, `HELD`, `SHARED`, `FOLLOW`, `RESCORE`),
`vectorOf`, `nearest`, `meaning`, `semantic`, `sleeper`, `imageIndex` and
supporting types such as `Rank`. The `Statements` capability it runs on is
`@yaks/sql`'s.

| Sub-module export            | Purpose                                                                                                                                                                                                                                                                 |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/embedding/vocab`      | `embeddingDoc` and `docs`, declaring `vector_check`                                                                                                                                                                                                                     |
| `@yaks/embedding/graph`      | `schema(host)` creates the vector tables; `plugins(host, options)` starts a lent `sleeper` after each commit; `extend(host, options)` creates the compiler extension; `meaning(host, options)` searches words; `reply(host, options)` answers a new entity's neighbours |
| `@yaks/embedding/service`    | `service(host, options, signal)` sweeps the queue until the signal aborts                                                                                                                                                                                               |
| `@yaks/embedding/neighbours` | `neighbours(host, options)`, the reply without the SQL factories                                                                                                                                                                                                        |
| `@yaks/embedding/tools`      | `runs(host, options)` implements `vector_check`; exports the options type                                                                                                                                                                                               |

## Compatibility

Requires synchronous SQL statements that support blob values. The package
chooses no SQLite binding. A statement that unions a term per text field is cut
to the terms the statement capability's `arms` allows (@yaks/sql `ARMS`: a
Durable Object's SQLite takes five). Remote embedders also require `fetch`; the
offline embedder needs no network access.
