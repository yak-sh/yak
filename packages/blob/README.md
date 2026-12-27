# @yaks/blob

Stores text and binary content under SHA-256 addresses, with transparent graph
text reads and writes, verified artifacts and HTTP responses. Text lives in a
separate table, directory or object store, and identical values share content.

An **address** is the lowercase hexadecimal SHA-256 of content's bytes, such as
`address('hello')`. A **body** is a string
[property](../graph/README.md#data-model) marked `store: 'blob'` in the
[vocabulary](../vocab/README.md#vocabulary). A **Blobs** store holds bytes under
their addresses and exposes `has`, `get` and `put`; these methods may return
values or promises.

An **artifact** describes stored bytes with `{ address, media_type, size }`. A
**representation** fixes how an address is served: its scope, media type and
optional filename determine its immutable identity and URL. An **attachment** is
a [component](../graph/README.md#data-model) referencing an artifact, with
optional filename, audience and generation metadata.

Graph writes use [bundles and transactions](../graph/README.md#data-model); this
package supplies a [plugin](../graph/README.md#data-model) that stores bodies.

## Install

```sh
deno add jsr:@yaks/blob
# or: npx jsr add @yaks/blob
```

## Store a body

Register `blobKeywords` when loading the vocabulary, then configure the write
plugin and SQL read expressions on the same SQLite driver. Without that keyword
registration, `bodies()` returns no bodies and the plugin leaves text unchanged:

```ts
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import {
  address,
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  bodies,
  sqliteBlobs,
} from '@yaks/blob'

let post = {
  component: true,
  type: 'object',
  properties: { body: { type: 'string', store: 'blob' } },
}
let vocab = loadVocab([{ $defs: { post } }], [blobKeywords])
equal(bodies(vocab), [{ comp: 'post', prop: 'body' }])
let driver = open(':memory:')
let store = storage(driver, vocab, { derived: blobRead(vocab) })
let bytes = sqliteBlobs(store.statements)
for (let statement of [...store.ddl(), ...blobSchema()]) {
  driver.query(statement)
}
let g = graph({ storage: store, vocab, plugins: [blobs(vocab, bytes)] })

g.apply([{ entity: { eid: 'p1' }, post: { body: 'A long essay.' } }])
equal(store.read('.post')[0].post, { body: 'A long essay.' })
equal(
  new TextDecoder().decode(bytes.get(address('A long essay.'))!),
  'A long essay.',
)
```

The component table contains the address; `blob_text` contains the text. Both
use the same driver so their writes participate in the same transaction. Since
only this plugin reads an address back as text, a store it wrote requires it: a
host records that, and refuses the store to a config without @yaks/blob
([required plugins](../host/README.md#required-plugins)).

## Exports

| Root export                                                                                                | Purpose                                                  |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `blobKeywords`, `BLOB_URI`                                                                                 | Register the `store`, `address` and `archive` keywords   |
| `Body`, `bodies`, `isBody`, `holders`                                                                      | Select marked properties                                 |
| `blobs`, `BlobOpts`, `Reference`                                                                           | Graph write plugin and optional stored-reference mapping |
| `Blobs`, `memoryBlobs`, `address`, `encode`, `decode`                                                      | Store interface and text addressing                      |
| `sqliteBlobs`, `blobSchema`, `dropSql`, `Layout`                                                           | SQLite text storage                                      |
| `objectBlobs`, `Bucket`, `patient`                                                                         | Object storage                                           |
| `Objects`, `Opened`, `Loaded`, `bucketObjects`, `prefixed`, `readOnce`                                     | A bucket keyed by name: read, delete, list               |
| `parts`, `purgeParts`, `Multipart`, `Assembly`, `memoryMultipart`, `sized`, `Gone`, `Wrong`, `MOST`, `MiB` | Resumable uploads in parts, checked against their hash   |
| `hasher`, `fold`, `START`                                                                                  | SHA-256 carried from one piece of bytes to the next      |
| `Accepts`, `acceptsErrors`, `fits`, `takes`, `taken`                                                       | Which blobs an application takes, by size and media type |
| `blobRead`, `hydrate`                                                                                      | SQL and post-read text resolution                        |
| `Artifact`, `ArtifactStore`, `addressOf`, `keep`, `artifactBytes`, `artifactDoc`                           | Artifact storage, verified reads and declarations        |
| `Size`, `sizeOf`, `mediaTypeOf`, `mediaType`, `matchesMediaType`, `mimeOf`                                 | Image dimensions, signatures and media types             |
| `Served`, `served`, `servedOpen`, `servedVia`, `ranged`, `rangedOpen`, `validator`, `matches`              | HTTP responses, streaming and validators                 |
| `Representation`, `representation`, `represents`, `addressed`, `representations`                           | Immutable representations and their graph plugin         |
| `valueTools`, `valueRange`, `valueSearch`, `VALUE_LIMIT`, `ValueTool`                                      | Bounded text-inspection tools                            |

| Sub-module export         | Purpose                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/blob/vocab`        | `docs`, `keywords`, `derived` and declaration/read helpers                                                                                                             |
| `@yaks/blob/graph`        | `plugins(host)`: the graph plugin over the host's blob store, and `required`: a store it wrote requires it                                                             |
| `@yaks/blob/routes`       | `routes(host, options)` and route settings                                                                                                                             |
| `@yaks/blob/identify`     | `contentType`, `artifactStore`: host byte detection and artifact storage                                                                                               |
| `@yaks/blob/backend`      | `Backend`, `backend`: a configured artifact backend, its directory store given by the host                                                                             |
| `@yaks/blob/store`        | `Blobs`, `memoryBlobs()`, `address`: the store shape and the memory store, without the rest of the package                                                             |
| `@yaks/blob/serve`        | the HTTP responses above, `matches` among them, without the rest of the package                                                                                        |
| `@yaks/blob/attachment`   | `attachmentRows`, `attachmentOf`, `artifactsOf`, `attachmentsSeen`: a file's artifact and its use beside each message, and a query over only the rows a reader may see |
| `@yaks/blob/upload`       | `filed`, `described`, `admit`, `Untaken`, `useOf`, `servable`, `Naming`: an upload's write half and the words its rows speak                                           |
| `@yaks/blob/upload-doors` | `uploadDoors(host)`: the routes an app's store answers about whether its uploads may be served                                                                         |

## Addresses

`address(text)` computes the lowercase hexadecimal SHA-256 of UTF-8 text
synchronously using `@yaks/graph`'s digest. `addressOf(bytes)` computes the same
kind of address for arbitrary bytes using asynchronous `crypto.subtle.digest`.
`encode()` and `decode()` convert between strings and UTF-8 bytes.

The low-level store interface expects a valid address supplied by the caller; it
does not itself prove that bytes match that address. `artifactStore()` computes
addresses, and `keep()` verifies stored content. Use these helpers when storing
binary artifacts rather than assuming every backend validates keys and data.

```ts
import { equal } from '@yaks/testing'
import { address, addressOf, decode, encode, memoryBlobs } from '@yaks/blob'

let bytes = encode('Hello')
let sha = address('Hello')
equal(await addressOf(bytes), sha)
let store = memoryBlobs()
store.put(sha, bytes)
equal(store.has(sha), true)
equal(decode(store.get(sha)!), 'Hello')
```

## When the swap happens

A **Reference** is a function that translates an address into the value a
component row holds, usually the address itself; `BlobOpts.reference` can
instead supply an integer key. `BlobOpts.props` narrows the bodies the plugin
handles.

The plugin replaces each body with the value its Reference returns during
`precondition`, inside the transaction and after the graph's `$was` guard checks
the text the caller read. It restores text in the bundles returned from
`apply()` during `commit`.

External stores keep their content during `prepare`, before the graph takes its
write lock. Preparation leaves text intact for the guard and carries the results
of Reference on the bundles. A later graph failure or dry run can leave
unreferenced content in these stores, as their writes cannot roll back with the
graph.

`sqliteBlobs` declares `transactional: true`: its inserts stay in `precondition`
and commit or roll back with the component rows on the same active connection.
`mutate` hooks run after storage has received component rows, too late to swap.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { blobKeywords, blobs, memoryBlobs } from '@yaks/blob'

let body = { type: 'string', store: 'blob' }
let post = {
  component: true,
  type: 'object',
  properties: { body, caption: body },
}
let vocab = loadVocab([{ $defs: { post } }], [blobKeywords])
let db = ram(vocab)
let plugin = blobs(vocab, memoryBlobs(), {
  props: [{ comp: 'post', prop: 'body' }],
  reference: () => 7,
})
let g = graph({ storage: db, vocab, plugins: [plugin] })
let [written] = await g.apply([
  { entity: { eid: 'p1' }, post: { body: 'Essay', caption: 'Caption' } },
])
equal(written.post, { body: 'Essay', caption: 'Caption' })
equal((await db.read('.post'))[0].post, { body: 7, caption: 'Caption' })
```

A custom Reference needs a matching read resolver; `hydrate()` resolves
addresses, while `blobRead()` resolves the keys in its Layout.

## Blobs stores

Methods can return values or promises. Synchronous storage preserves synchronous
graph writes; an asynchronous backend makes those writes asynchronous.

| Backend                            | Storage                                                    | Return style  |
| ---------------------------------- | ---------------------------------------------------------- | ------------- |
| `sqliteBlobs(statements, layout?)` | A SQL table, default `blob_text(sha, value)`               | Sync or async |
| `fileBlobs(dir)`                   | One file per address at `<dir>/<sha>`                      | Asynchronous  |
| `objectBlobs(bucket, prefix?)`     | Objects accessed through `head`, `get`, `put` and `delete` | Asynchronous  |
| `memoryBlobs()`                    | This process's memory, while it runs                       | Synchronous   |

`sqliteBlobs` stores text and rejects bytes that are not valid UTF-8. Its
inserts use `insert or ignore`. Writes use the SQL store's atomic boundary,
sharing the graph's transaction or waiting asynchronously for another writer.
`sqliteBlobs(statements, layout, reader)` can send committed reads to another
connection; `statements.inside()` keeps transaction reads on their owner.
`blobSchema(layout?)` returns its DDL statements. A **Layout** names the SQL
table and columns holding body text. It can rename `table`, `key` and `value`,
whose defaults are `blob_text`, `sha` and `value`. Existing tables must have the
matching shape.

`fileBlobs` comes from `@yaks/file/blobs`, beside the filesystem boundary, so a
Worker or a browser tab never loads it. It creates the directory on the first
write. `get` returns `undefined` for a missing address and propagates I/O
failures. See
[Local files and uploads](../file/README.md#local-files-and-uploads) for
streaming uploads and filename options.

A **Bucket** supplies object storage operations (`head`, `get`, `put`, `delete`
and `list`). `objectBlobs` accepts its `head`, `get` and `put` methods.
Cloudflare R2 bindings satisfy that interface; other object storage clients may
need a wrapper. Its `open(sha)` reads object metadata first, then streams only a
requested byte span. The package imports no cloud SDK.

Both stores send every bucket call through `patient(call)`, which sends it again
with a jittered, doubling wait while the bucket answers that it is busy (R2's
10001, 10043 and 10058, as a code or in the binding's error message, and HTTP
5xx). After seven attempts, about six seconds of waiting, `BucketUnavailable`
carries the original error as its cause; other failures are thrown at once.
Buffered reads retry the body too, and buffered writes can be sent again safely.
A consumed upload stream cannot be resent. A caller reaching the bucket itself
uses the same. Both stores accept a final `pause` function for spending the
waits (a timer by default).

`bucketObjects(bucket)` is the same bucket keyed by name rather than by content:
an **Objects** store whose caller chooses each key, as a host does for an app's
files. Besides `has`, `put` and `get` (which throws on a miss) it has `read`
(null on a miss), `load` (bytes and a validator in one read), `open` (metadata
then a streamed span), `delete`, `list(prefix)` and `uploaded(prefix, keep?)`,
which maps each key to when it landed, or only the keys `keep(key, landed)`
holds. `list` and `uploaded` read every page. `readOnce(objects, fixed)` is the
same store for one piece of work, reading the bytes at each key `fixed` names
(one written once, a content address) once and sharing them among every reader,
a read under way included.

The following in-memory bucket shows both interfaces without a cloud account. An
**Opened** object is metadata (`size`, `version`) with a `read(range?)` function
that streams bytes on demand; **Loaded** is bytes and their version returned
together.

```ts
import { equal } from '@yaks/testing'
import {
  address,
  type Bucket,
  bucketObjects,
  encode,
  objectBlobs,
} from '@yaks/blob'

let held = new Map<string, Uint8Array<ArrayBuffer>>()
let bucket: Bucket = {
  head: async (key) =>
    held.has(key) ? { size: held.get(key)!.length, etag: 'v1' } : null,
  get: async (key, options) => {
    let bytes = held.get(key)
    if (!bytes) return null
    let start = options?.range.offset ?? 0
    let part = bytes.slice(
      start,
      options ? start + options.range.length : undefined,
    )
    return {
      size: bytes.length,
      etag: 'v1',
      body: new Response(part).body!,
      arrayBuffer: async () => part.buffer,
    }
  },
  put: async (key, value) => {
    held.set(key, new Uint8Array(value as Uint8Array))
  },
  delete: async (keys) => {
    for (let key of [keys].flat()) held.delete(key)
  },
  list: async ({ prefix }) => ({
    truncated: false,
    objects: [...held].filter(([key]) => key.startsWith(prefix))
      .map(([key, bytes]) => ({
        key,
        size: bytes.length,
        uploaded: new Date(0),
      })),
  }),
}
let blobs = objectBlobs(bucket, 'bodies/')
await blobs.put(address('Hi'), encode('Hi'))
equal(await blobs.get(address('Hi')), encode('Hi'))
let files = bucketObjects(bucket)
await files.put('page.txt', encode('Hello'))
equal(await files.list('page'), ['page.txt'])
equal(await files.uploaded('page'), { 'page.txt': 0 })
equal((await files.load('page.txt'))!.version, 'v1')
let opened = (await files.open('page.txt'))!
equal(await new Response(await opened.read({ from: 1, to: 3 })).text(), 'ell')
await files.delete('page.txt')
equal(await files.read('page.txt'), null)
```

## Packs

Text nobody reads day to day can leave the blob table for a pack: many texts,
each under its address, gzipped together as one object in a byte store.
`@yaks/blob/packs` writes them (`storePack`, `recordPack`), finds a text by its
address (`packedText`) and rewrites a pack after a purge (`repack`). Two tables,
`blob_pack` and `blob_packed` (`packSchema`), say which pack holds which text.

A store opened with `kept: packedText(…)` asks there for what resolves text
outside SQL: trash, history and undo. `packedScalar` registers a lookup on a
local SQLite connection. `blobRead(vocab, {}, true)` uses that lookup only when
`blob_text` does not contain the address. An unlisted address returns no value;
a listed address with a missing pack or missing entry fails the read.

The local CLI registers the lookup on each supported file connection, including
read-only connections. The `@yaks/blob` plugin option `packed: true` also
installs pack-aware FTS triggers and views. Leave it off until all readers and
writers on the file use a compatible SQLite host and any pending index fills or
table refits have finished. Bun and older binaries cannot write through these
triggers. Enabling the option does not move data; a live move must wait until
the pack-aware schema stands.

Turning it on records `@yaks/blob#packed` as a requirement of the file. From
then on a config without the option, or code too old to know it, is refused when
it opens the file.

With `packed: true`, the option `archive: {query, days}` moves text that live
rows still name: `query` says which rows, and `days` how old they must be (7
when left out). Without `packed: true` it does nothing. The process doing upkeep
runs it (@yaks/sqlite's [archive](../sqlite/README.md#archive)).

## Streaming files

A file is never read whole into memory to be kept or served. Its bytes pass as a
`ReadableStream`, a chunk at a time, from where they arrive to where they are
kept, and from there to whoever reads them.

- `bodyOf(request)` is a request's or a response's body as a **Streamed**:
  `{ stream, size? }`, with the length it declares.
- `Objects.put(key, streamed)` sends a known-length stream of at most `PIECE` (8
  MiB) in one PUT. Larger streams use multipart when the bucket supports it. A
  stream of unknown length is read up to one part to choose the method. The
  multipart writer sends up to three parts in parallel and can fill the next
  part while they are in flight.
- `stage(store, put, most?)` lands bytes in a content-addressed store, hashed as
  they pass, and answers their address, length and first `HEAD` bytes, with
  `keep` and `drop`. A bucket store stages under `STAGING` and moves the object
  to its address on `keep`. `stored` stages and keeps in one call. A stream past
  `most` fails with `TooMany`.
- `filed` can publish a signed upload directly at its expected address. It
  checks the digest, length and upload policy before the bucket publishes the
  object. Without an expected address, `filed` stages the stream first.
- `open(key).read(range?)` streams an object back, a range or all of it.
- `holding(put, most)` holds bytes whole only up to `most`, for a caller that
  does better with small files whole.

```ts
import { equal } from '@yaks/testing'
import { address, bucketObjects, prefixed, stored } from '@yaks/blob'
import { memoryBucket } from './testing.ts'

let { bucket, held } = memoryBucket()
let blobs = prefixed(bucketObjects(bucket), 'files/')
let body = new Response('a photo').body!
let { sha, size } = await stored(blobs, { stream: body })
equal([sha, size], [address('a photo'), 7])
equal([...held.keys()], [`files/${sha}`])
```

### What reads whole, and its bound

Some work needs the bytes whole. Each holds them to a stated bound and refuses
what is past it, rather than loading it:

| What                                                                  | Why whole                                          | Bound                                                 |
| --------------------------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------- |
| A file a write or a drop holds (workers/yak tools.ts `pinning`)       | puts several at once; a PNG is decoded to check it | `PIECE`, 8 MiB; larger streams, unchecked             |
| A part of an upload in parts (`parts`)                                | kept again as its recovery copy                    | the part size, 8 MiB by default                       |
| An upload's type and picture size (`described`)                       | read off the first bytes                           | `HEAD`, 256 KiB                                       |
| An Operator attachment (workers/yak `keepFile`)                       | a model's input, OCR, base64                       | 16 MiB, refused past it                               |
| A document's text extracted (workers/yak documents.ts)                | parsed by its extractor                            | 16 MiB, refused past it                               |
| A browser visit's mockup files (@yaks/browser/mockup)                 | the browser requests each asset after the upload   | 32 MiB, refused past it                               |
| A letter's files (@yaks/mail files.ts)                                | sent as base64 in one request                      | 18 MiB together, refused past it                      |
| A logo (`./space-logo`)                                               | drawn into an SVG                                  | 1 MB, refused past it                                 |
| A published file's request (@yaks/serving/public-files)               | none: it streams                                   | the space’s available storage                         |
| Words framed in place (@yaks/operator chat-files.ts)                  | drawn as a page                                    | 1 MiB; longer ones stream as text                     |
| A Durable Object's answer (@yaks/durable-object `received`)           | sent again if a restart cuts it off                | `WHOLE`, 1 MiB; a larger one streams                  |
| An outbound call's body (@yaks/egress, @yaks/connections)             | secrets substituted, sent again on an OAuth retry  | none yet                                              |
| A store's sandbox `/apply` or a form's fields                         | parsed as rows                                     | the store's own limits; files go through `./api/blob` |
| A Model2Vec tokenizer and model table (@yaks/model2vec)               | parsed and loaded into memory                      | 16 MiB for the tokenizer, 256 MiB for the table       |
| An ONNX model (@yaks/onnx/native)                                     | verified and loaded into native inference          | 512 MiB, refused past it                              |
| A body read in a box's tools (git packs, npm tarballs, model weights) | parsed whole by their libraries                    | the box's memory, not a Worker's                      |
| A fixed sample sentence spoken (workers/yak speech.ts `sampled`)      | kept and served as one MP3                         | one sentence of audio                                 |

`memoryBlobs` and `sqliteBlobs` receive the entire stream in memory. `fileBlobs`
and `objectBlobs` stage large streams as they arrive.

## Uploads in parts

`parts(objects, bucket, {key, sha, ledger, part})` uploads the bytes whose
SHA-256 is `sha` into `key` in parts of `part` bytes, through the bucket's own
**multipart** upload (S3's protocol, which R2 speaks; `Multipart` is that slice
of R2's binding). Its **ledger** is empty objects under `ledger` whose keys
record the upload under way and each part that landed, which R2's binding has no
call to list. So an upload cut short resumes: `post(bytes)` says which parts are
still `need`ed, beginning the upload if none is under way, and once none are it
assembles them and answers the `whole`: its length and first bytes, and `made`
when that `post` assembled it rather than finding it kept already.

`put(n, body, length, from)` keeps part `n`, hashing it as it passes on from
`from`, the SHA-256 **state** the bytes before it leave (`START` for the first).
The ledger keeps each part's state before and after. Accepted bytes also have
private immutable recovery objects under `<ledger>/<sha>/retained/`, with upload
id, total size, part size, part number and hash states in the key. A provider
losing its multipart id leaves those objects and its old receipts recoverable; a
new upload can begin. A broken chain never aborts or discards accepted parts.
Disable lifecycle expiry and multipart abort rules on the bucket.

The parts are assembled only when those chain from `START` to `sha`, so nothing
is read back to check the whole. A broken chain, or a part of the wrong length,
throws `Wrong`. `Gone` says the upload is not under way, so it is begun again.
`memoryMultipart(put)` holds the parts in memory for a bucket with no multipart
of its own. A verified whole removes its active receipts and recovery copies of
the same valid parts. Other accepted attempts remain private until their owner
is erased.

The complete three-part bucket example runs in
[`multipart_example_test.ts`](./multipart_example_test.ts): a third part lands,
a new uploader reads its ledger, and only the two missing parts are sent before
checking the exact completed bytes and empty ledger. Its bucket and bytes are
prepared outside that behavior's timer.

```ts
import { parts } from '@yaks/blob'

// const upload = parts(objects, multipart, { key, sha, ledger: 'uploads/' })
// const { need } = await upload.post(bytes) // resume from its durable ledger
// await upload.put(part, stream, length, stateBeforePart)
```

R2 takes parts of at least 5 MiB, every one but the last the same size, and
10,000 of them (`MOST`). `sized(bytes, part)` grows the part in whole `MiB` for
a file that would need more. A part's state is a whole number of 64-byte blocks
in, so a part size is too.

`hasher(from?)` hashes bytes a piece at a time with `add`; `end()` answers the
state after them, and `end(total)` the finished digest, `total` being every byte
hashed since `START`. `fold(from, bytes, total?)` is the same over one buffer.

## Retained bodies

A body's bytes outlive edits, removals and expiration. Trash and retained
history still read the old text. The plugin keeps those bytes; ordinary graph
writes never release them.

A byte store's `drop(shas, holders)` releases addresses only when none of the
supplied holding columns names them. It is a storage primitive, so callers must
also account for retained history and trash before requesting a release. Stores
without `drop` keep everything.

After a person's confirmed history purge, the plugin releases pooled bytes only
when no live row, retained version, trash snapshot or plugin history still names
them. It recognizes retired properties' stored addresses too. Storage without
retained-value accounting and stores using custom integer references keep their
bytes.

```ts
import { equal } from '@yaks/testing'
import { address, blobSchema, encode, sqliteBlobs } from '@yaks/blob'
import { open } from '@yaks/sqlite/db'
import { val } from '@yaks/sql'
import { statements } from '@yaks/sqlite'

let driver = open(':memory:')
for (let stmt of blobSchema()) driver.query(stmt)
driver.query({ t: 'create table', name: 'copy', cols: [{ name: 'sha' }] })
let store = sqliteBlobs(statements(driver))
for (let text of ['lone', 'kept']) store.put(address(text), encode(text))
let kept = val(address('kept'))
driver.query({ t: 'insert', into: 'copy', cols: ['sha'], rows: [[kept]] })
let copy = { comp: 'copy', prop: 'sha' }
store.drop!([address('lone'), address('kept')], [copy])
equal(store.has(address('lone')), false)
equal(store.has(address('kept')), true)
```

## Which blobs are taken

`Accepts` is what an application takes as a blob, in JSON Schema's words for a
string of bytes: `maxLength`, the most bytes one may hold, and
`contentMediaType`, one media type or a list, where `image/*` is a range.
`acceptsErrors(said)` says what is wrong with a declaration,
`fits(accepts,
bytes)` checks a size, and `takes(accepts, type)` checks the type
read off the bytes (`contentType`), never the one an upload declares. Nothing
declared takes everything.

## Reading it back

`blobRead(vocab, layout?)` produces `@yaks/sql` derived read overrides. Pass
these to `storage(..., { derived })` so both predicates and returned properties
use the text. It requires a SQL-accessible text table such as `sqliteBlobs`; it
cannot read an external directory or bucket inside a query.

`hydrate(vocab, store, bundles)` fetches marked values after a read and returns
bundles containing text. It returns a promise only when the backend does. If an
address is missing, it leaves the address in place. Hydration alone does not
make SQL predicates on externally stored text work.

```ts
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { address, blobKeywords, encode, hydrate, memoryBlobs } from '@yaks/blob'

let post = {
  component: true,
  type: 'object',
  properties: { body: { type: 'string', store: 'blob' } },
}
let vocab = loadVocab([{ $defs: { post } }], [blobKeywords])
let store = memoryBlobs()
store.put(address('Hello'), encode('Hello'))
let [bundle] = await hydrate(vocab, store, [
  { entity: { eid: 'p1' }, post: { body: address('Hello') } },
])
equal(bundle.post, { body: 'Hello' })
```

## Indexing the text

A [full-text index](../fts/README.md) built directly from a body would index
addresses. Supply text-resolution expressions when creating the index:

```ts
import { loadVocab } from '@yaks/vocab'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { fields, find, schema } from '@yaks/fts'
import { graph } from '@yaks/graph'
import { equal } from '@yaks/testing'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'

let post = {
  component: true,
  type: 'object',
  properties: { body: { type: 'string', store: 'blob', search: true } },
}
let vocab = loadVocab([{ $defs: { post } }], [blobKeywords])
let driver = open(':memory:')
let db = storage(driver, vocab, { derived: blobRead(vocab) })
for (let statement of [...db.ddl(), ...blobSchema()]) {
  driver.query(statement)
}
for (let statement of schema(fields(vocab), blobRead(vocab))) {
  driver.query(statement)
}
let g = graph({
  storage: db,
  vocab,
  plugins: [blobs(vocab, sqliteBlobs(db.statements))],
})
g.apply([{ entity: { eid: 'p1' }, post: { body: 'orchard' } }])
equal(find(driver, fields(vocab), 'orchard').map((hit) => hit.entity), ['p1'])
```

`blobRead()` maps `component.property` to two @yaks/sql expressions:
`expr(owner)` reads the text through the owner's row, for ordinary reads, and
`text(stored)` turns an address already in hand into its text, for the
delete/update triggers that must read the old value and for `@yaks/sqlite`'s
`doc_value` view. Triggers and the FTS content view resolve the same text, so
graph writes, direct SQL writes and index rebuilds use consistent content. Store
the content before inserting a referencing component row. For existing rows and
indexes, see [@yaks/fts](../fts/README.md).

## Binary files

Byte identification lives at `@yaks/blob/identify`, beside the detector it uses.
A portable consumer takes an `ArtifactStore` from its host; it reads artifacts
through `artifactBytes` without loading the detector.

`artifactStore(store)` from `@yaks/blob/identify` returns a function accepting
`(bytes, mediaType)` and resolving to `{ address, media_type, size }` after
storing and verifying the bytes. Known binary signatures determine the media
type. Text with valid UTF-8 keeps a valid declared type; unknown bytes use
`application/octet-stream`:

```ts
import { equal } from '@yaks/testing'
import { artifactBytes } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { fileBlobs } from '@yaks/file/blobs'

let dir = await Deno.makeTempDir()
try {
  let store = fileBlobs(dir)
  let bytes = new Uint8Array([0, 255])
  let artifact = await artifactStore(store)(bytes, 'application/octet-stream')
  equal(artifact.size, 2)
  equal(await artifactBytes(store, artifact), bytes)
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

`artifactBytes(store, artifact)` reads the bytes an artifact row names back:
`undefined` when the store holds nothing under its address, and an error when
the bytes it holds are another size or another SHA-256.

Use a file or object store for arbitrary binary content.
`keep(store, address,
bytes)` performs the store-and-read-back check directly. A
matching existing object needs no write; mismatched bytes cause another write
and a verification failure throws. A backend that cannot overwrite corrupt
content may still fail that repair.

## Reading a zip

`unzip(chunks, max, says?)` (`@yaks/blob/unzip`) reads a zip as it arrives and
yields `{path, bytes}` per file, holding one file at a time. It refuses a path
outside the folder it unpacks into, a password, a compression other than deflate
and anything past `max` bytes. `says` words those refusals for the host's own
people. `unfolded` strips a top folder every file shares. `@yaks/blob/reader` is
the look-then-take byte reader it parses with.

```ts
import { unzip } from '@yaks/blob/unzip'
import { zipped } from './zipped_fixture.ts'
import { equal } from '@yaks/testing'

let bytes = await zipped([{ path: 'index.html', content: 'hi' }])
let paths = []
for await (let file of unzip(new Blob([bytes]).stream(), 100)) {
  paths.push(file.path)
  await new Response(file.bytes.stream).arrayBuffer()
}
equal(paths, ['index.html'])
```

## Attachments

`artifactDoc` declares `artifact { address, media_type, size }` and an
`attachment` component referencing an artifact. An attachment can also record
the provider call ID and revised prompt associated with generation.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { artifactDoc, encode, memoryBlobs } from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'

let vocab = loadVocab([artifactDoc])
let g = graph({ storage: ram(vocab), vocab })
let artifact = await artifactStore(memoryBlobs())(
  encode('Hello'),
  'text/plain',
)
await g.apply([
  { entity: { eid: artifact.address }, artifact },
  {
    entity: { eid: 'a1' },
    attachment: { artifact: artifact.address, name: 'hello.txt' },
  },
])
equal((await g.read('.attachment'))[0].attachment, {
  artifact: artifact.address,
  name: 'hello.txt',
})
```

## Image headers and media types

`sizeOf(bytes)` reads `{ w, h }` from PNG, JPEG, GIF and WebP headers without
bitmap decoding. Unsupported or invalid headers, including zero dimensions,
return `undefined`. `mediaTypeOf(bytes)` names the same four formats from their
signatures (`image/png`, `image/jpeg`, `image/gif`, `image/webp`), and
`undefined` for anything else.

```ts
import { equal } from '@yaks/testing'
import { encode, mediaTypeOf, mimeOf, sizeOf } from '@yaks/blob'
import { contentType } from '@yaks/blob/identify'

let gif = new Uint8Array([...encode('GIF89a'), 2, 0, 3, 0])
equal(sizeOf(gif), { w: 2, h: 3 })
equal(mediaTypeOf(gif), 'image/gif')
equal(await contentType(gif, 'text/plain'), 'image/gif')
equal(await contentType(encode('<svg/>'), 'image/svg+xml'), 'image/svg+xml')
equal(mimeOf('report.pdf'), 'application/pdf')
```

`broken(bytes, type)` says what is wrong with bytes that claim to be a picture
of `type`, as a clause, or `undefined` when they decode as one. A PNG is checked
whole: each chunk's CRC, its header, and its pixel data inflated scanline by
scanline. JPEG, GIF and WebP are checked as far as their headers go, an SVG is
text with an `<svg>` element, and a type nothing here reads passes.

```ts
import { equal } from '@yaks/testing'
import { broken, encode } from '@yaks/blob'

let gif = new Uint8Array([...encode('GIF89a'), 2, 0, 3, 0])
equal(await broken(gif, 'image/png'), 'its bytes are a GIF, not a PNG')
equal(await broken(gif, 'image/gif'), undefined)
equal(
  await broken(encode('<html>'), 'image/svg+xml'),
  'it has no <svg> element',
)
```

## HTTP responses

`served(bytes, { mime?, name?, etag?, cache? }, request)` creates a byte-range
capable HTTP response with `x-content-type-options: nosniff` and an optional
inline filename disposition. Documents keep
`content-security-policy: sandbox;
script-src 'none'`; audio and video keep
their origin with `script-src 'none'` so a browser's native player can fetch
them. A mutable response revalidates. A versioned public response can use
`cache: 'immutable'` for a one-year cache; an app response can use `browser`,
kept a year by the reader's own browser and by no shared cache.
`validator(address, meta)` makes the ETag for bytes and metadata. Scripts are
blocked; the policy does not mean an HTML or SVG document cannot render.
`ranged(bytes, request, headers)` serves the same byte-range behavior when a
caller supplies its own response headers. `servedOpen` and `rangedOpen` accept
an opened object and stream the selected span without loading the whole file;
conditional responses and HEAD need no body read. `mimeOf(name)` gives deployed
files and named uploads one media type lookup. `servedVia(read, meta, request)`
applies the same headers and conditional handling when a cache or another store
supplies the byte response.

```ts
import { equal } from '@yaks/testing'
import {
  address,
  encode,
  ranged,
  served,
  servedOpen,
  servedVia,
  validator,
} from '@yaks/blob'

let bytes = encode('Hello')
let meta = { mime: 'text/plain', etag: await validator(address('Hello'), {}) }
let request = new Request('https://blob.invalid/', {
  headers: { range: 'bytes=1-3' },
})
let response = served(bytes, meta, request)
equal(response.status, 206)
equal(await response.text(), 'ell')
let streamed = await servedOpen(
  {
    size: bytes.length,
    version: 'v1',
    read: async (range) =>
      new Response(range ? bytes.slice(range.from, range.to + 1) : bytes).body!,
  },
  meta,
  request,
)
equal(await streamed.text(), 'ell')
let unchanged = served(
  bytes,
  meta,
  new Request('https://blob.invalid/', {
    headers: { 'if-none-match': meta.etag },
  }),
)
equal(unchanged.status, 304)
let forwarded = await servedVia(
  async (request) => ranged(bytes, request),
  meta,
  request,
)
equal(forwarded.status, 206)
equal(await forwarded.text(), 'ell')
```

## The HTTP endpoints

`@yaks/blob/routes` exports `routes(host, options)` for plugin servers such as
[`yak serve`](../cli/README.md). It mounts its doors under `options.at` (default
`/blob/`):

- `POST /blob` keeps the body's bytes. `content-type` says their type and
  `x-yak-name` their name, percent-encoded.
- `PUT /blob/<sha256>` does the same for bytes hashing to that address, which
  must be 64 lowercase hex digits; either mismatch returns 400.
- `POST /blob/<sha256>` with `{bytes, name, mime}` begins or resumes an
  [upload in parts](#uploads-in-parts) where `options.parts` names a bucket for
  them: it answers `{part, need}`, the part size and the parts still missing,
  until none are, and then it answers as an upload does.
  `PUT
  /blob/<sha256>/<n>` sends part `n`, with `x-yak-state` the SHA-256
  state the bytes before it leave. A door with no bucket for parts answers 501.
- A bare `GET` or `HEAD` redirects to the current representation, which the
  browser keeps for a week. An address its rows name without a representation
  gets one on first read.
- A versioned `GET` or `HEAD` returns bytes and immutable media type and
  filename headers, cached by the browser for a year, while a row still names
  the bytes. Invalid addresses, missing objects and bytes no row names return
  404. The route itself performs no authentication check.
- `GET /blob/zip?q=<query>` or `?eid=<eid>,<eid>` answers every file the rows
  read as the caller name as one zip, `?name=` naming it, where the host's
  `naming` has a `listing`. Each file is streamed from the store in turn, stored
  without compression, in the zip64 form past 4 GB, under the name its row gives
  it. The archive's length and layout follow from the files' names and sizes, so
  a `Range` resumes it, and each file's CRC-32 is kept on its content row once a
  download has read it.

Each upload answers `{eid, attachment, url, mime, bytes}`, with `w` and `h` for
a picture, and the versioned `url` again in `Location`. `eid` is the address and
the content row's eid; `attachment` is the eid of its use, `useOf(eid)`, the row
saying what the bytes are called and what they are. The rows are an `artifact`
and an `attachment` naming it, or the words a host passes as `naming`
(`@yaks/blob/upload` `Naming`). The same bytes again are the same two rows, and
an upload that names nothing keeps the name they had.

App uploads (`app: true` or `naming: uploads`) keep an attachment for each name
and type the bytes are given, so naming them again renames nothing. Both
addresses describe the bytes only from rows the reader sees (`read`, the reader
of each request): a versioned address whose name and type no such row has serves
them as the bare address would, revalidated each time.

Every upload counts streamed body bytes. It returns 413 above the `limit`, above
the `maxLength` of `accepts` (which blobs are taken), or past the `room` a host
says its store has, and 415 for bytes whose type, read off them, `accepts` does
not list. A refusal carries the door's word for it as `code`: `too_large`,
`unsupported_media_type`, `space_full`, `no_bytes` or `upload_gone`.

An upload first checks its proposed rows with
`graph.apply(..., { check: true
})`, then stores/verifies bytes, then applies
the rows. The graph's write rules determine whether the upload is allowed.
`host.who`, when configured, supplies actor attribution as it does for `/apply`.
This route adds no separate upload permission policy. The same write half
without a request is `@yaks/blob/upload` `filed`, for bytes that arrive another
way.

If the final graph write fails, stored content may remain without its rows.
Repeating a successful upload uses the same address and entity IDs.

```json
{
  "use": "@yaks/blob",
  "with": {
    "store": { "via": "file", "dir": "/var/lib/blobs" },
    "limit": 26214400
  }
}
```

`limit` defaults to 25 MiB (`LIMIT`). A composed `yak` host gives the route and
the harness the same artifact store. By default, a file-backed graph keeps
binary artifacts in `images/` beside its database; an in-memory graph keeps them
in memory. The plugin's `store` option changes that store for both. Graph text
properties remain in the SQLite text table. The routes keep bytes in the host's
artifact store (`host.artifacts`), else its blob store (`host.blobs`), and mount
no door when it has neither; they never open a database connection, and they
never build a store from configuration, so a host without files, a Worker, never
loads `@yaks/file/blobs`. A host builds the configured store with
`@yaks/blob/backend`:

- `{ "via": "sqlite" }`: the host's blob store (`host.blobs`). A host using
  `sqliteBlobs(statements)` lends the text table, which rejects invalid UTF-8
  uploads.
- `{ "via": "file", "dir": "..." }`: a directory for binary or text uploads,
  made by the host's `files` (yak.sh gives `@yaks/file/blobs` `fileBlobs`).
  Optional `prefix` and `suffix` surround the address in each filename.
- `{ via: 'object', bucket, prefix? }`: an object-store binding supplied in
  code, not serializable JSON configuration.

The `graph` sub-module keeps marked graph text properties in the host's blob
store (`host.blobs`, supplied by the host). A composed host refuses an invalid
artifact backend at startup.

The representation plugin refuses changes and deletions to representations.
`representation()` derives their identities; `represents()` verifies them. The
`graph` sub-module registers this plugin alongside the body plugin.

```ts
import { equal } from '@yaks/testing'
import { representation, represents } from '@yaks/blob'

let fixed = representation(
  'blob',
  'a'.repeat(64),
  'TEXT/PLAIN; charset=utf-8',
  'notes.txt',
)
equal(represents(fixed.eid, fixed.row), true)
equal(fixed.row.media_type, 'text/plain')
equal(fixed.path, `${'a'.repeat(64)}/${fixed.eid}`)
equal(represents(fixed.eid, { ...fixed.row, name: 'other.txt' }), false)
```

The endpoints can be exercised through their route handlers without starting a
server. The supplied graph registers the package's rules and declarations.

```ts
import { equal } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { address, blobSchema, encode, memoryBlobs } from '@yaks/blob'
import { docs, keywords } from '@yaks/blob/vocab'
import { plugins } from '@yaks/blob/graph'
import { routes } from '@yaks/blob/routes'

let vocab = loadVocab(docs, keywords)
let sql = open(':memory:')
let db = storage(sql, vocab)
for (let statement of [...db.ddl(), ...blobSchema()]) sql.query(statement)
let bytes = memoryBlobs()
let g = graph({
  storage: db,
  vocab,
  plugins: plugins({ vocab, blobs: bytes }),
})
let table = routes({ blobs: bytes, graph: g, artifacts: bytes })
let upload = table.find((route) => route.method == 'PUT')!
let read = table.find((route) => route.method == 'GET')!
let url = `https://blob.invalid/blob/${address('Hello')}`
let response = await upload.handle(
  new Request(url, {
    method: 'PUT',
    body: encode('Hello'),
    headers: { 'content-type': 'text/plain' },
  }),
)
equal(response.status, 200)
equal((await response.json()).bytes, 5)
let versioned = new URL(response.headers.get('location')!, url)
equal((await read.handle(new Request(url))).status, 302)
equal(await (await read.handle(new Request(versioned))).text(), 'Hello')
```

## Bounded text inspection for tools

`valueTools(readEntity)` returns provider-neutral `graph_value_read` and
`graph_value_search` tool declarations with executable `run` functions. Supply
the authorized entity reader used by the application's other graph tools. These
tools accept entity/component/property names, not filesystem paths or raw blob
addresses, and work with any string property. Each `run` answers a model in
text: a first line saying where the piece lies, then the piece itself, never
escaped inside a JSON string. Code reads the same pieces as data through
`valueRange(readEntity)` and `valueSearch(readEntity)`.

Both take `entity`, `component` and `property`. Optional `revision` must match
the SHA-256 of the current UTF-8 text; a mismatch is refused with the current
revision, and says whether the one passed is that revision copied wrong or text
that changed since. Missing, denied or non-text values fail.

- Read uses a zero-based Unicode code-point `start`. `count` defaults to 2048,
  with a maximum of 8192 (`VALUE_LIMIT`). A range (`valueRange`) has `start`,
  `end`, `total`, `revision`, `text` and `next` (null at the end); the tool says
  `[Code points 0 to 2048 of 9000, revision …; next start=2048.]` and then the
  text.
- Search uses a nonempty, case-sensitive literal `query` of at most 256 UTF-16
  code units. `start` skips earlier characters; `limit` defaults to 10 and is at
  most 20. Matches (`valueSearch`) have offsets and excerpts; the tool says a
  line for each, `at 4: A 🌳 tree`, its line breaks shown as spaces. `next` is a
  continuation offset when the match limit was reached, even if no further match
  exists.

Offsets count code points, not grapheme clusters or terminal columns. Both tools
read the entire value before slicing/searching; only the output is bounded.

```ts
import { equal } from '@yaks/testing'
import { address, valueRange, valueSearch, valueTools } from '@yaks/blob'

let reader = async (eid: string) =>
  eid == 'p1' ? { entity: { eid }, post: { body: 'A 🌳 tree' } } : undefined
let revision = address('A 🌳 tree')
let args = { entity: 'p1', component: 'post', property: 'body', revision }
let slice = await valueRange(reader)({ ...args, start: 2, count: 1 })
equal(slice.text, '🌳')
equal(slice.next, 3)
let result = await valueSearch(reader)({ ...args, query: 'tree' })
equal(result.matches[0].offset, 4)
let read = valueTools(reader).find((tool) => tool.name == 'graph_value_read')!
equal(
  await read.run({ ...args, start: 2, count: 1 }),
  `[Code points 2 to 3 of 8, revision ${revision}; next start=3.]\n🌳`,
)
```

## Limits

There is no garbage collection for unreferenced content. Applications own
retention and backups, including separate file or object stores. A database
backup alone cannot restore external bytes.

Removing the plugin leaves stored addresses and content intact, but ordinary
reads need the configured resolver to return text. The underlying table/file
format remains accessible to application code.

## Compatibility

The core keyword, plugin and SQLite store use no platform-specific storage API.
They work wherever the supplied driver and required standard web APIs work. The
bundled filesystem adapter specifically requires Deno filesystem functions; use
another Blobs implementation for Node, browsers or Workers without them.

## Exact versions of a bucket's objects

`@yaks/blob/version` reads a bucket that is being written to.
`versions(bucket,
prefix)` lists its objects in key order, a page at a time,
each with its `size`, `etag` and `uploaded`. `standing(bucket, key)` answers the
version a key holds now. `readVersion(bucket, version)` streams exactly that
version, and throws `ObjectChanged` once the key holds another or `ObjectGone`
once it holds none.

## File retirement

`@yaks/blob/retirement` records unreferenced keys without deleting their bytes.
The host supplies the graph and the byte store. Only an explicit prefix purge
removes owner-private bytes; it skips shared content addresses.
`@yaks/blob/retirement-graph` removes obsolete retirement entries in the same
transaction as a changed file reference.

## An app's files and pictures

- `./file-root`: the bucket prefix an app owns for its lifetime, and the ones
  its releases and declarations sit under
- `./reference-read`: where a reference photo's bytes are kept, and reading them
- `./transform`: a smaller copy of a picture, made by the codec a host binds

## An app's uploads

An app keeps the files its people upload under its own bucket prefix
(`./blob-prefix`). What a host knows of a space or an app, it lends: these
modules import nothing that holds the directory.

- `{ "app": true }` on `./routes`: an app's file door at `./api/blob/` beside
  its pages, in the app's words and held to what its vocab.json takes
- `./uploads`: those words. A queued file's row becomes its attachment in the
  write that stores it, the upload is refused to anyone but who queued it, and
  whether an upload is served is read for many at once
- `./upload-vocab`: `pending_upload`, which every app's store declares, and the
  declarations of the two tools
- `./tools`: `app_upload` and `app_upload_link`, taken by name with a `reach`
  option, the way to the app a call names (`Reach`)
- `./upload-door`: where a link `app_upload_link` signed is redeemed, and
  `./connector-upload`: the ticket it carries
- `./upload-address`: the upload an address names
- `./upload-client-path`: the module and headers a page's client uploads with
- `./upload-erase`: erasing uploads for good, with their sizes and posters.
  `erasedUpload(app, sha)` is the id a backup exclusion names one by
- `./blob-images`: a picture's sizes and crops, made once and kept
- `./blob-posters`, `./stream-posters`, `./poster-backfill`: a video's preview
  picture, framed on request or queued, and the sweep that queues those without
- `./face-input`: the private source a remote inference reads a photo from
- `./space-logo`: a space's logo, posted by a form, resized by the image service
  a host lends and kept at each size it is shown at
- `./form`: a multipart form's parts read as they arrive, so a file in one is
  never held whole

A link that works for whoever holds it (a picture's source for a remote resize,
a video's for a transcoder, an upload) is signed by the `Signer` a host lends
(`./signer`, made by `@yaks/secrets/signed`'s `signer`).
