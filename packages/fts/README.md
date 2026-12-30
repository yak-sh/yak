# @yaks/fts

Full-text search over graph component tables using SQLite FTS5. The package
creates search indexes and maintenance triggers, extends `@yaks/sql` queries
with text matching, and returns ranked results with snippets. It uses a database
connection supplied by the application and opens no storage itself.

A **word index** is an FTS5 table over one component's searchable text, matched
by whole words and prefixes. A **substring index** is an FTS5 trigram table,
matched by any run of characters. **Ranked search** orders what matches by
relevance and returns a **snippet** of each, the text around the words that
matched. The other terms are those of
[@yaks/graph](../graph/README.md#data-model) and [@yaks/sql](../sql/README.md).

## Install

```sh
deno add jsr:@yaks/fts
# or: npx jsr add @yaks/fts
```

## What gets indexed

Mark searchable string properties with `search: true` in the vocabulary:

```json
{
  "$defs": {
    "book": {
      "component": true,
      "type": "object",
      "kind": true,
      "properties": {
        "title": { "type": "string", "search": true },
        "blurb": { "type": "string", "search": true },
        "price": { "type": "number" }
      }
    }
  }
}
```

`fields(vocab)`, available from `@yaks/fts/fields`, selects marked, stored
scalar text properties. That subpath reads vocabulary metadata without loading
the SQL index and query implementations. It excludes computed properties,
references and numbers. Unmarked properties remain readable but are not indexed.
A vocabulary with no searchable properties produces no indexes or results. An
optional `pick(prop)` replaces the default selection predicate; combine it with
`searched(prop)` when narrowing the default.

There is **one index per component**, containing all its selected properties.
For example, `book_fts` contains both `title` and `blurb`. Each is an
external-content FTS5 table: the index stores terms while the original text
remains in the component table. Insert, update and delete triggers keep it
current.

A component can also name text its entities are found by on another component,
with a `search` list: `entry` says `"search": ["content.body"]`. That makes
`entry_fts`, which indexes `content.body` for entities carrying `entry` and for
no other entity carrying `content` (tool results). It reads its text through the
`entry_text` view, which joins the two tables, and two more triggers on `entry`
index text already written when an entity becomes an entry and remove it when it
stops being one. Whichever row a transaction writes second does the indexing, so
the order of a bundle's components does not matter.

A component marked `found: false` (@yaks/vocab) keeps its wearers out of every
word search: a bare word in a query, its ranking and `find()` all leave out an
entity wearing it, while a read that names it still answers it. @yaks/kernel's
`quarantined` is one. Its wearers' text stays indexed, so the mark coming off
finds them again at once; `fields(vocab)` carries those components on each field
as its `not`.

### Finding a whole by its parts

A reference marked `part: true` (@yaks/vocab) says its entity is a part of the
one it names, as `entry.session` does. A query that asks for the whole by its
component (`.session voice`, `voice .session.operator=true`) then matches each
word against the whole's own text or any of its parts' text, so words said in
different entries still find the session. A common word (`what`, `the`) beside a
distinctive one neither filters nor ranks: nearly every whole says it, and
finding that out reads most of an index. Ranked, the wholes their own text finds
come first, then those holding a part with any of the words, best part first.
The entries themselves are a second read: `(telnyx|voice) .entry.session=S-12`.
A caller that means only the whole's own text, as a search of titles does,
selects it by another component it carries: asking for `.session` reads what was
said.

## Substring indexes

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { grams, indexed, pieces, schema, search } from '@yaks/fts'
import { equal } from '@yaks/testing'

let body = { type: 'string', contains: true }
let vocab = loadVocab([{
  $defs: { note: { component: true, properties: { body } } },
}])
let db = open(':memory:')
let store = storage(db, vocab, {
  extend: [search(indexed(vocab), statements(db))],
})
for (let statement of store.ddl()) db.query(statement)
for (let statement of schema(indexed(vocab))) db.query(statement)
graph({ storage: store, vocab }).apply([
  { entity: { eid: 'n1' }, note: { body: 'here be wyrmlings' } },
])

equal(grams(vocab).map((f) => [f.comp, f.prop]), [['note', 'body']])
let found = store.read('.note.body~=yrmling')
equal(found.map((b) => b.entity.eid), ['n1'])
// No text here is longer than `CUT`, so no tail index piece is owed.
equal(pieces(db, indexed(vocab)), false)
```

A `~=` test (`.content.body~=wyrmling`) matches a substring, which a word index
cannot find, so it reads every value it tests. Mark a stored text property
`contains: true` and it keeps a substring index instead: `grams(vocab)` selects
those fields, and `indexed(vocab)` is both lists, what a store builds and its
`search` extension reads. Each component's are one FTS5 trigram index,
`<comp>_trigram`, kept by the same triggers as a word index and filled in
windows by the same `Filler`. It keeps only which rows hold each trigram
(`detail=none`), which keeps it several times smaller than an index that keeps
positions. It holds each text's first MiB (`CUT`), since a row's trigrams are
made inside the write that stores it (about 190 ms a MiB), and a longer text
carries one more trigram (`PAST`).

The rest of a longer text goes in its **tail index**, `<comp>_trigram_tail`, in
pieces of `CUT`, each starting `SPAN - 1` (1,023) characters before the one
before it ends, so any run of `SPAN` characters lies whole in the first `CUT` or
in one piece. The first `pieces(db, fields)` pass with a piece to make creates
the tail index in the same unit. Each pass makes one piece, a window of about
190 ms, and the last piece gets a done row (`DONE`). Until then the text is
**owed**, and a test reads it whole. Run it as an @yaks/sqlite `Chore`; in a
store that runs none, longer texts stay owed. The tail index reads each piece
out of its text through `<comp>_trigram_tail_text`, a view over the table of the
pieces it holds, `<comp>_trigram_piece`, whose ids are `entity * PIECES + i`,
the done row at `i = 0`. A text that changes or goes takes its pieces with it,
and is owed again. `heal` empties a tail index that drifted from its piece table
or whose head index it rebuilt. `adopt` keeps populated, compatible tails and
drops empty or stale ones, which the next `pieces` pass recreates when needed.

The `search` extension answers @yaks/sql's `contains` hook from both: the texts
holding up to `GRAMS` (8) of the trigrams of the needle's first `SPAN`
characters, spread from its start to its end (`grammed`), in their first `CUT`
or a piece, and the owed texts, and whether there are at most `FEW_TEXTS`
(4,000) of them. A read is then driven from those rows, each still tested, so a
needle nothing holds reads only the owed texts. Beside a shape the archetype
index would select by (`.entry !result`), those rows are the candidates, sought
by key and their shape tested, not picked out of every owner of the shape. A
needle more rows hold reads in its own order and stops at its page, as it does
without an index, but tests only the texts the index found: a phrase of common
words has its trigrams in many texts and its substring in few, and testing every
text for it read them all. More than `FEW_TEXTS`, a word index that covers the
property finds the texts holding the needle's whole words in order (`phrased`),
and where those are few they take the trigrams' place: an index scoped to a
component (`entry` for `content.body`) only for a read that requires it, which
@yaks/sql says as `within`. Beside a shape, the walk of the archetype index
tests each owner of the shape for being one of them before any of its rows is
read. A needle shorter than three characters, and a test while `fill` says the
index is still being filled, test every text. Bare words never read a substring
index (`worded(fields)`).

## Creating and searching indexes

Here `db` is @yaks/sql's synchronous `Driver`, which runs a statement with
`query(statement)`, over an in-memory database. The graph's component tables are
created before these indexes.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { fields, find, heal, schema, search } from '@yaks/fts'
import { equal } from '@yaks/testing'
import { compile, screen } from '@yaks/sql'
import { parse } from '@yaks/query'

let title = { type: 'string', search: true }
let book = { component: true, properties: { title, price: { type: 'number' } } }
let vocab = loadVocab([{ $defs: { book } }])
let db = open(':memory:')
let store = storage(db, vocab)
for (let statement of store.ddl()) db.query(statement)
graph({ storage: store, vocab }).apply([
  { entity: { eid: 'book-1' }, book: { title: 'The Hobbit', price: 12 } },
])

let text = fields(vocab)
for (let statement of schema(text)) db.query(statement)
// The row was written before its index existed, so `heal` fills the index.
equal(heal(db, text), ['book_fts'])

let within = screen(parse('.book.price<20'), vocab) ?? undefined
let hits = find(db, text, 'hobbit', { screen: within, limit: 10 })
equal(hits.map((h) => [h.entity, h.snippet]), [
  ['book-1', 'The \x01Hobbit\x02'],
])

let statement = compile(parse('hobbit .book.price<20'), vocab, {
  extend: [search(text)],
})
equal(db.query(statement).length, 1)
```

Each function can be used on its own:

- `fields(vocab, pick?)` selects properties.
- `schema(fields, reads?)` returns SQL statements to create the indexes and
  triggers. It does not populate indexes from existing rows; call `heal()` or
  use `adopt()` for an existing database. A @yaks/sqlite store makes a
  component's table on its first write; given them as its `over`, it makes each
  index with its table. `adopt()`, `heal()` and `find()` pass over an index
  whose table no write has made yet, and a text clause matches nothing there.
- `search(fields, db?)` compiles text clauses into FTS5 membership conditions.
  Pass it through the adapter's `extend` option to enable text clauses in
  ordinary storage reads. Given the database's driver it also orders by
  relevance: `.order=search` puts the closest match first and `.order=-search`
  the weakest, ranking once per query among the rows the rest of it admits. The
  best `RANKED` (1000) are put in order and any past them follow. A window
  (`.limit`, `.after`) of a query with words that states no order is ranked the
  same way: a page of a search is its best rows, never its newest. A first page
  (no `.after`) whose words are all its own clauses, under AND or OR, ranks only
  as many rows as it shows and reads only those, unless the ranking comes up
  short.
- `snapshotSearch(fields, statements, derived?)` compiles the same word clauses
  against the component relations of a snapshot (such as a draft), not the live
  index. It scans searchable text, including resolved blob-backed text, and
  leaves ordering to the query. It does not provide BM25 scores or indexed
  snippets. Its Unicode tokenization can differ from FTS5.
- `find(db, fields, text, options?)` executes a ranked search, reading each
  index's content source off the file. `hits(db, fields, text, options?)` runs
  the same search with the sources it is given, and returns `null` when there
  are no search terms or indexes; `find()` returns `[]` in those cases. Given a
  reader's `scope` and its `vocab`, `find()` ranks only text that reader may
  see, reading a component no table stands for as worn by nobody.

## Matching and ranking

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { fields, find, schema, search } from '@yaks/fts'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let vocab = loadVocab([{
  $defs: {
    book: { component: true, properties: { title } },
    quarantined: { component: true, found: false },
  },
}])
let db = open(':memory:')
let text = fields(vocab)
let store = storage(db, vocab, { extend: [search(text, db)] })
for (let statement of store.ddl()) db.query(statement)
for (let statement of schema(text)) db.query(statement)
let g = graph({ storage: store, vocab })
g.apply([
  { entity: { eid: 'b1' }, book: { title: 'Research methods' } },
  { entity: { eid: 'b2' }, book: { title: 'Research' } },
  { entity: { eid: 'b3' }, book: { title: 'She was researching' } },
])
let found = (words: string) => find(db, text, words).map((h) => h.entity)

equal(found('resear').sort(), ['b1', 'b2', 'b3']) // a prefix
equal(found('"resear"'), []) // quoted: the exact word
equal(found('research')[0], 'b2') // an exact name comes first
equal(store.read('research .order=search')[0].entity.eid, 'b2')

g.apply([{ entity: { eid: 'b3' }, quarantined: {} }])
equal(found('researching'), []) // no word search finds it
```

Words match prefixes. `research` can match `researching`. Quotes require the
exact word or sequence of words. A trailing `*` requests a prefix. Other FTS5
operators are quoted as text. The default tokenizer does not stem words.

The SQL extension ANDs separate text clauses; each clause can match a different
component index on the same entity, so a bare word in a query is a filter. A
ranked `find()`/`hits()` search answers first the rows holding every word within
one component index. For unquoted searches with room under the `limit`, it fills
the rest with the rows holding most of the distinctive words (`keywords`, the
words less the common ones): bm25 ranks the rows holding any of them, and of its
best `WIDE` (3) for each place left, those holding more of the words go first. A
question names its subject in a few of its words, so a search of many words
still answers the rows that say most of them; asking for every word answered
nothing for half of an agent's searches over its own history. Results across
indexes are merged, with one result per entity using its best index score and
corresponding snippet, which marks whichever of the words the row holds.

An exact name comes first, ignoring case. A phrase anywhere in the text comes
next, followed by the words in any order. Within each group, FTS5 `bm25`
supplies the rank, where lower numbers are better matches. bm25 alone would put
a title saying the word twice ahead of a title that is the word. Text kept
outside its row is compared as stored, so a blob-backed body never ranks this
way, and an index holding only such text is not asked for names. Equal matches
go newest first. No recency or popularity weighting is added.

A ranking runs a statement a step, and each statement admits through one index's
screen: a visibility screen reads dozens of sources, and every index's page in
one statement would pass workerd's 100 KB. Each index's page, its tied places
and its exact names are read alone; joining them is arithmetic in JavaScript.

Under the sort plan, the screen's owners that carry an index's component are
listed first, up to `BEARING` (64); SQLite reads them from the smaller side.
With none, the index is not opened; with no more than that, it is asked for
those owners alone, and never seeks the entity of every row holding the words. A
screen made from a disjunction's candidates (@yaks/sql `Selection.whole`) can
only be read whole, so it is read once for the whole ranking and no further than
`PROVE` (1,024) owners: that few take the screen's place, and a wider one opens
every index, whose every match is then tested by key. A ranked first page is one
of the extension's `few` clauses (@yaks/sql `Extension.few`): the statement
reads the page's owners by key, never the disjunction beside them.

A ranking reads a page, not every match: each index hands back only its own best
`limit` admitted rows through FTS5's `order by rank`, which sorts inside the
index, and the names through `^`, newest first, until it has `limit`. A store
that bills by rows read pays for the rows a cursor hands back, so a word in a
thousand rows costs about as much as one in twenty. `limit` defaults to 20 and
snippet `context` defaults to 10 words. `plan: 'index'` keeps these bounded
index pages for stores that bill rows read; `plan: 'sort'` orders relevance and
newest-first ties in one scan an index, avoiding a second prefix expansion at a
tied page boundary. `find()` and the query extension choose the sort plan for a
shared file driver; `hits()` and `ranked()` keep the index plan unless requested
otherwise. With no screen, the sort plan ranks first and tests only its best
rows, two for each place, for a tombstone or a `found: false` mark; when too
many of those are refused to fill the page, it tests every match. An optional
`screen` is SQL selecting the ids of the permitted entities, such as the
statement `screen()` returns above. Ranking reads only the index. Snippets are
cut afterwards for the rows returned, from their text read by key: it is
tokenized and matched in memory, and the excerpt is the window FTS5's
`snippet()` would choose. Asking the index for one merges every posting of every
word again. How many of the words a partly matching row holds is counted in its
text the same way. A text over 64 KiB is excerpted from the 64 KiB around the
longest search phrase found in its first MiB, or from its beginning when that
preview holds none. This bounds display work without changing membership or
rank. `find()` reads each index's declared content source from the schema so a
preview can be sliced before it reaches the full-text virtual table. A caller of
`hits()` can supply the same index-to-source map as `content`; omitting it reads
through the index.

Snippets mark matches with `OPEN` (`\x01`) and `CLOSE` (`\x02`), not HTML.
Renderers must escape the text and add their own highlighting.

## Searching a snapshot

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { fields, snapshotSearch } from '@yaks/fts'
import { equal } from '@yaks/testing'

let title = { type: 'string', search: true }
let vocab = loadVocab([{
  $defs: { book: { component: true, properties: { title } } },
}])
let db = open(':memory:')
let store: ReturnType<typeof storage> = storage(db, vocab, {
  extend: [snapshotSearch(fields(vocab), () => store.statements)],
})
store.install()
graph({ storage: store, vocab }).apply([
  { entity: { eid: 'b1' }, book: { title: 'The Hobbit' } },
])
// No FTS5 table: the clause reads the text itself.
equal(store.read('hobbit').map((b) => b.entity.eid), ['b1'])
```

## Text stored outside the component row

A blob-backed property stores an address in its component table. Supply
`blobRead(vocab)` from `@yaks/blob` as `schema()`'s second argument to index the
resolved text:

```ts
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import {
  blobKeywords,
  blobRead,
  blobs,
  blobSchema,
  sqliteBlobs,
} from '@yaks/blob'
import { adopt, fields, find } from '@yaks/fts'
import { graph } from '@yaks/graph'
import { equal } from '@yaks/testing'

let body = { type: 'string', store: 'blob', search: true }
let vocab = loadVocab([{
  $defs: { post: { component: true, properties: { body } } },
}], [
  blobKeywords,
])
let db = open(':memory:')
let store = storage(db, vocab, { derived: blobRead(vocab) })
for (let s of [...store.ddl(), ...blobSchema()]) db.query(s)
let text = fields(vocab)
adopt(db, text, blobRead(vocab))

let bytes = sqliteBlobs(store.statements)
graph({ storage: store, vocab, plugins: [blobs(vocab, bytes)] }).apply([
  { entity: { eid: 'p1' }, post: { body: 'A long essay.' } },
])
let [hit] = find(db, text, 'essay')
equal(hit.snippet, 'A long \x01essay\x02.')
```

The generated `<comp>_text` view resolves content for snippets and rebuilds. The
triggers resolve both old and new values, so direct SQL writes and graph writes
index the same text. A shared `@yaks/sql` read override must supply
`text(stored)`; a read override with only `expr(owner)` is rejected because a
delete trigger must resolve the old value after the component row changes.

## Maintaining existing indexes

`heal(db, fields, { deep?, fill?, derived? })` compares component row counts
with the FTS index's `_docsize` table and rebuilds inconsistent indexes.
Counting the external-content index itself would only count its source rows. The
default count check cannot detect every form of corruption. `deep: true` adds
FTS5's full integrity check, which is more expensive and suits maintenance runs.
With a `Filler` (below), an inconsistent index is emptied and refilled in
windows instead of rebuilt in one statement, and an index the filler is still
filling is left to it; `derived` is the store's read overrides its triggers read
through. The return value lists rebuilt or refilling indexes; a failed rebuild
throws.

`adopt(db, fields, reads?, options?)` brings an existing database into the
generated layout. It preserves indexes whose columns and content source match,
recreates and rebuilds mismatched indexes, updates changed text views, removes
other triggers referencing these indexes, and calls `heal()` last. It returns
`{ recut, dropped, healed }`. A second call with the same configuration makes no
changes. Review custom triggers before adopting existing indexes.

`{ fill }` hands each index `adopt` would rebuild to a `Filler`, which fills it
in windows behind a cursor instead: `owe(fill)` takes on the emptied index and
returns the cursor expression, and its triggers keep only the rows the cursor
has passed until the filler puts the plain ones in place. `pending(fts)` keeps
an index still being filled guarded on the next call. @yaks/sqlite's owed work
(`filler`) is one; returning undefined rebuilds as before.

`merge(db, fields, sizes?)` does one window of merging an index that deletes
have grown, and answers whether it found one. FTS5 writes a delete as a new
entry and frees the old one only when the segments holding both merge, so an
index gives nothing back until then. A merge starts when the pages outside an
index's largest segment pass both `least` (1,000) and `share` (a quarter) of
that segment; each window writes about `step` (25) pages. Call it until it
answers false, each time in a transaction of its own.

Its first window turns FTS5's automatic merging off for every index, since that
runs inside ordinary writes, hundreds of pages at a time. `merge` then does that
work too, so a host that calls it once keeps calling it. A store it is never
called on keeps FTS5's own merging.

A host that puts `merge` off runs `thin(db, fields, sizes?)` meanwhile. It does
one window of merging a level that has filled with 32 segments, and starts or
continues no merge of a whole index, though a window that finishes its level may
spend the rest of its pages on one already begun. Without it, segments gather
until one ordinary write has to merge the whole level.

A schema installer can use `{ heal: false }` to skip the content census of
retained indexes. Missing indexes and changed views or writers are still
rebuilt; unchanged indexes keep their terms without reading their content:

```ts
import { adopt, fields } from '@yaks/fts'
import { loadVocab } from '@yaks/vocab'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      properties: {
        title: { type: 'string', search: true },
      },
    },
  },
})
let db = open(':memory:')
storage(db, vocab).install()
adopt(db, fields(vocab), {}, { heal: false })
equal(adopt(db, fields(vocab), {}, { heal: false }).recut, [])
db.close()
```

## What it assumes

The SQLite layout used by `@yaks/sql` and `@yaks/sqlite`: `entity.id` is an
integer primary key, `entity.eid` is the public ID, component tables have an
`entity` owner column, and `tombstone` identifies deleted entities. FTS rowids
are the integer owner IDs. Ranked searches exclude tombstoned entities.

`@yaks/sqlite` can create a compatible `doc_fts` index. The generated statements
use `if not exists`; use `adopt()` when an existing index's configuration
differs. For vector similarity ranking, see
[@yaks/embedding](../embedding/README.md).

## Exports

The root module exports field selection (`fields`, `grams`, `indexed`, `worded`,
`searched`, `indexes`, `indexName`, `gramName`, `textName`), DDL and maintenance
(`schema`, `heal`, `adopt`), query integration (`search`), ranked search
(`find`, `hits`), text conversion (`term`, `match`, `OPEN`, `CLOSE`), snapshot
search (`snapshotSearch`), the substring tail index (`pieces`), and their
supporting types, including `Field`, `Hit` and `SearchOpts`. The `Driver` it
runs on is `@yaks/sql`'s.

`fields`, `lexicon`, `lexicons`, `telling`, `terms` and `term` are also subpaths
(`@yaks/fts/lexicon`), which load no SQL.

## Matching without an index

A **lexicon** is the first four letters of each word a store's text holds,
enough to say that a store cannot match some words without asking it.
`lexicon(storage)` from `@yaks/fts/lexicons` keeps the lexicons of many stores,
and `telling` from `@yaks/fts/telling` tells it one store's. While the whole is
owed (`unread`), `whole()` reads it for whoever reaches the keeper, and
`settled(fields)` says the keeper holds it. The `@yaks/fts/graph` facet tells it
the words of each committed write, in a stack whose host lends a `kernel` with
`words`. `prepare(query)` from `@yaks/fts/terms` ranks text already in memory: 0
for the phrase, 1 for every word, 2 for some and 3 for none.

```ts
import { admits, joined, lexemes } from '@yaks/fts/lexicon'
import { prepare } from '@yaks/fts/terms'
import { equal } from '@yaks/testing'

let lexicon = joined(lexemes('Tomato soup'), [])
equal([admits(lexicon, 'tom'), admits(lexicon, 'soup bread')], [true, false])

let search = prepare('tomato soup')
equal(
  ['Tomato soup', 'Soup of tomato', 'Onion soup', 'Bread'].map((t) =>
    search.rank(t)
  ),
  [0, 1, 2, 3],
)
```

## Compatibility

Requires SQLite with FTS5. The package has no runtime-specific storage binding;
the supplied driver determines which runtime it can run in. `find`, `heal` and
`adopt` require synchronous driver methods; generated SQL can be executed
through an asynchronous adapter.
