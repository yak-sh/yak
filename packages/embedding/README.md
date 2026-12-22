# @yaks/embedding

Maintains text vectors for graph entities and ranks entities by vector
similarity. An embedder converts text into a `Float32Array`; a background
reconciliation pass stores the vectors in SQLite. The SQL extension answers
`.near=<entity>` queries from those stored vectors without making network
requests during compilation.

A **bundle** is one entity's components as a JSON object. The **host** is the
process that opened the graph and loaded the plugin, such as `yak serve` or a
CLI command.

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
let ranked = near.rank(rows) // adds rank: { score } to matching bundles
let hits = await meaning(
  db,
  text,
  embedder,
  'a story about an unexpected journey',
)
// each hit has { entity, similarity, excerpt }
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
the host's `report` (the box's tracker) as a yaks.app store's drain does
(`drained`, `failed`, below), tagged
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

The `batch` option bounds one sweep; it does not mean a graph transaction.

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

The default limit is eight neighbors and the target itself is excluded. A target
without a vector selects nothing. A custom `rank` implementation receives the
same candidate filter and must honor it before limiting results.

`.near=book-1&.order=similar&.limit=5` returns the first five results. An
ordinary `.after=<num>` cursor continues after that entity's position in the
ranking; a cursor outside the selected neighbors returns an empty page.
`.order=similar` without `.near` throws `Unsupported`.

`near.rank(bundles)` adds a query-only `rank: { score }` component and sorts
matching bundles by similarity. It preserves unmatched bundles at the end and
stores nothing. The extension retains scores for the most recently compiled
query and resets them when another compilation begins. Read/decorate one query's
results before reusing the same extension for another query.

## The ranking

`nearest()` ranks by cosine similarity over current stored vectors, among the
entities a screen admits, excluding tombstones immediately. A copy of the
vectors held in memory answers where the process holds one (below). Where it
holds none, a screen admitting at most 5000 entities, or an eighth of the
corpus, reads only its admitted int8 codes on shared storage, and broader local
SQLite searches scan the corpus with sqlite-vector. Candidates are rescored from
their current float vectors before the final cut. Missing codes or mixed models
use the ordinary float reader for a selective screen.

A screen whose store holds its ids (@yaks/sql `Selection.held`, a read-only
@yaks/sqlite store's) is ranked among those, without reading the screen.

Supply `semantic(db, space, { rank })` with a `Rank` implementation to use
another ranking; it receives the same screen.

## Native scans

The native `vector_full_scan` reads each vector's int8 codes on shared storage,
and the float vectors where some vector has none yet. The screen and exclusion
of deleted entities are asked of the nearest the scan draws (eight times the
pool under a screen), not of every stored vector; too few admitted draws eight
times as many, up to the whole corpus, so the pool is the one a screened scan
would give. The pool is ranked by its float vectors. Writes are visible
immediately, including those made by another connection. There is no quantized
index or rebuild on the write path.

The codes live in `embedding_code`, one row per vector: each coordinate over the
vector's largest in 127 steps, whose cosine is the vector's within a step. A row
takes 384 bytes at 384 dimensions where the floats take 1,536 and only two fit a
4 KB page, so a scan whose pages the box's cache has let go reads a fifth as
much from disk: 577 MB of floats for 282k vectors, against about 115 MB of
codes. The sweep codes each vector it stores, triggers delete a vector's codes
when it changes or goes, and `drain` codes whatever has none (`heal`: vectors
another writer stored, or stored before the table existed). A search uses the
codes once there are as many as vectors.

A read-only probe of 202,852 stored 384-dimensional vectors took 513–585 ms for
a warm broad top-eight search over the floats and 592 ms with a task filter.
Cold calls under concurrent migration and database load took up to 13.4 s, and a
search by meaning on the box once took 11 s waiting on disk. A full index
rebuild held the live worker for 27.9 s. Exact scans trade broad-search latency
for predictable writes. Narrow screens rank their admitted codes directly, then
read only the best candidates' float vectors.

`installNative(db)` loads the storage adapter's vector facility once on a
writable database. `prepare(db)` registers its vector shape before read-only
connections use it; the embedding service does this before storing a new batch.
While models of different widths share a table, the ordinary vector reader
scores only the requested model. Other SQL engines use the same reader or the
exclusive store's held vectors.

## Held in memory

A process keeps a database's vectors in its memory as int8, one copy per driver,
loaded the first time a search asks for them, or before its first read where it
answers many (a read worker runs the graph facet's `preload`). Each vector is
one signed byte per coordinate, its coordinates over its own largest in 127
steps, and one float scaling them back. A search scans every held vector's
codes, then tests the best against the graph a few at a time until `RESCORE`
(100, or the limit where that is more) stand: an entity that is buried, or one
the rest of the query does not admit, is passed over for the next. Where the
rate so far says a screen admits too few to find by walking the ranking, the
screen is read whole instead. The float rows of those that stand are read in the
same statement, and they are ranked by their exact cosine, cut to the floor and
the limit.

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

Shared storage, the file on a box other processes write too, loads its copy from
`embedding_code` once every vector has codes under one model, scaling each
vector's codes by their own length. Triggers append every vector written,
changed or deleted to `embedding_change`, whoever writes it, and a search first
folds in the changes past the last one its copy read, coding those vectors from
their floats. A copy more than `FOLLOW` (4096) changes behind, or behind what
the sweep trimmed (`absorb` keeps the newest `FOLLOW`), loads again. On the box,
551k vectors at 384 dimensions load in 5 to 6 s and hold 263 MB, an eighth of it
spare, so a vector written after the load is held without copying the rest. At
314k a search over them took 150–180 ms and read only the rows it rescored,
where the native scan read every code, 7 s of them from disk once the page cache
had let them go.

A vector costs its width in bytes and 40 beside it: 1,064 bytes at 1024
dimensions, so 24,000 vectors hold 24 MB. Every copy in the process shares
`HELD` (48 MB of a Worker isolate's 128 MB, which every object in it shares),
and copies of shared storage share `SHARED` (512 MB of a box's process): the
least recently searched copy is dropped to make room, and a database whose
vectors alone would pass it is not held, and every search reads its vectors.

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
and a vector is not a component. `vec` contains packed Float32 bytes, with
dimension equal to byte length divided by four. `schema()` creates the table and
its maintenance objects idempotently; it does not migrate incompatible existing
definitions. `rekey(db)`, run before it, renames the key of tables made while it
was named `entity`.

The package assumes `@yaks/sqlite`'s integer `entity.id`, public `entity.eid`,
component owner columns, and `tombstone` table. The vector data can be rebuilt
from the selected text: after deleting its tables, recreate them with `schema()`
before running another sweep.

`vector_check` reports missing embedding configuration and hosts with no vector
table. On a shared file it warns when the native facility is not installed or
models share the table, so searches must use the ordinary reader. Old vectors do
not owe an index rebuild.

## Exports

The root exports field selection, `Embedder`, `hashEmbedder`, `remote`,
`batched`, `retrying`, `halving`, `answered`, vector math/packing helpers, the
schema, sweep operations, native scans (`installNative`, `prepare`, `state`),
the vectors held in memory (`absorb`, `HELD`, `SHARED`, `FOLLOW`, `RESCORE`),
`vectorOf`, `nearest`, `meaning`, `semantic` and supporting types such as
`Rank`. The `Statements` capability it runs on is `@yaks/sql`'s.

| Sub-module export         | Purpose                                                                                                                                                                                        |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/embedding/vocab`   | `embeddingDoc` and `docs`, declaring `vector_check`                                                                                                                                            |
| `@yaks/embedding/graph`   | `plugins(host)` creates SQL objects; `extend(host, options)` creates the compiler extension; `meaning(host, options)` searches words; `reply(host, options)` answers a new entity's neighbours |
| `@yaks/embedding/service` | `service(host, options, signal)` sweeps the queue until the signal aborts                                                                                                                      |
| `@yaks/embedding/tools`   | `runs(host, options)` implements `vector_check`; exports the options type                                                                                                                      |

## Compatibility

Requires synchronous SQL statements that support blob values. The package
chooses no SQLite binding. A statement that unions a term per text field is cut
to the terms the statement capability's `arms` allows (@yaks/sql `ARMS`: a
Durable Object's SQLite takes five). Remote embedders also require `fetch`; the
offline embedder needs no network access.
