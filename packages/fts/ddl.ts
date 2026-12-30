// Creating the indexes, and keeping them correct.
//
// One FTS5 index per indexed component, named `<comp>_fts`. Each is an
// external-content index (`content='<comp>'`): it stores the inverted index and
// nothing else, reading the text itself back out of the component's own table,
// so the prose is never stored twice. `content_rowid='entity'` makes the
// index's rowid the component's integer owner column — the entity's id in the
// `entity` table — so a match yields an id the rest of the query already uses,
// and no join is needed to get there.
//
// Three triggers keep each index current. External-content indexes impose one
// rule: a delete must be given exactly the values the matching insert was
// given, or the index keeps terms for text that is no longer there. So both
// sides read the column the same way — the stored text, or '' for a null — and
// an update is written as a delete followed by an insert.
//
// When a column does not hold its own text. @yaks/blob stores a body's SHA-256
// and keeps the prose in a separate table, so a trigger reading the column
// would index the hash and a search would only ever find the body by its title.
// A `text` expression in the store's @yaks/sql `Derived` describes how to
// resolve such a column, and it is applied on both sides:
//
//   - the triggers insert the resolved text, so every write path indexes prose
//     — the plugin's writes, a plain `insert into doc`, a restore;
//   - the index's content source becomes a view that resolves the same way
//     (`<comp>_text`), because FTS5 reads the content back for `snippet()` and
//     for `rebuild`, and both would otherwise see the hash.
//
// Resolving inside a trigger is sound because a blob is immutable and
// content-addressed: the text a hash stands for is the same when the delete
// trigger reads it as when the insert trigger did, which is all the rule above
// requires. And a body written in the same transaction is already stored — the
// bytes are inserted before the row that references them.
//
// An index read on behalf of another component (`entry` found by
// `content.body`) covers only the entities carrying that component. Its view
// joins the two tables, and its triggers fire on both: a write to the text
// indexes it when the entity already is one, and the entity becoming one (or
// ceasing to be) indexes the text already there (or removes it). Whichever of
// the two rows a transaction writes second is the one that indexes, so an
// entity is indexed once however its bundle's components are ordered.
//
// `heal()` is the other half. An index that has drifted from its table (a
// trigger that did not run, a file restored around it) returns wrong results
// quietly, so it is checked and rebuilt rather than trusted.
//
// `adopt()` is for a database that already has search objects — created by an
// earlier version of this package, or by an application before it used one. It
// makes what is there match what `schema()` returns, keeping an index whose
// columns already match (its terms need no re-indexing) and re-creating one
// that does not, and it drops any other trigger that writes into one of these
// indexes: an external-content index has exactly three writers, and a fourth
// double-counts every row.

import type { Vocab } from '@yaks/vocab'
import {
  columnsOf,
  type Field,
  type Index,
  indexes,
  piecesOf,
  tableOf,
  tailOf,
  textName,
  viewOf,
  worded,
} from './fields.ts'
import {
  among,
  and,
  as,
  catalogue,
  col,
  count,
  type CreateTable,
  type CreateTrigger,
  type CreateView,
  type CreateVirtual,
  type Derived,
  type Driver,
  type Drop,
  eq,
  erect,
  exists,
  type Expr,
  field,
  fn,
  ge,
  gt,
  type Insert,
  join,
  le,
  lit,
  lt,
  not,
  op,
  or,
  render,
  select,
  type Stmt,
  sub,
  table,
  tableAsWritten,
  val,
  type Write,
} from '@yaks/sql'

// FTS views already name their inputs by stored column name.
let contentTable = (name: string, as?: string) => ({
  t: 'table' as const,
  name,
  as,
  physical: true,
})

// How one column of `comp` reads as text, given the expression for its stored
// value: through the registered `text` expression where there is one, else as
// stored, which is every ordinary column. A substring index reads it `cut`.
let reader =
  (ix: Index, derived: Derived) => (prop: string, stored: Expr): Expr => {
    let text = whole(ix, derived)(prop, stored)
    return ix.trigram ? cut(text) : text
  }

// How one column of `comp` reads as its whole text, uncut.
let whole =
  (ix: Index, derived: Derived) => (prop: string, stored: Expr): Expr =>
    derived[`${ix.comp}.${prop}`]?.text?.(stored) ?? stored

/** How much of a text a substring index holds: its first mebibyte. One row's
 * trigrams are made inside the write that stores it, about 190 ms a MiB, and
 * the box's transcripts hold texts of 33 MB. The 50 past it hold 278 MB of
 * their 2.2 GB. */
export let CUT = 1 << 20

/** The trigram a substring index holds for a text longer than {@link CUT}:
 * three private-use characters, which no needle holds (a `~=` needle is
 * ASCII), so a test reads each such row whole, as well as the ones its
 * needle's trigrams find, until the text's tail index holds every piece of
 * the rest. */
export let PAST = '\u{F8FF}\u{F8FF}\u{F8FF}'

/** The trigram a tail index holds in a text's done row, once it holds every
 * piece of the text. */
export let DONE = '\u{F8FE}\u{F8FE}\u{F8FE}'

/** The rows a tail index keeps for each text: an entity's are
 * `entity * PIECES + i`, its `i`th piece, and its done row at 0. A SQLite
 * text holds at most 10^9 bytes, 954 pieces of {@link CUT}. */
export let PIECES = 1 << 10

/** The longest run of a text one of its pieces is sure to hold whole: each
 * starts SPAN - 1 characters before the one before it ends. A test asks for
 * the trigrams of its needle's first SPAN characters (./compile.ts). */
export let SPAN = 1 << 10

// A text as a substring index holds it: its first CUT characters, then PAST
// when there were more.
let cut = (text: Expr): Expr =>
  op(
    '||',
    fn('substr', text, lit(1), lit(CUT)),
    fn('iif', gt(fn('length', text), lit(CUT)), lit(PAST), lit('')),
  )

// Row `id` of a tail index, out of `text`: the done row's marker, or a piece,
// the CUT characters after the one before it, and the SPAN - 1 before them.
let piece = (id: Expr, text: Expr): Expr => {
  let i = op('%', id, lit(PIECES))
  let start = op('-', op('*', i, lit(CUT)), lit(SPAN - 2))
  return fn(
    'iif',
    eq(i, lit(0)),
    lit(DONE),
    fn('substr', text, start, lit(CUT + SPAN - 1)),
  )
}

// The rows of a tail index or its piece table that are `entity`'s text's.
let pieceOf = (entity: Expr): Expr =>
  and(
    ge(col('id'), op('*', entity, lit(PIECES))),
    lt(col('id'), op('*', op('+', entity, lit(1)), lit(PIECES))),
  )

// A substring index's tail index: its piece table, the view reading each
// piece out of its text, the index, and the triggers that drop a text's
// pieces when it changes or goes. The first window of `pieces` raises the
// tail index, so a write of short text pays only for the head index.
let tail = (
  ix: Index,
  derived: Derived,
): (CreateTable | CreateView | CreateVirtual | CreateTrigger)[] => {
  let { comp, props } = ix, columns = columnsOf(ix)
  let fts = tailOf(ix), list = piecesOf(ix)
  let text = (p: string, row?: string, column = field(p)) =>
    fn('coalesce', whole(ix, derived)(p, col(column, row)), lit(''))
  let gone: Write[] = [
    {
      t: 'insert',
      into: fts,
      cols: [fts, 'rowid', ...columns],
      q: select({
        cols: [
          lit('delete'),
          col('id'),
          ...props.map((p) => piece(col('id'), text(p, 'old'))),
        ],
        from: table(list),
        where: pieceOf(col('entity', 'old')),
      }),
    },
    { t: 'delete', from: list, where: pieceOf(col('entity', 'old')) },
  ]
  let trigger = (
    event: 'update' | 'delete',
    when?: Expr,
  ): CreateTrigger => ({
    t: 'create trigger',
    name: `${fts}_${event}`,
    ifNot: true,
    timing: 'after',
    event,
    on: comp,
    ...when && { when },
    body: gone,
  })
  return [
    {
      t: 'create table',
      name: list,
      ifNot: true,
      cols: [{ name: 'id', type: 'integer', pk: true }],
    },
    {
      t: 'create view',
      name: textName(fts),
      ifNot: true,
      q: select({
        cols: [
          as(col('id', 'p'), 'id'),
          ...props.map((p, i) =>
            as(piece(col('id', 'p'), text(p, 'c', columns[i])), columns[i])
          ),
        ],
        from: table(list, 'p'),
        joins: [join(
          contentTable(comp, 'c'),
          eq(col('entity', 'c'), op('/', col('id', 'p'), lit(PIECES))),
        )],
      }),
    },
    {
      t: 'create virtual table',
      name: fts,
      ifNot: true,
      using: 'fts5',
      args: [
        ...columns,
        ['content', textName(fts)],
        ['content_rowid', 'id'],
        ...GRAMS,
      ],
    },
    trigger(
      'update',
      or(
        ...props.map((p) =>
          op('is not', col(field(p), 'old'), col(field(p), 'new'))
        ),
      ),
    ),
    trigger('delete'),
  ]
}

// Empty a tail index: every text it held pieces of is owed again.
let forget = (db: Driver, ix: Index) => {
  db.query(command(tailOf(ix), 'delete-all'))
  db.query({ t: 'delete', from: piecesOf(ix) })
}

// Whether the file holds a table, view or index by this name.
let holds = (db: Driver, name: string): boolean =>
  catalogue(db).some((o) => o.name == name)

/**
 * Make the next piece of the first text a substring index holds only the
 * first {@link CUT} of, and its done row with its last: one window of the
 * work a long text's write leaves, about 190 ms for a piece. Run it in a
 * unit of its own, as @yaks/sqlite's owed work does (`Chore`). False when
 * no standing head index holds text that still owes pieces.
 */
export let pieces = (
  db: Driver,
  fields: Field[],
  derived: Derived = {},
): boolean => {
  for (let ix of standing(db, fields)) {
    if (!ix.trigram || !holds(db, tableOf(ix))) continue
    let head = tableOf(ix), fts = tailOf(ix), list = piecesOf(ix)
    let raised = holds(db, fts)
    let [owed] = db.query(select({
      cols: [as(col('rowid'), 'entity')],
      from: table(head),
      where: and(
        op('match', col(head), val(`"${PAST}"`)),
        ...raised
          ? [
            not(exists(select({
              cols: [lit(1)],
              from: table(list),
              where: eq(col('id'), op('*', col('rowid', head), lit(PIECES))),
            }))),
          ]
          : [],
      ),
      order: [col('rowid')],
      limit: lit(1),
    }))
    if (!owed) continue
    let at = Number(owed.entity) * PIECES
    let last = raised
      ? db.query(select({
        cols: [as(fn('max', col('id')), 'last')],
        from: table(list),
        where: pieceOf(val(Number(owed.entity))),
      }))[0].last
      : null
    if (!raised) erect(db, tail(ix, derived))
    let i = last == null ? 1 : Number(last) - at + 1
    let [{ size }] = db.query(select({
      cols: [as(
        fn(
          'max',
          ...ix.props.map((p) =>
            fn('length', whole(ix, derived)(p, col(field(p))))
          ),
        ),
        'size',
      )],
      from: table(ix.comp),
      where: eq(col('entity'), val(Number(owed.entity))),
    }))
    let ids = (i + 1) * CUT >= Number(size) ? [at + i, at] : [at + i]
    db.query({
      t: 'insert',
      into: list,
      cols: ['id'],
      rows: ids.map((id) => [val(id)]),
    })
    db.query({
      t: 'insert',
      into: fts,
      cols: ['rowid', ...columnsOf(ix)],
      q: select({
        cols: [col('id'), ...columnsOf(ix).map((p) => col(p))],
        from: table(textName(fts)),
        where: among(col('id'), ids.map((id) => val(id))),
      }),
    })
    return true
  }
  return false
}

/**
 * Take one piece of these entities' texts out of a tail index, the reverse of
 * {@link pieces}: a long text about to be cleared leaves a piece to a unit,
 * where the trigger would take every piece out inside the write that clears
 * it. The done row stays for that write, so `pieces` does not make them again;
 * until then a test may miss what the text held past its first {@link CUT}.
 * False when none is left.
 */
export let unpiece = (
  db: Driver,
  fields: Field[],
  eids: string[],
): boolean => {
  let owners = db.query(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), eids.map((eid) => val(eid))),
  })).map((r) => Number(r.id))
  for (let ix of standing(db, fields)) {
    if (!ix.trigram || !holds(db, tailOf(ix))) continue
    let fts = tailOf(ix), list = piecesOf(ix)
    for (let owner of owners) {
      let [{ last }] = db.query(select({
        cols: [as(fn('max', col('id')), 'last')],
        from: table(list),
        where: pieceOf(val(owner)),
      }))
      if (last == null || Number(last) == owner * PIECES) continue
      let mine = eq(col('id'), val(Number(last)))
      db.query({
        t: 'insert',
        into: fts,
        cols: [fts, 'rowid', ...columnsOf(ix)],
        q: select({
          cols: [
            lit('delete'),
            col('id'),
            ...columnsOf(ix).map((p) => col(p)),
          ],
          from: table(textName(fts)),
          where: mine,
        }),
      })
      db.query({ t: 'delete', from: list, where: mine })
      return true
    }
  }
  return false
}

// An FTS5 command: a row written to the index's own hidden column.
let command = (fts: string, word: string, rank?: number): Insert => ({
  t: 'insert',
  into: fts,
  cols: rank == null ? [fts] : [fts, 'rank'],
  rows: [[lit(word), ...(rank == null ? [] : [lit(rank)])]],
})

/** When {@link merge} starts, and how much one window of it does. */
export type Merging = {
  /** pages a window writes */
  step: number
  /** pages outside the largest segment, below which an index is left alone */
  least: number
  /** those pages as a share of the largest segment's, below which it is too */
  share: number
}
export let MERGING: Merging = { step: 25, least: 1000, share: 0.25 }

type Segment = { id: number; first: number; last: number }
// A level's segments, of which a merge begun is still reading the first
// `merging`.
type Level = { merging: number; segments: Segment[] }

// An index's levels, from the one row FTS5 keeps its structure in. The row is
// a 4-byte cookie, a 4-byte mark where the index keeps secure deletes, then
// varints (SQLite's fts5_index.c, "Structure record").
let levelsOf = (db: Driver, fts: string): Level[] => {
  let [row] = db.query(select({
    cols: [col('block')],
    from: table(`${fts}_data`),
    where: eq(col('id'), lit(10)),
  }))
  let block = row?.block as Uint8Array | undefined
  if (!block) return []
  let marked = block[4] == 0xff && block[5] == 0 && block[6] == 0 &&
    block[7] == 1
  let at = marked ? 8 : 4
  let next = () => {
    let n = 0
    for (let i = 0; i < 9; i++) {
      let byte = block[at++]
      if (i == 8) return n * 256 + byte
      n = n * 128 + (byte & 127)
      if (byte < 128) break
    }
    return n
  }
  let levels = next()
  next() // segments in all
  next() // the write counter
  return Array.from({ length: levels }, () => {
    let merging = next(), count = next()
    let segments = Array.from({ length: count }, () => {
      let segment = { id: next(), first: next(), last: next() }
      if (marked) { for (let i = 0; i < 5; i++) next() }
      return segment
    })
    return { merging, segments }
  })
}

let pagesOf = (s: Segment) => s.last ? s.last - s.first + 1 : 0

// The level FTS5's next `merge` step works on (its `fts5IndexMerge`): the one
// with the most segments, looking no higher than the first with a merge begun,
// which counts for what that merge reads.
let nextLevel = (levels: Level[]) => {
  let most = 0, found: Level | undefined
  for (let level of levels) {
    let n = level.merging || level.segments.length
    if (n > most) [most, found] = [n, level]
    if (level.merging) break
  }
  return {
    holds: found?.segments.length ?? 0,
    inputs: found?.segments.slice(0, found.merging) ?? [],
  }
}

// FTS5's settings for merging inside whatever write comes next. `automerge`
// can be off. `crisismerge` cannot: a level that reaches that many segments is
// merged whole by the write that filled it, counting those a merge begun is
// still reading, so at FTS5's 16 a long merge sets it off. At its most, 1999,
// an index left unmerged runs out of segments and refuses writes. 64 is past
// what one whole merge reads on the box (26 segments), and FTS5's `merge`
// takes up a lower level once it holds more segments than that.
let OWN: [string, number][] = [['automerge', 0], ['crisismerge', 64]]
let automatic = (db: Driver, fts: string): boolean => {
  let set = new Map(
    db.query(select({
      cols: [col('k'), col('v')],
      from: table(`${fts}_config`),
    })).map((r) => [r.k, Number(r.v)]),
  )
  return OWN.some(([k, v]) => set.get(k) !== v)
}

// Every index of `fields` the file holds, a substring index's tail beside it.
let raisedOf = (db: Driver, fields: Field[]): string[] =>
  standing(db, fields)
    .flatMap((ix) => [tableOf(ix), ...ix.trigram ? [tailOf(ix)] : []])
    .filter((fts) => holds(db, fts))

/**
 * Turn FTS5's automatic merging off for every index that has it on, put off
 * the merging it forces on a crowded level, and answer whether any index
 * needed it. That merging runs inside whichever write comes next,
 * hundreds of pages at a time, and goes on with a merge {@link merge} began.
 * A host that calls this calls `merge` too, which does the work instead.
 */
export let manual = (db: Driver, fields: Field[]): boolean => {
  let own = raisedOf(db, fields).filter((fts) => automatic(db, fts))
  for (let fts of own) {
    for (let [k, v] of OWN) db.query(command(fts, k, v))
  }
  return own.length > 0
}

// The segments on one level that FTS5's own `merge` takes up (its `usermerge`
// default).
let CROWD = 4

// The segments on one level at which {@link thin} merges it: half of what FTS5
// forces a merge at, and more than a merge of a whole index reads.
let FULL = 32

// The first index that needs merging, and whether as a whole. One of FULL
// segments or more has its crowded levels merged first, so that a merge of the
// whole never reads as many, and `thin` never takes one up.
let crowded = (
  db: Driver,
  fields: Field[],
  { least, share }: Merging,
) => {
  for (let fts of raisedOf(db, fields)) {
    let levels = levelsOf(db, fts)
    let pages = levels.flatMap((l) => l.segments.map(pagesOf))
    let most = Math.max(0, ...levels.map((l) => l.segments.length))
    let begun = levels.some((l) => l.merging)
    let largest = Math.max(0, ...pages)
    let rest = pages.reduce((sum, n) => sum + n, 0) - largest
    let whole = !begun && rest >= least && rest >= largest * share &&
      (pages.length < FULL || most < CROWD)
    if (begun || whole || most >= CROWD) {
      return { fts, whole, inputs: nextLevel(levels).inputs }
    }
  }
}

// The first index whose next merge step is on a level of FULL segments. Those
// that came after a merge of the level began count too, as they do for the merge
// FTS5 forces: what a window has left over can begin one on a level of fewer.
let full = (db: Driver, fields: Field[]) => {
  for (let fts of raisedOf(db, fields)) {
    let { holds, inputs } = nextLevel(levelsOf(db, fts))
    if (holds >= FULL) return { fts, inputs }
  }
}

// FTS5 keeps page `p` of segment `s` at rowid `s * SEGMENT + p`.
let SEGMENT = 2 ** 37

/**
 * Read the pages the next window of {@link merge} will, so that it finds them
 * in memory and holds the write lock for less time. Run it before the window's
 * unit (`Chore.ready`). It takes each segment's share of the window by its
 * size, and half as much again, since the shares are not exact. `thinning`
 * reads for {@link thin}'s next window instead.
 */
export let ahead = (
  db: Driver,
  fields: Field[],
  bounds: Merging = MERGING,
  thinning = false,
): void => {
  let found = thinning ? full(db, fields) : crowded(db, fields, bounds)
  if (!found) return
  let inputs = found.inputs.filter((s) => s.last)
  let size = (s: { first: number; last: number }) => s.last - s.first + 1
  let total = inputs.reduce((sum, s) => sum + size(s), 0)
  for (let s of inputs) {
    let n = Math.ceil(size(s) / total * bounds.step * 1.5) + 2
    let from = s.id * SEGMENT + s.first
    db.query(select({
      cols: [as(fn('sum', fn('length', col('block'))), 'bytes')],
      from: table(`${found.fts}_data`),
      where: and(
        op('>=', col('id'), val(from)),
        op('<=', col('id'), val(Math.min(from + n, s.id * SEGMENT + s.last))),
      ),
    }))
  }
}

/**
 * Do one window of merging the first index that needs it. FTS5 writes a
 * delete as a new entry, and drops it and the entry it cancels only when the
 * segments holding them merge, so an index grows as its text is deleted until
 * this gives the space back. A merge begun is finished first; one is begun
 * when the pages outside an index's largest segment pass {@link Merging}'s
 * bounds. Run it in a unit of its own, as @yaks/sqlite's owed work does
 * (`Chore`). False when no index needs it.
 *
 * The first window turns FTS5's automatic merging off ({@link manual}), so
 * these windows merge a crowded level too, which is the work it did.
 */
export let merge = (
  db: Driver,
  fields: Field[],
  bounds: Merging = MERGING,
): boolean => {
  if (manual(db, fields)) return true
  let found = crowded(db, fields, bounds)
  if (!found) return false
  // A negative count begins a merge of every segment; a positive one goes on
  // with a merge begun, or merges a crowded level.
  let { fts, whole } = found
  db.query(command(fts, 'merge', whole ? -bounds.step : bounds.step))
  return true
}

/**
 * Do one window of merging a level that has filled with segments, and nothing
 * else: it begins no merge of a whole index, and goes on with none. A host that
 * holds {@link merge} off runs this meanwhile. With FTS5's automatic merging off
 * ({@link manual}), segments otherwise gather until one ordinary write has to
 * merge the level whole. A window that finishes its level may spend what is
 * left of it on a merge begun. False when no level is full.
 */
export let thin = (
  db: Driver,
  fields: Field[],
  bounds: Merging = MERGING,
): boolean => {
  let found = full(db, fields)
  if (!found) return false
  db.query(command(found.fts, 'merge', bounds.step))
  return true
}

// How a substring index tokenizes: every three characters, case folded, and
// only which rows hold each (`detail=none`), not where. A test then reads
// the rows holding all of a needle's trigrams (`grammed`). On the box's
// transcripts that keeps the index at half the size of the text it covers,
// where positions would make it 2.4 times the text.
let GRAMS: [string, string][] = [['tokenize', 'trigram'], ['detail', 'none']]

// The trigger names an index owns: three on its text's table, and two more on
// `on` for a scoped one.
let TRIGGERS = ['insert', 'delete', 'update']
let SCOPED = ['join', 'leave']
let owned = (ix: Index): string[] =>
  [...TRIGGERS, ...ix.on ? SCOPED : []].map((s) => `${tableOf(ix)}_${s}`)

// What an index reads its content back through: the component table, or its
// text view where a column must be resolved, the text is read on behalf of
// another component, or a substring index holds it cut.
let sourceOf = (ix: Index, derived: Derived): string =>
  ix.on || ix.trigram ||
    ix.props.some((p) => derived[`${ix.comp}.${p}`]?.text)
    ? viewOf(ix)
    : ix.comp

// One index and the triggers keeping it, plus the view it reads its content
// back through when any of its columns has to be resolved or it is read on
// behalf of another component. An index being filled in windows (`Filler`)
// has triggers that keep only the rows its `cursor` has passed: a row ahead of
// it is read as it stands when its window comes, and deleting a row the index
// never held would corrupt it.
let index = (ix: Index, derived: Derived, cursor?: Expr): Stmt[] => {
  let { comp, props, on } = ix, columns = columnsOf(ix)
  let fts = tableOf(ix)
  let read = reader(ix, derived)
  // The values a trigger inserts: the column read as text, or '' for a null —
  // the index never holds a null term, and the delete side must mirror the
  // insert side exactly.
  let side = (row: string, named = props.map(field)) =>
    props.map((p, i) => fn('coalesce', read(p, col(named[i], row)), lit('')))
  let add = (row: string): Insert => ({
    t: 'insert',
    into: fts,
    cols: ['rowid', ...columns],
    rows: [[col('entity', row), ...side(row)]],
  })
  let drop: Insert = {
    t: 'insert',
    into: fts,
    cols: [fts, 'rowid', ...columns],
    rows: [[lit('delete'), col('entity', 'old'), ...side('old')]],
  }
  // The text a scoped entity already holds, as it joins or leaves `on`.
  let held = (row: 'new' | 'old', first: Expr[]): Insert => ({
    t: 'insert',
    into: fts,
    cols: [...(row == 'old' ? [fts] : []), 'rowid', ...columns],
    q: select({
      cols: [...first, col('entity', row), ...side('c', columns)],
      from: contentTable(comp, 'c'),
      where: eq(col('entity', 'c'), col('entity', row)),
    }),
  })
  // The text's own triggers, which for a scoped index fire only for an entity
  // that already carries `on`.
  let guard = (over: string, event: CreateTrigger['event']) => {
    let row = event == 'delete' ? 'old' : 'new'
    let scoped = on && over == comp
      ? exists(select({
        cols: [lit(1)],
        from: table(on),
        where: eq(col('entity', on), col('entity', row)),
      }))
      : undefined
    let passed = cursor && le(col('entity', row), cursor)
    let when = scoped && passed ? and(scoped, passed) : scoped ?? passed
    return when ? { when } : {}
  }
  let trigger = (
    what: string,
    event: CreateTrigger['event'],
    over: string,
    body: Insert[],
  ): CreateTrigger => ({
    t: 'create trigger',
    name: `${fts}_${what}`,
    ifNot: true,
    timing: 'after',
    event,
    on: over,
    ...guard(over, event),
    body,
  })
  // Where FTS5 reads a column back from: the component table itself, or the
  // view that resolves it. `<name>_text` is this package's own name,
  // deliberately not @yaks/sqlite's `doc_value` — that view is the read source
  // for whole `doc` rows, and a narrower view taking its place under
  // `if not exists` would hide the columns a query needs.
  let content = sourceOf(ix, derived)
  return [
    ...(content == comp ? [] : [view(ix, derived)]),
    {
      t: 'create virtual table',
      name: fts,
      ifNot: true,
      using: 'fts5',
      args: [
        ...columns,
        ['content', content],
        ['content_rowid', 'entity'],
        ...ix.trigram ? GRAMS : [],
      ],
    },
    trigger('insert', 'insert', comp, [add('new')]),
    trigger('delete', 'delete', comp, [drop]),
    trigger('update', 'update', comp, [drop, add('new')]),
    // The entity becoming one of `on`, or ceasing to be one, with its text
    // already written.
    ...on
      ? [
        trigger('join', 'insert', on, [held('new', [])]),
        trigger('leave', 'delete', on, [held('old', [lit('delete')])]),
      ]
      : [],
  ]
}

// The view presenting an index's columns as text, joined to `on` for a scoped
// one.
let view = (ix: Index, derived: Derived): CreateView => {
  let { comp, props, on } = ix, columns = columnsOf(ix)
  let read = reader(ix, derived)
  let c = on ? 'c' : undefined
  return {
    t: 'create view',
    name: viewOf(ix),
    ifNot: true,
    q: select({
      cols: [
        as(col('entity', c), 'entity'),
        ...props.map((p, i) => as(read(p, col(columns[i], c)), columns[i])),
        as(col('entity', c), 'rowid'),
      ],
      from: contentTable(comp, c),
      joins: on
        ? [
          join(
            contentTable(on, 'o'),
            eq(col('entity', 'o'), col('entity', 'c')),
          ),
        ]
        : [],
    }),
  }
}

// The search schema installed on write, as statements in the order they
// must run: per index, its text view where one is needed, then the index and
// its triggers. Run them after the component tables exist — an
// external-content index names the table it mirrors. `derived` is the store's
// read overrides (@yaks/sql `Derived`): a column whose stored value is not its
// text (@yaks/blob `blobRead` registers one per body) is indexed through its
// `text` expression, which resolves the old and new values without re-reading
// the owner row. An override with no `text` would index the stored value, so it
// is refused.
export let schema = (
  fields: Field[],
  derived: Derived = {},
  vocab?: Vocab,
): Stmt[] => {
  for (let { comp, prop } of fields) {
    let key = `${comp}.${prop}`
    if (derived[key] && !derived[key].text) {
      throw new Error(
        `FTS ${key}: read override needs a stored-value text expression`,
      )
    }
  }
  return indexes(fields, vocab).flatMap((ix) => index(ix, derived))
}

/**
 * The text every index reads, one select per index: its properties off the
 * table or view it is kept from, the way its triggers read them. What a
 * whole-store pass over the indexed text reads (./lexicon.ts). Given the
 * file, only the indexes whose tables it holds.
 */
export let sources = (
  fields: Field[],
  derived: Derived = {},
  db?: Driver,
): Stmt[] =>
  (db ? standing(db, worded(fields)) : indexes(worded(fields))).map((ix) => {
    let source = sourceOf(ix, derived)
    return select({
      cols: ix.props.map((p, i) =>
        as(col(source == ix.comp ? field(p) : columnsOf(ix)[i]), p)
      ),
      from: table(source),
    })
  })

/**
 * The text of every index standing in the file, a row of it at a time: its
 * indexed properties' values, read as its triggers read them
 * ({@link sources}). For a pass over all indexed text, which may stop early.
 */
export let indexedText = function* (
  db: Driver,
  fields: Field[],
  derived: Derived = {},
): Generator<string[]> {
  for (let stmt of sources(fields, derived, db)) {
    for (let row of db.query(stmt)) {
      yield Object.values(row).filter((v) => typeof v == 'string')
    }
  }
}

// The indexes of `fields` whose tables the file holds. A store makes a
// component's table the first time a write names it (@yaks/sqlite), and an
// index with it; until then there is nothing to index, adopt or heal.
// `made` also counts an index that stands without its tables, which is not
// one waiting for a write but one whose table something else dropped.
let standing = (db: Driver, fields: Field[], made = false): Index[] => {
  let tables = new Set(
    catalogue(db).filter((o) => o.type == 'table').map((o) => o.name),
  )
  return indexes(fields, db.stored?.v).filter((ix) =>
    tables.has(ix.comp) && (!ix.on || tables.has(ix.on)) ||
    made && tables.has(tableOf(ix))
  )
}

// Is index `fts` still consistent with the table `of` it holds a row for
// each row of? Two checks, the cheap one first: does it hold one row per row
// of the table (a tail index's of its piece table), and does FTS5's
// own integrity check pass. Returns a description of the problem, or undefined
// for a healthy index.
//
// The row count is read from the index's `_docsize` shadow table, never as
// `count(*)` over the index itself: for an external-content index SQLite
// computes that count from the table it mirrors, so it would agree with the
// table by construction and never notice a row the triggers missed.
//
// Start-up asks only for the row count. FTS5's own integrity check reads both
// shadow tables in full — 0.4s on a thirty-thousand-row index, seconds on a
// larger one — to detect damage no writer of ours can cause, so it runs only
// when a caller asks for it (`deep: true`), never on the pass a command line
// makes on its way in. The row count is what catches the drift a missed
// trigger leaves behind, which is the damage that actually happens.
//
// A scoped index holds one row per entity carrying both components, so its
// rows are counted through its view's join rather than off the text's table.
// Both counts belong to one statement's read snapshot: a writer committing
// between separate reads would make a whole index look incomplete and cause
// a needless rebuild, holding the writer for the entire transcript archive.
let fault = (
  db: Driver,
  fts: string,
  of: string,
  deep: boolean,
): string | undefined => {
  let rows = (t: string) => sub(select({ cols: [count()], from: table(t) }))
  try {
    let counts = db.query(select({
      cols: [
        as(rows(`${fts}_docsize`), 'indexed'),
        as(rows(of), 'held'),
      ],
    }))[0]
    let indexed = Number(counts.indexed), held = Number(counts.held)
    if (indexed != held) return `${fts} holds ${indexed} of ${held} rows`
    if (deep) db.query(command(fts, 'integrity-check', 1))
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

// What an index is checked against: a row for each of its component's, or of
// its view's join for a scoped one.
let heldOf = (ix: Index): string => ix.on ? viewOf(ix) : ix.comp

export type HealOpts = {
  // also run FTS5's own integrity check, not just the row count (default
  // false) — it reads the whole index, so it suits a maintenance pass rather
  // than start-up
  deep?: boolean
  /** Who refills a drifted index in windows, rather than `rebuild`ing it in
   * one statement. An index it is filling already holds only the rows its
   * cursor has passed, so it is left to it. */
  fill?: Filler
  /** The store's read overrides, which the triggers of an index being
   * refilled read its columns through (`schema`). */
  derived?: Derived
}

// Check every index and rebuild the ones that have drifted, or have `fill`
// refill them; returns the names of the indexes rebuilt or owed (usually
// none). A rebuild that does not fix the problem throws an error naming both
// results — the first reports what was wrong, the second whether the damage
// extends beyond the index.
export let heal = (
  db: Driver,
  fields: Field[],
  opts: HealOpts = {},
): string[] => {
  let deep = opts.deep ?? false
  let derived = opts.derived ?? {}
  let healed: string[] = []
  for (let ix of standing(db, fields, true)) {
    let fts = tableOf(ix)
    if (opts.fill?.pending(fts)) continue
    let before = fault(db, fts, heldOf(ix), deep)
    // A tail index is checked against its piece table, and emptied when it
    // drifted or its substring index did, its texts owed again.
    if (ix.trigram && holds(db, tailOf(ix))) {
      let drifted = !before && fault(db, tailOf(ix), piecesOf(ix), deep)
      if (before || drifted) forget(db, ix)
      if (drifted) healed.push(tailOf(ix))
    }
    if (!before) continue
    healed.push(fts)
    let cursor = opts.fill?.owe(filling(ix, derived))
    if (cursor) {
      erect(db, behind(db, ix, derived, cursor))
      continue
    }
    db.query(command(fts, 'rebuild'))
    let after = fault(db, fts, heldOf(ix), deep)
    if (after) {
      throw new Error(
        `${fts} is still broken after a rebuild; before: ${before}; after: ${after}`,
      )
    }
  }
  return healed
}

// What `adopt` did, by index name: the indexes it created or re-created (and
// so rebuilt from their tables), the triggers it dropped because they were not
// this package's, and the indexes `heal` rebuilt afterwards.
export type Adopted = {
  recut: string[]
  dropped: string[]
  healed: string[]
}

// The columns an index declares, in order, as SQLite reports them; [] when the
// index does not exist.
let declared = (db: Driver, fts: string): string[] => {
  try {
    return db.query({ t: 'pragma', name: 'table_info', arg: fts })
      .map((r) => String(r.name))
  } catch {
    return []
  }
}

// The schema objects of one type, with the text each was created by.
let objects = (
  schema: ReturnType<typeof catalogue>,
  type: string,
  name?: string,
) => schema.filter((o) => o.type == type && (name == null || o.name == name))

// The text a schema object was created by, or undefined when there is none.
let stored = (
  schema: ReturnType<typeof catalogue>,
  type: string,
  name: string,
): string | undefined => {
  let row = objects(schema, type, name)[0]
  return row ? String(row.sql ?? '') : undefined
}

// Where an index reads its content back from: the `content=` name in its own
// definition, or undefined when the index does not exist.
let source = (
  schema: ReturnType<typeof catalogue>,
  fts: string,
): string | undefined =>
  /content='([^']*)'/.exec(stored(schema, 'table', fts) ?? '')?.[1]

// A definition with its `create view [if not exists]` preamble removed. SQLite
// stores the statement it was given minus the `if not exists`, with its leading
// keywords in capitals, so the part from the name onward is what two
// definitions can be compared by.
let body = (sql: string, name: string): string => {
  let at = `"${name}"`
  return sql.slice(sql.indexOf(at) + at.length).trim()
}

// Whether this object already has the requested definition.
let says = (db: Driver, sql: string, stmt: Stmt & { name: string }): boolean =>
  body(sql, stmt.name) == body(
    render(stmt, undefined, db.stored?.v).sql,
    stmt.name,
  )

// Keep populated tails whose definitions still match, or whose old view and
// triggers read equivalent text. The piece table and the index stay in place.
let fitTail = (
  db: Driver,
  before: ReturnType<typeof catalogue>,
  ix: Index,
  derived: Derived,
  rebuild: boolean,
  previousText?: Derived,
): void => {
  let fts = tailOf(ix), list = piecesOf(ix)
  if (!before.some(({ name }) => name == list || name.startsWith(fts))) return
  let prior = previousText && tail(ix, previousText)
  let objects = tail(ix, derived).map((stmt) => {
    let kind: Drop['kind'] = stmt.t == 'create view'
      ? 'view'
      : stmt.t == 'create trigger'
      ? 'trigger'
      : 'table'
    let old = stored(before, kind, stmt.name)
    let match = old != null && says(db, old, stmt)
    let was = kind != 'table' && prior?.find((s) => s.name == stmt.name)
    return {
      stmt,
      kind,
      name: stmt.name,
      old,
      match,
      equivalent: was && old != null && says(db, old, was),
    }
  })
  if (!objects.some(({ old }) => old != null)) return
  let intact = !rebuild && objects.every((o) => o.match || o.equivalent)
  let stocked = intact && db.query(select({
    cols: [lit(1)],
    from: table(list),
    limit: lit(1),
  })).length
  let replacing = stocked ? objects.filter((o) => !o.match) : objects
  for (let { kind, name, old } of replacing.reverse()) {
    if (old != null) db.query({ t: 'drop', kind, name, ifExists: true })
  }
  if (stocked) erect(db, replacing.reverse().map(({ stmt }) => stmt))
}

// The names of any triggers that write into an index other than this package's
// own.
let strays = (schema: ReturnType<typeof catalogue>, ix: Index): string[] => {
  let fts = tableOf(ix)
  let ours = new Set(owned(ix))
  let word = new RegExp(`\\b${fts}\\b`)
  return objects(schema, 'trigger')
    .filter((r) => !ours.has(String(r.name)) && word.test(String(r.sql ?? '')))
    .map((r) => String(r.name))
}

// Make a database's search objects match what `schema()` returns, and be
// consistent with their tables.
//
// For each index: one whose declared columns already match is kept, with its
// indexed terms intact; one that is missing or declares different columns is
// dropped, created again from the schema, and rebuilt from its table (a new
// external-content index starts out empty). Any trigger writing into the index
// that is not one of this package's own is dropped, and ours are created
// again. A view holds no rows, so the text view is re-created whenever the one
// in the database differs from what `schema()` returns — but only then:
// dropping a view is a schema write, and a process that calls `adopt()` on
// every start-up should be able to start up without writing anything. A
// trigger of ours written by an earlier version of this package is re-created
// the same way. Finally `heal` checks the row counts, so an index that was
// kept but is missing rows — one created after part of its table already
// existed — is rebuilt too.
//
// Everything else runs with `if not exists` / `if exists`, so a second call on
// the same database changes nothing, writes nothing, and returns empty lists.
export type AdoptOpts = Omit<HealOpts, 'derived'> & {
  /** Check retained indexes for drift (default true). Schema installation can
   * keep unchanged indexes without reading their content. */
  heal?: boolean
  /** An old registry that read exactly the same indexed text, supplied only
   * for a representation change. Keep terms when standing definitions match
   * this registry exactly; missing or unrelated definitions still refill. */
  previousText?: Derived
}

/** An index to fill: its name, where it reads its content back from, its
 * columns, and the triggers it keeps once it holds every row. */
export type Fill = {
  fts: string
  source: string
  props: string[]
  fields?: string[]
  triggers: CreateTrigger[]
}

// What filling `ix` takes: where it reads its content back from, its
// columns, and the triggers it keeps once it holds every row.
let filling = (ix: Index, derived: Derived): Fill => ({
  fts: tableOf(ix),
  source: sourceOf(ix, derived),
  props: columnsOf(ix),
  ...sourceOf(ix, derived) == ix.comp ? { fields: ix.props.map(field) } : {},
  triggers: index(ix, derived).filter((s) => s.t == 'create trigger'),
})

// Empty a standing index for windows to fill behind `cursor`: its rows go,
// and so do its triggers, whose replacements keep only the rows the cursor
// has passed. Returns its statements, with those triggers, to raise.
let behind = (db: Driver, ix: Index, derived: Derived, cursor: Expr) => {
  let fts = tableOf(ix)
  if (declared(db, fts).length) db.query(command(fts, 'delete-all'))
  for (let t of owned(ix)) {
    db.query({ t: 'drop', kind: 'trigger', name: t, ifExists: true })
  }
  return index(ix, derived, cursor)
}

/**
 * Someone who fills an index in windows, behind a cursor: its triggers keep
 * only the rows the cursor has passed, each window reads the next rows from
 * the index's content into it, and the last puts {@link Fill.triggers} in
 * place. @yaks/sqlite's owed work is one.
 */
export type Filler = {
  /** the cursor an index still being filled guards its triggers with */
  pending: (fts: string) => Expr | undefined
  /** take on filling `fill`, which is empty: its cursor, or undefined to have
   * it rebuilt at once */
  owe: (fill: Fill) => Expr | undefined
}

export let adopt = (
  db: Driver,
  fields: Field[],
  derived: Derived = {},
  opts: AdoptOpts = {},
): Adopted => {
  let recut: string[] = [], dropped: string[] = []
  // Adoption compares the objects that stood when it began. Its own DDL
  // must not make every later comparison reread the entire schema.
  let before = catalogue(db)
  let v = db.stored?.v
  let written = (s: Stmt) => render(s, undefined, v).sql
  let gone = (kind: 'trigger' | 'view' | 'table', name: string) =>
    db.query({ t: 'drop', kind, name, ifExists: true })
  // What one of `mine` would be stored as, by the name it creates.
  let text = (mine: Stmt[], name: string): string | undefined => {
    let s = mine.find((s) =>
      (s.t == 'create view' || s.t == 'create trigger') && s.name == name
    )
    return s && written(s)
  }
  let planned: {
    ix: Index
    mine: Stmt[]
    rebuild: boolean
    cursor?: Expr
  }[] = []
  for (let ix of standing(db, fields)) {
    let fts = tableOf(ix)
    let have = declared(db, fts)
    let columns = columnsOf(ix)
    let same = have.length == columns.length &&
      have.every((c, i) => c == columns[i]) &&
      tableAsWritten(v, source(before, fts) ?? '') == sourceOf(ix, derived)
    for (let t of strays(before, ix)) {
      gone('trigger', t)
      dropped.push(t)
    }
    let pending = opts.fill?.pending(fts)
    let mine = index(ix, derived, pending)
    let prior = opts.previousText && index(ix, opts.previousText, pending)
    let changed = false
    let ours: ['view' | 'trigger', string][] = [
      ['view', viewOf(ix)],
      ...owned(ix).map((t): ['trigger', string] => ['trigger', t]),
    ]
    for (let [kind, name] of ours) {
      let had = stored(before, kind, name)
      let now = text(mine, name)
      if (
        had != null &&
        (kind == 'trigger' && !same || now == null ||
          body(had, name) != body(now, name))
      ) {
        gone(kind, name)
        let previous = prior && text(prior, name)
        if (!previous || body(had, name) != body(previous, name)) changed = true
      }
      // A rebuilt content table loses its triggers, but not its external
      // index. Refill that index before its replacement writers start.
      if (kind == 'trigger' && had == null) changed = true
    }
    if (!same) gone('table', fts)
    let rebuild = !same || opts.heal === false && changed
    if (ix.trigram) fitTail(db, before, ix, derived, rebuild, opts.previousText)
    planned.push({ ix, mine, rebuild })
  }
  // Size every fill against its content view before installing any indexes.
  // Raising each index separately would invalidate the catalogue for the next
  // one: a fresh host would repeatedly load its entire growing schema.
  if (opts.fill) {
    erect(
      db,
      planned.flatMap(({ mine, rebuild }) =>
        rebuild ? mine.filter((s) => s.t == 'create view') : []
      ),
    )
    for (let plan of planned) {
      if (plan.rebuild) plan.cursor = opts.fill.owe(filling(plan.ix, derived))
    }
  }
  for (let plan of planned) {
    // Filled in windows: an emptied index, and triggers behind the cursor.
    if (plan.cursor) plan.mine = behind(db, plan.ix, derived, plan.cursor)
  }
  erect(db, planned.flatMap(({ mine }) => mine))
  for (let { ix, rebuild, cursor } of planned) {
    if (!rebuild) continue
    let fts = tableOf(ix)
    if (!cursor) db.query(command(fts, 'rebuild'))
    recut.push(fts)
  }
  let healed = opts.heal === false ? [] : heal(db, fields, { ...opts, derived })
  return { recut, dropped, healed }
}
