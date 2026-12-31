// The journal's tables: three of them, append-only, holding no entities of
// their own. A transaction here is one call to `graph.apply()`, whose bundles
// all commit or none do.
//
//   journal_tx     one row per committed transaction — its id is the total
//                  order and the cursor
//   journal_change one ordered operation per component patched or removed
//   journal_field  one ordered after-image per property an operation wrote
//
// After-images only: what a write left, never both sides of it. The before-
// value a history read needs is rebuilt from the entity's own rows in the log
// (`before()`), a read bounded to one entity and never a table scan — which is
// what keeps the log about a third of the size of one that stores both sides. A
// property whose text the graph already keeps under a content address is
// recorded by its address ({@link Cas}), so logging every revision of every
// document costs a row rather than the document.
//
// The log is derived from what was applied, inside the caller's own
// transaction. A refused transaction leaves no trace; a committed one has a row
// unless everything it wrote is something the vocabulary keeps out of the
// journal (`journal: false`). The one thing read before the write is what an
// entity being deleted holds, so the deletion of one that held only such
// components is left out too (`journal` below).
//
// The caller supplies one function: `rows(statement)`, a @yaks/sql node in
// and its rows out. No platform API, no driver object, and no transaction of
// its own — the caller owns the transaction.

import type {
  Actor,
  Bundle,
  Comp,
  Eid,
  HookContext,
  Plugin,
  Tx,
} from '@yaks/graph'
import { comps, dead, TOMBSTONE } from '@yaks/graph/bundle'
import { writers } from '@yaks/graph/provenance'
import { minted } from '@yaks/graph/identity'
import { Refused } from '@yaks/graph/errors'
import { after, same } from '@yaks/fp'
import type { Vocab } from '@yaks/vocab'
import {
  among,
  and,
  type ArchivedText,
  array,
  as,
  call,
  cell,
  col,
  type CreateTable,
  type Derived,
  desc,
  type Drop,
  eq,
  exists,
  type Expr,
  fn,
  gt,
  type Join,
  join,
  left,
  lit,
  lt,
  not,
  notNull,
  or,
  over,
  type Param,
  parts,
  type Row,
  type Select,
  select,
  type Stmt,
  sub,
  table,
  val,
  type Versions,
} from '@yaks/sql'
import type { Batch, Delta, Entry, Patch } from './batch.ts'
import { dec, enc } from './value.ts'
import { heldNow } from './held.ts'
import { names, words, wordTable } from './names.ts'
import { telling } from './told.ts'

/** A statement, run for its rows: the whole of what the caller has to supply.
 * A write goes through it too — `insert … returning id` returns a row. */
export type Rows = (s: Stmt) => Row[]

/**
 * A property whose text the graph already stores once, under a content address.
 * The journal then records that address and points at the graph's bytes instead
 * of repeating them — the difference between a log that keeps every revision of
 * every document and one that keeps a row per revision.
 */
export type Cas = {
  /** is this property content-addressed? */
  at: (comp: string, prop: string) => boolean
  /** store the text and return the id the journal records */
  put: (text: string) => number
  /** the table holding the content, and its key and value columns */
  table: string
  key: string
  value: string
}

/**
 * One recorded value a {@link Log.seek} found: where it sits in the log,
 * the value as stored, and the content address when the property is
 * content-addressed.
 */
export type Hit = {
  /** the row's own id, what a redaction names to rewrite it; none for a value
   * the store's versions hold, which `purgeEntities` erases */
  field?: number
  /** the entity the value was written about */
  target: Eid | null
  /** the component and property it belongs to */
  comp: string
  prop: string
  /** the transaction it was written by, and when that committed */
  seq: number
  at: string
  /** the value as recorded, decoded */
  value: unknown
  /** the content it refs, when the property is content-addressed */
  content: Eid | null
}

/** How the log is bound to a store. */
export type LogOpts = {
  /** the statement runner — the whole of what the caller supplies */
  rows: Rows
  /** the store's vocabulary: its rows record each word by the identity this
   * gives it, and read back the label it gives (./names.ts) */
  vocab: Vocab
  /** the entity table: where an eid becomes the integer the tables store */
  spine?: { table?: string; id?: string; eid?: string }
  /** content-addressed properties, if the graph has any */
  cas?: Cas
  /** the store's read overrides (@yaks/sql `Derived`, the ones it was opened
   * with): a property whose stored value reads as something else — the
   * address @yaks/blob keeps in place of a body — is recorded as stored and
   * read back through its `text`, so history and undo hold what a reader of
   * the graph sees and what a writer writes */
  derived?: Derived
  /** the versions the store keeps, asked at each read. A log given them reads
   * every value there (./told.ts), and none from `journal_field`. */
  versions?: () => Versions | undefined
  /** the archive the store reads (@yaks/sql `ArchivedText`), asked at each read for a
   * recorded value its property's `text` no longer finds */
  kept?: () => ArchivedText | undefined
  /** who this log writes as: the one host (a graph opened by one process or
   * thread) whose transactions it records, so history can tell one host's
   * from another's. Default: a fresh id, one per log. */
  host?: string
}

// The tables. Append-only, no eid of their own, never in a snapshot and never
// in a client cache: this is the record of what was applied, not part of it.
//
// `tx.id` is an integer primary key, so it is the next rowid — monotonic, which
// is what lets the total order rest on something other than a clock, and what
// every cursor in the system holds. `tx.host` names the host that wrote it
// (`LogOpts.host`).
//
// `change.component` and `field.field` name the component and the property by
// identity, or by label where a word has none or the row predates identities
// (./names.ts). `change.operation` is `upsert` (the component is present; an
// empty one is an upsert with no field rows) or `remove` (the component was
// removed, or the entity was deleted when the component is `entity`). A row in
// the entity table outlives the entity it names, so every change can keep
// pointing at one.
//
// `field.present = 1` records a written value, JSON-encoded, so a value that is
// null stays distinct from a tombstone; `present = 0` is the tombstone written
// for each property a component still held when it was removed, which keeps
// property history, before-value lookup and undo self-contained and stops a
// value leaking across a removal and a later recreation. `ref` names content-
// addressed bytes the graph already holds, and then `value` stays null.
//
// Beside them, `journal_word` holds the names `vocab` gives each word a row
// records, which reads take labels from (./names.ts `words`): written here, so
// a store holds its vocabulary's words wherever it installs this schema.
export let ddl = (vocab: Vocab, spine = 'entity'): Stmt[] => [
  ...tables(spine),
  ...words(vocab),
]

let tables = (spine: string): Stmt[] => {
  let id = { name: 'id', type: 'integer', pk: true }
  let to = (t: string, required = false) => ({
    type: 'integer',
    notNull: required,
    ref: { table: t, cols: ['id'] },
  })
  let text = (name: string, required = false) => ({
    name,
    type: 'text',
    notNull: required,
  })
  let int = (name: string) => ({ name, type: 'integer', notNull: true })
  let created = (name: string, cols: CreateTable['cols']): CreateTable => ({
    t: 'create table',
    name,
    ifNot: true,
    cols,
  })
  let index = (name: string, on: string, cols: string[], where?: Expr) => ({
    t: 'create index' as const,
    name,
    on,
    cols: cols.map((c) => col(c)),
    ifNot: true,
    where,
  })
  return [
    created('journal_tx', [
      id,
      text('ts', true),
      { name: 'actor', ...to(spine) },
      { name: 'via', ...to(spine) },
      text('trace'),
      text('host'),
      // the branch it wrote to, where it wrote to one (@yaks/sqlite `moded`)
      { name: 'branch', type: 'integer' },
      // the transaction its versions name, where that is another writer's of
      // the same write (./told.ts)
      { name: 'clock', type: 'integer' },
    ]),
    created('journal_change', [
      id,
      { name: 'tx', ...to('journal_tx', true) },
      int('ordinal'),
      { name: 'entity', ...to(spine, true) },
      text('component', true),
      text('operation', true),
    ]),
    created('journal_field', [
      id,
      { name: 'change', ...to('journal_change', true) },
      int('ordinal'),
      text('field', true),
      int('present'),
      text('value'),
      { name: 'ref', ...to(spine) },
    ]),
    index('journal_tx_actor', 'journal_tx', ['actor']),
    index('journal_tx_via', 'journal_tx', ['via']),
    index('journal_change_tx', 'journal_change', ['tx', 'ordinal']),
    index('journal_change_ent', 'journal_change', ['entity', 'component']),
    // a component's writes, newest first by the rowid that ends each key
    index('journal_change_comp', 'journal_change', ['component']),
    index('journal_field_change', 'journal_field', ['change', 'ordinal']),
    index('journal_field_ref', 'journal_field', ['ref'], notNull(col('ref'))),
    wordTable,
    // the names recorded for a `_comp` row (./names.ts `recordedAt`)
    index('journal_word_row', 'journal_word', ['row']),
  ]
}

/** What {@link ddl} raised, dropped, for a store that keeps no journal: its
 * tables in the reverse of the order they were raised, so each goes before the
 * one it refers to (SQLite drops a table still referred to by deleting its
 * rows one at a time, and refuses where a reference holds one), and each
 * table's indexes with it. */
export let dropDdl = (): Drop[] =>
  tables('entity').flatMap((s): Drop[] =>
    s.t == 'create table'
      ? [{ t: 'drop', kind: 'table', name: s.name, ifExists: true }]
      : []
  ).reverse()

// The properties an after-image records: everything but `eid`, which is the
// row's own identity and already the change's entity.
let written = (value: Comp): [string, unknown][] =>
  Object.entries(value).filter(([prop]) => prop != 'eid')

/** Which rows a transaction is written down as, beside its own row: a
 * `journal_change` row per component it wrote or removed (`changes`, the
 * attribution aspect), and a `journal_field` row per value (`values`, the
 * journal before versions). `seq` is the id the store's history took for it,
 * whose row is already there to fill in. */
export type Recording = {
  seq?: number
  changes?: boolean
  values?: boolean
  /** the branch the transaction wrote to, where it wrote to one */
  branch?: number
  /** the transaction the store's versions of this write name, where that is
   * another writer's */
  clock?: number
}

/** The log bound to one store: the writer, and the questions a journal is kept
 * in order to answer. */
export type Log = {
  /** Deliberately erase exact entities' recorded values, keeping other
   * subjects in the same transaction. Returns removed logical values. */
  purge: (eids: Eid[]) => Bundle[]
  /** Empty these fields in everything recorded about these entities, leaving
   * that they were written, and answer the values they held. */
  erase: (eids: Eid[], fields: { comp: string; prop: string }[]) => unknown[]
  /** Which of these strings a recorded value is exactly, of every entity or
   * of those with these spine ids, leaving out those with the ids in `but`.
   * Without ids it reads every value. */
  naming: (values: string[], ids?: number[], but?: number[]) => string[]
  /** Begin a look: what this returns answers as `naming` does, but only from
   * values recorded after now. An entity can have tens of thousands recorded,
   * too many to read while the write lock is held. */
  namingSince: () => (values: string[], ids?: number[]) => string[]
  /** Candidate strings still named by surviving recorded values. */
  retained: (values: string[]) => string[]
  /** the host this log writes as ({@link LogOpts.host}) */
  host: string
  /** write one transaction down inside the caller's own transaction; returns
   * its seq. `as` writes it under the transaction id the store's history
   * already took for it ({@link Recording.seq}); `record` says which of its
   * rows to write. */
  write: (
    meta: {
      at: string
      by?: Eid | null
      via?: Eid | null
      note?: string | null
    },
    applied: Patch[],
    record?: Recording,
  ) => number
  /** one transaction's operations, whole or cut to one entity, in applied
   * order */
  patches: (seq: number, target?: Eid) => Patch[]
  /** the transactions that touched one entity, newest first, cut to it */
  entries: (target: Eid, n?: number) => Entry[]
  /** every transaction one instrument wrote, newest first, whole */
  by: (via: Eid, n?: number) => Entry[]
  /** the transactions after a cursor, oldest first, at most `n` when given */
  since: (cursor?: number, n?: number) => Entry[]
  /** one transaction as a Batch, both sides of every movement */
  at: (seq: number) => Batch | undefined
  /** what happened to one entity, oldest first, as Batch */
  history: (target: Eid, n?: number) => Batch[]
  /** one entity's components as of just before a transaction */
  before: (target: Eid, seq: number) => Record<string, Comp>
  /** the last transaction that touched one entity, or 0 */
  latest: (target: Eid) => number
  /** every recorded write of one property, oldest first */
  wrote: (
    comp: string,
    prop: string,
  ) => { target: Eid; value: unknown; seq: number }[]
  /** the highest seq the log holds, or 0 */
  tip: () => number
  /** the changes the log holds, by the component each wrote or removed */
  held: () => Record<string, number>
  /** has anything touched this entity since a given transaction? */
  touchedSince: (target: Eid, seq: number) => boolean
  /** does the log still read its text through this content? */
  holds: (ref: number) => boolean
  /** every recorded value containing this text, oldest first */
  seek: (text: string) => Hit[]
  /** rewrite one recorded inline value in place */
  scrubValue: (field: number, value: string) => void
  /** point one recorded content-addressed value at different content */
  scrubRef: (field: number, ref: number) => void
  /** Journal metadata rows still pointing at an exact entity identity. */
  refs: (target: Eid) => number
  /** Repair a malformed identity in journal metadata, preserving every entry. */
  retarget: (from: Eid, to: Eid) => void
}

/**
 * Bind the log to a store: `log({ rows: (s) => db.query(s) })`. Its `write`
 * records one transaction inside the caller's own, `history(eid)` is every
 * transaction that touched an entity, oldest first, and `since(cursor)` is
 * every transaction after a cursor.
 */
export let log = (opts: LogOpts): Log => {
  let rows = opts.rows
  let spine = opts.spine?.table ?? 'entity'
  let idCol = opts.spine?.id ?? 'id'
  let eidCol = opts.spine?.eid ?? 'eid'
  let cas = opts.cas
  let derived = opts.derived ?? {}
  let host = opts.host ?? crypto.randomUUID()
  let named = names(opts.vocab)
  let jt = (c: string) => col(c, 'jt')
  let jc = (c: string) => col(c, 'jc')
  let jf = (c: string) => col(c, 'jf')
  // An eid bound where a column holds an entity-table id, and the lookup back
  // the other way.
  let idBy = (eid: Expr): Expr =>
    sub(select({
      cols: [col(idCol, 's')],
      from: table(spine, 's'),
      where: eq(col(eidCol, 's'), eid),
    }))
  let idOf = (eid: Eid | null | undefined): Expr => idBy(val(eid ?? null))
  let eidOf = (id: Expr): Expr =>
    sub(select({
      cols: [col(eidCol, 's')],
      from: table(spine, 's'),
      where: eq(col(idCol, 's'), id),
    }))
  let one = (s: Stmt) => rows(s)[0]
  let num = (v: unknown) => Number(v ?? 0)
  let str = (v: unknown) => (v == null ? null : String(v))
  let refs = (target: Eid): number => {
    let tables: [string, Expr][] = [
      [
        'journal_tx',
        or(eq(col('actor'), idOf(target)), eq(col('via'), idOf(target))),
      ],
      ['journal_change', eq(col('entity'), idOf(target))],
    ]
    return tables.reduce((n, [name, where]) =>
      n + num(
        one(select({
          cols: [as(fn('count', lit('*')), 'n')],
          from: table(name),
          where,
        }))?.n,
      ), 0)
  }
  let retarget = (from: Eid, to: Eid): void => {
    if (minted(from) || !minted(to)) {
      throw new Refused(
        '$journal_from repairs a malformed identity into a generated eid',
      )
    }
    if (
      !one(
        select({
          cols: [col(idCol)],
          from: table(spine),
          where: eq(col(eidCol), val(to)),
        }),
      )
    ) {
      throw new Refused(`journal destination ${to} names nothing`)
    }
    for (
      let [name, prop] of [['journal_tx', 'actor'], ['journal_tx', 'via'], [
        'journal_change',
        'entity',
      ]]
    ) {
      rows({
        t: 'update',
        table: name,
        set: { [prop]: idOf(to) },
        where: eq(col(prop), idOf(from)),
      })
    }
  }
  // The joins from a field to its change, and from a change to its
  // transaction.
  let ofChange = join(
    table('journal_change', 'jc'),
    eq(jc('id'), jf('change')),
  )
  let ofTx = join(table('journal_tx', 'jt'), eq(jt('id'), jc('tx')))
  // A property recorded by address reads its text back through the content
  // it names.
  let content: Join[] = cas
    ? [left(table(cas.table, 'c'), eq(col(cas.key, 'c'), jf('ref')))]
    : []
  let resolved = cas ? col(cas.value, 'c') : lit(null)

  // Read the changes and their present fields together. An empty upsert or a
  // removal still has a change row of its own.
  let changes = (where: Expr, order: Expr[]): Select =>
    select({
      cols: [
        as(jc('id'), 'id'),
        as(col(eidCol, 'e'), 'eid'),
        as(jc('component'), 'component'),
        as(jc('operation'), 'operation'),
        as(jf('field'), 'field'),
        as(jf('value'), 'value'),
        as(resolved, 'text'),
      ],
      from: table('journal_change', 'jc'),
      joins: [
        join(table(spine, 'e'), eq(col(idCol, 'e'), jc('entity'))),
        left(
          table('journal_field', 'jf'),
          and(
            eq(jf('change'), jc('id')),
            eq(jf('present'), lit(1)),
            not(eq(jc('operation'), lit('remove'))),
          ),
        ),
        ...content,
      ],
      where,
      order: [...order, jc('id'), jf('ordinal')],
    })

  // A recorded value as the graph reads it: one the store keeps in another
  // form is read back through that property's `text`, and one it cannot read
  // back stays as recorded.
  let read = (comp: string, prop: string, stored: unknown): unknown => {
    let { text } = derived[`${comp}.${prop}`] ?? {}
    if (!text || typeof stored != 'string') return stored
    return one(select({ cols: [as(text(val(stored)), 'v')] }))?.v ??
      opts.kept?.()?.(stored) ?? stored
  }

  let rebuild = (found: Row[]): Patch[] => {
    let out: Patch[] = []
    let id: unknown, patch: Patch | undefined
    for (let row of found) {
      if (!patch || row.id != id) {
        id = row.id
        patch = {
          target: String(row.eid),
          comp: named.compLabel(String(row.component)),
          value: row.operation == 'remove' ? null : {},
        }
        out.push(patch)
      }
      if (patch.value && row.field != null) {
        let prop = named.propLabel(String(row.field))
        patch.value[prop] = row.text ?? read(patch.comp, prop, dec(row.value))
      }
    }
    return out
  }

  let tells = telling(rows, opts.vocab, {
    table: spine,
    id: idCol,
    eid: eidCol,
  })

  /** One transaction's operations, whole or cut to one entity, in applied
   * order. */
  let patches = (seq: number, target?: Eid): Patch[] => {
    let where = target == null
      ? eq(jc('tx'), val(seq))
      : and(eq(jc('tx'), val(seq)), eq(jc('entity'), idOf(target)))
    let versions = opts.versions?.()
    return versions
      ? tells.patches(versions, where)
      : rebuild(rows(changes(where, [jc('ordinal')])))
  }

  let entryOf = (
    r: Row,
    target?: Eid,
    told = patches(num(r.id), target),
  ): Entry => ({
    seq: num(r.id),
    at: String(r.ts),
    by: str(r.actor),
    via: str(r.via),
    note: str(r.trace),
    host: str(r.host),
    patches: told,
  })

  /**
   * Write one transaction down, inside the caller's own transaction, and
   * return its seq. It is derived entirely from what was applied: nothing was
   * read first, so a caller owes this function nothing but an accurate account
   * of what it wrote.
   */
  let write = (
    meta: {
      at: string
      by?: Eid | null
      via?: Eid | null
      note?: string | null
    },
    applied: Patch[],
    record: Recording = {},
  ): number => {
    let said = {
      ts: val(meta.at),
      actor: idOf(meta.by),
      via: idOf(meta.via),
      trace: val(meta.note ?? null),
      host: val(host),
      ...record.branch == null ? {} : { branch: val(record.branch) },
      ...record.clock == null ? {} : { clock: val(record.clock) },
    }
    let seq = record.seq ?? num(
      one({
        t: 'insert',
        into: 'journal_tx',
        cols: Object.keys(said),
        rows: [Object.values(said)],
        returning: [col('id')],
      })?.id,
    )
    if (record.seq != null) {
      rows({
        t: 'update',
        table: 'journal_tx',
        set: said,
        where: eq(col('id'), val(record.seq)),
      })
    }
    if (record.changes === false) return seq
    let values = record.values !== false
    // The properties a component still holds, newest after-image per property:
    // the field id is monotonic, so the highest-id row per property is the
    // latest in total order — and it reads this transaction's earlier upserts,
    // which are uncommitted but visible on the same connection. A property
    // recorded by its label before identities and by its identity since is
    // one property, whose newest row says.
    let held = (target: Eid, comp: string): string[] => {
      let newest = new Map<string, Row>()
      for (
        let r of rows(select({
          cols: [col('field'), col('present'), col('id')],
          from: {
            t: 'from',
            q: select({
              cols: [
                as(jf('field'), 'field'),
                as(jf('present'), 'present'),
                as(jf('id'), 'id'),
                as(
                  over(fn('row_number'), [jf('field')], [desc(jf('id'))]),
                  'rn',
                ),
              ],
              from: table('journal_field', 'jf'),
              joins: [ofChange],
              where: and(
                eq(jc('entity'), idOf(target)),
                among(jc('component'), named.comps(comp).map(val)),
              ),
            }),
          },
          where: eq(col('rn'), lit(1)),
        }))
      ) {
        let prop = named.propLabel(String(r.field))
        if (num(r.id) > num(newest.get(prop)?.id)) newest.set(prop, r)
      }
      return [...newest].flatMap(([prop, r]) => num(r.present) ? [prop] : [])
    }
    // Every change is one row of a JSON array, and every field another: a
    // transaction is a few statements however many components it wrote.
    let changes = new Map<number, number>()
    for (
      let part of parts(applied.map(({ target, comp, value }, ordinal) => [
        ordinal,
        target,
        named.comp(comp),
        value == null ? 'remove' : 'upsert',
      ]))
    ) {
      rows({
        t: 'insert',
        into: 'journal_change',
        cols: ['tx', 'ordinal', 'entity', 'component', 'operation'],
        q: select({
          cols: [val(seq), cell(0), idBy(cell(1)), cell(2), cell(3)],
          from: call('json_each', [val(part)]),
        }),
        returning: [col('id'), col('ordinal')],
      }).forEach((r) => changes.set(num(r.ordinal), num(r.id)))
    }
    if (!values) return seq
    let fields: Param[][] = []
    let flush = () => {
      for (let part of parts(fields.splice(0))) {
        rows({
          t: 'insert',
          into: 'journal_field',
          cols: ['change', 'ordinal', 'field', 'present', 'value', 'ref'],
          q: select({
            cols: [0, 1, 2, 3, 4, 5].map(cell),
            from: call('json_each', [val(part)]),
          }),
        })
      }
    }
    applied.forEach(({ target, comp, value }, ordinal) => {
      let change = changes.get(ordinal)!
      let field = (
        i: number,
        prop: string,
        v: string | null,
        ref: number | null,
      ) =>
        fields.push([
          change,
          i,
          named.prop(comp, prop),
          v == null && ref == null ? 0 : 1,
          v,
          ref,
        ])
      if (value == null) {
        // A removal tombstones every property the component still had, so
        // property history stays self-contained across a removal and a later
        // recreation. What it had may be this transaction's own earlier
        // after-images, so those are written first.
        flush()
        held(target, comp).forEach((prop, i) => field(i, prop, null, null))
        return
      }
      // An upsert records one present after-image per property, JSON-encoded so
      // a present null stays distinct from a tombstone. An empty component
      // writes none — its change row alone marks its presence.
      written(value).forEach(([prop, v], i) =>
        cas && cas.at(comp, prop) && typeof v == 'string'
          ? field(i, prop, null, cas.put(v))
          : field(i, prop, enc(v) ?? 'null', null)
      )
    })
    flush()
    return seq
  }

  // One entity's component state as of just before `seq`, rebuilt by merging,
  // property by property, that entity's own rows in the log — bounded to one
  // entity, never a table scan — and whether it lay deleted then. This is where
  // the before-value an after-image log does not store comes from.
  type Past = { state: Record<string, Comp>; dead: boolean }
  let remember = (past: Past, { comp, value }: Patch): Past => {
    // A deletion empties the entity. The next component upsert revives it.
    if (comp == 'entity') {
      return value == null ? { state: {}, dead: true } : past
    }
    if (value == null) delete past.state[comp]
    else {
      let next = { ...past.state[comp], ...value }
      // A version holds no cleared property; a log of fields names it null.
      past.state[comp] = opts.versions?.()
        ? Object.fromEntries(Object.entries(next).filter(([, v]) => v != null))
        : next
      past.dead = false
    }
    return past
  }
  // A component no longer kept leaves its last version open past a death.
  let stood = (
    { [TOMBSTONE]: grave, ...state }: Record<string, Comp>,
  ): Past => ({
    state: grave ? {} : state,
    dead: !!grave,
  })
  let past = (target: Eid, seq: number): Past => {
    let versions = opts.versions?.()
    if (versions) {
      return stood(tells.before(versions, target, seq))
    }
    return rebuild(rows(changes(
      and(eq(jc('entity'), idOf(target)), lt(jc('tx'), val(seq))),
      [jc('tx'), jc('ordinal')],
    ))).reduce(remember, { state: {}, dead: false })
  }

  /** One entity's components as of just before `seq`, rebuilt from its own
   * rows in the log. */
  let before = (target: Eid, seq: number): Record<string, Comp> =>
    past(target, seq).state

  // An entry's operations as deltas: a component that was not there is
  // announced by a property-less delta before its properties follow, a
  // component that went is a property-less delta carrying what it held, and a
  // deletion is a tombstone appearing (`after: {}`). A write that brings a
  // deleted entity back is that tombstone going (`before: {}`), ahead of the
  // components it gives. The before-side comes from `past()`, carried forward
  // across the transaction so that a transaction touching one component twice
  // reads as two movements.
  let deltasOf = (e: Entry, before: typeof past): Delta[] => {
    let held = new Map<Eid, Record<string, Comp>>()
    let buried = new Set<Eid>()
    let now = (eid: Eid) => {
      let s = held.get(eid)
      if (s) return s
      let p = before(eid, e.seq)
      if (p.dead) buried.add(eid)
      let state = { ...p.state }
      held.set(eid, state)
      return state
    }
    let out: Delta[] = []
    for (let { target, comp, value } of e.patches) {
      let st = now(target)
      if (buried.has(target) && comp != 'entity' && value != null) {
        buried.delete(target)
        out.push({
          target,
          comp: TOMBSTONE,
          prop: null,
          before: {},
          after: null,
        })
      }
      if (comp == 'entity' && value == null) {
        buried.add(target)
        for (let [name, was] of Object.entries(st)) {
          out.push({
            target,
            comp: name,
            prop: null,
            before: was,
            after: null,
          })
        }
        held.set(target, {})
        out.push({
          target,
          comp: TOMBSTONE,
          prop: null,
          before: null,
          after: {},
        })
        continue
      }
      let was = st[comp]
      if (value == null) {
        if (!was) continue
        out.push({ target, comp, prop: null, before: was, after: null })
        delete st[comp]
        continue
      }
      if (!was) {
        out.push({ target, comp, prop: null, before: null, after: {} })
        st[comp] = was = {}
      }
      let next: Comp = { ...was }
      for (let [prop, v] of written(value)) {
        out.push({
          target,
          comp,
          prop,
          before: was[prop] ?? null,
          after: v ?? null,
        })
        if (v == null) delete next[prop]
        else next[prop] = v
      }
      st[comp] = next
    }
    return out
  }

  let batchOf = (e: Entry, before = past): Batch => ({
    seq: e.seq,
    at: e.at,
    by: e.by,
    via: e.via,
    deltas: deltasOf(e, before),
  })

  // Transactions: their seq, when, who and through what, and the note.
  let txs = (s: Omit<Select, 't' | 'cols' | 'from'>): Select =>
    select({
      cols: [
        as(jt('id'), 'id'),
        as(jt('ts'), 'ts'),
        as(eidOf(jt('actor')), 'actor'),
        as(eidOf(jt('via')), 'via'),
        as(jt('trace'), 'trace'),
        as(jt('host'), 'host'),
      ],
      from: table('journal_tx', 'jt'),
      ...s,
    })

  // The transactions that touched one entity, newest first, cut to it, and
  // what it held before the oldest of them.
  let recent = (
    target: Eid,
    n = 50,
  ): { entries: Entry[]; prior: () => Past } => {
    let found = rows(select({
      cols: [
        as(jc('tx'), 'id'),
        as(jt('ts'), 'ts'),
        as(eidOf(jt('actor')), 'actor'),
        as(eidOf(jt('via')), 'via'),
        as(jt('trace'), 'trace'),
        as(jt('host'), 'host'),
      ],
      from: table('journal_change', 'jc'),
      joins: [ofTx],
      where: eq(jc('entity'), idOf(target)),
      group: [jc('tx')],
      order: [desc(jc('tx'))],
      limit: val(n),
    }))
    let versions = opts.versions?.()
    if (!versions || !found.length) {
      return {
        entries: found.map((r) => entryOf(r, target)),
        prior: () => past(target, num(found.at(-1)?.id)),
      }
    }
    // Told together: apart, each transaction reads every version table it
    // wrote to again.
    let told = tells.window(versions, target, found.map((r) => num(r.id)))
    return {
      entries: found.map((r) =>
        entryOf(r, target, told.patches.get(num(r.id)) ?? [])
      ),
      prior: () => stood(told.before),
    }
  }

  /** Every transaction that touched one entity, newest first, cut to that
   * entity. */
  let entries = (target: Eid, n?: number): Entry[] => recent(target, n).entries

  /** Every transaction one instrument wrote, newest first, whole — a ledger
   * wants everything a transaction did, not one entity's part of it. */
  let by = (via: Eid, n = 500): Entry[] =>
    rows(txs({
      where: eq(jt('via'), idOf(via)),
      order: [desc(jt('id'))],
      limit: val(n),
    })).map((r) => entryOf(r))

  /** The transactions after a cursor, oldest first, at most `n` of them when a
   * reader pages. The before-side is not derived here: a reader paging forward
   * replays what was written, and deriving it would turn one range read into a
   * walk of the log per entity. */
  let since = (cursor = 0, n?: number): Entry[] =>
    rows(txs({
      where: gt(jt('id'), val(cursor)),
      order: [jt('id')],
      ...(n == null ? {} : { limit: val(n) }),
    })).map((r) => entryOf(r))

  /** One transaction, whole, as a Batch — both sides of every movement, which
   * is what `undone()` reverses and `applied()` replays. */
  let at = (seq: number): Batch | undefined => {
    let found = one(txs({ where: eq(jt('id'), val(seq)) }))
    if (!found) return undefined
    let e = entryOf(found)
    return e.patches.length ? batchOf(e) : undefined
  }

  /** What happened to one entity, oldest first, as Batch values carrying only
   * the movements about that entity — what the `history` tool reports. */
  let history = (target: Eid, n = 50): Batch[] => {
    let { entries, prior: first } = recent(target, n)
    if (!entries.length) return []
    let prior = first()
    return entries.reverse().map((entry) => {
      let batch = batchOf(entry, () => prior)
      prior = entry.patches.reduce(remember, prior)
      return batch
    })
  }

  /** The last transaction that touched one entity, or 0 — what an undo with no
   * seq reverses. */
  let latest = (target: Eid): number =>
    num(
      one(select({
        cols: [as(fn('max', jc('tx')), 'id')],
        from: table('journal_change', 'jc'),
        where: eq(jc('entity'), idOf(target)),
      }))?.id,
    )

  /**
   * Every recorded write of one property, oldest first: the entity it was
   * about, what it wrote, and the transaction that wrote it. This is the
   * question a backfill asks — what has this property ever held, on any entity
   * — which no per-entity reader can answer.
   */
  let wrote = (
    comp: string,
    prop: string,
  ): { target: Eid; value: unknown; seq: number }[] => {
    let versions = opts.versions?.()
    if (versions) {
      return tells.writes(versions, { comps: [comp] })
        .filter((w) => w.prop == prop)
        .map(({ target, value, seq }) => ({ target, value, seq }))
    }
    return rows(select({
      cols: [
        as(eidOf(jc('entity')), 'target'),
        as(jf('value'), 'value'),
        as(jc('tx'), 'seq'),
      ],
      from: table('journal_field', 'jf'),
      joins: [ofChange],
      where: and(
        among(jc('component'), named.comps(comp).map(val)),
        among(jf('field'), named.props(comp, prop).map(val)),
        eq(jf('present'), lit(1)),
        eq(jc('operation'), lit('upsert')),
      ),
      order: [jc('tx'), jf('id')],
    })).flatMap((r) =>
      r.target == null ? [] : [{
        target: String(r.target),
        value: read(comp, prop, dec(r.value)),
        seq: num(r.seq),
      }]
    )
  }

  /** The highest seq the log holds, or 0 — the cursor a reader starts from. */
  let tip = (): number =>
    num(
      one(
        select({
          cols: [as(fn('max', col('id')), 'm')],
          from: table('journal_tx'),
        }),
      )
        ?.m,
    )

  /** The changes the log holds per component: a walk of the index on
   * `component` in short statements (./held.ts), reading no change row. A
   * deletion counts under `entity`. */
  let held = (): Record<string, number> => heldNow(rows, opts.vocab)

  /** Has anything touched this entity since `seq`? The coarse "something
   * changed" question an undo asks where there is no property to put a
   * precondition on. */
  let touchedSince = (target: Eid, seq: number): boolean =>
    !!one(select({
      cols: [lit(1)],
      from: table('journal_change', 'jc'),
      where: and(eq(jc('entity'), idOf(target)), gt(jc('tx'), val(seq))),
      limit: lit(1),
    }))

  /**
   * Every recorded value that contains this text, oldest first — the scan a
   * redaction starts from. `value` is the stored JSON and `ref` the content
   * address when the property is content-addressed; the caller decodes and
   * decides, because whether a property holds content or structure is the
   * caller's policy, not the log's.
   */
  let seek = (text: string): Hit[] => {
    let versions = opts.versions?.()
    if (versions) return tells.seek(versions, text)
    let encoded = JSON.stringify(text).slice(1, -1)
    let within = (e: Expr, s: string) => gt(fn('instr', e, val(s)), lit(0))
    return rows(select({
      cols: [
        as(jf('id'), 'id'),
        as(jf('value'), 'value'),
        as(jf('field'), 'field'),
        as(resolved, 'text'),
        as(eidOf(jc('entity')), 'target'),
        as(jc('component'), 'comp'),
        as(eidOf(jf('ref')), 'content'),
        as(jt('id'), 'seq'),
        as(jt('ts'), 'at'),
      ],
      from: table('journal_field', 'jf'),
      joins: [ofChange, ofTx, ...content],
      where: and(
        eq(jf('present'), lit(1)),
        cas
          ? or(within(jf('value'), encoded), within(col(cas.value, 'c'), text))
          : within(jf('value'), encoded),
      ),
      order: [jf('id')],
    })).map((r) => ({
      field: num(r.id),
      target: str(r.target),
      comp: named.compLabel(String(r.comp)),
      prop: named.propLabel(String(r.field)),
      seq: num(r.seq),
      at: String(r.at),
      value: r.text != null ? String(r.text) : dec(r.value),
      content: str(r.content),
    }))
  }

  /** Does the log still refer to this content? Content-addressed bytes outlive
   * the graph row that first wrote them, and this reports whether the log is
   * one of the things still holding a reference. */
  let holds = (ref: number): boolean =>
    !!one(select({
      cols: [lit(1)],
      from: table('journal_field'),
      where: eq(col('ref'), val(ref)),
      limit: lit(1),
    }))

  // Rewrite one recorded value in place — the one write here that is not an
  // append. A value deliberately forgotten has to leave the log too, or it
  // survives in the very thing that keeps history; the row itself stays, so the
  // chain of changes stays navigable and reads back as whatever replaced it.

  let scrub = (field: number, set: Record<string, Expr>) =>
    void rows({
      t: 'update',
      table: 'journal_field',
      set,
      where: eq(col('id'), val(field)),
    })

  /** Scrub an inline value, JSON-encoded as the log stores it. */
  let scrubValue = (field: number, value: string) =>
    scrub(field, { value: val(value) })

  /** Point a content-addressed value at clean content instead. */
  let scrubRef = (field: number, ref: number) => scrub(field, { ref: val(ref) })

  let targets = (eids: Eid[]) =>
    select({
      cols: [col(idCol)],
      from: table(spine),
      where: among(col(eidCol), array(eids)),
    })
  let purge = (eids: Eid[]): Bundle[] => {
    let subject = among(jc('entity'), targets(eids))
    let transactions = rows(select({
      cols: [jc('tx')],
      from: table('journal_change', 'jc'),
      where: subject,
      distinct: true,
    })).map((r) => Number(r.tx))
    let removed = rebuild(rows(changes(subject, []))).flatMap((p) =>
      p.value == null ? [] : [{ entity: { eid: p.target }, [p.comp]: p.value }]
    )
    rows({
      t: 'delete',
      from: 'journal_field',
      where: among(
        col('change'),
        select({
          cols: [jc('id')],
          from: table('journal_change', 'jc'),
          where: subject,
        }),
      ),
    })
    rows({
      t: 'delete',
      from: 'journal_change',
      where: among(col('entity'), targets(eids)),
    })
    for (let prop of ['actor', 'via']) {
      rows({
        t: 'update',
        table: 'journal_tx',
        set: { [prop]: val(null) },
        where: among(col(prop), targets(eids)),
      })
    }
    rows({
      // Sequence anchors may still delimit another subject's versions or a
      // branch fork. Keep the generated clock, erase its now-unowned metadata.
      t: 'update',
      table: 'journal_tx',
      set: { actor: val(null), via: val(null), trace: val(null) },
      where: and(
        among(col('id'), array(transactions)),
        not(exists(select({
          cols: [lit(1)],
          from: table('journal_change'),
          where: eq(col('tx'), col('id', 'journal_tx')),
        }))),
      ),
    })
    return removed
  }
  let erase = (
    eids: Eid[],
    fields: { comp: string; prop: string }[],
  ): unknown[] =>
    fields.flatMap(({ comp, prop }) => {
      let where = and(
        among(
          col('change'),
          select({
            cols: [jc('id')],
            from: table('journal_change', 'jc'),
            where: and(
              among(jc('entity'), targets(eids)),
              among(jc('component'), array(named.comps(comp))),
            ),
          }),
        ),
        among(col('field'), array(named.props(comp, prop))),
        eq(col('present'), lit(1)),
      )
      let held = rows(select({
        cols: [col('value')],
        from: table('journal_field'),
        where,
      })).map((r) => dec(r.value)).filter((v) => v != null)
      rows({
        t: 'update',
        table: 'journal_field',
        set: { value: val('null'), ref: val(null) },
        where,
      })
      return held
    })
  let naming = (
    values: string[],
    ids?: number[],
    but?: number[],
  ): string[] =>
    rows(select({
      cols: [col('value')],
      from: table('journal_field'),
      distinct: true,
      where: and(
        among(col('value'), array(values.map((v) => JSON.stringify(v)))),
        ...ids || but
          ? [among(
            col('change'),
            select({
              cols: [jc('id')],
              from: table('journal_change', 'jc'),
              where: and(
                ...ids ? [among(jc('entity'), array(ids))] : [],
                ...but ? [not(among(jc('entity'), array(but)))] : [],
              ),
            }),
          )]
          : [],
      ),
    })).map((r) => String(dec(r.value)))
  // A value's id is given again once a purge took the newest, and its change's
  // too, but a transaction's never is: its row outlives a purge. So the newest
  // value is known by its transaction as well, and where it is gone the written
  // entities' values are all read.
  let recorded = (where?: Expr) =>
    one(select({
      cols: [as(jf('id'), 'id'), as(jc('tx'), 'tx')],
      from: table('journal_field', 'jf'),
      joins: [join(table('journal_change', 'jc'), eq(jc('id'), jf('change')))],
      ...where ? { where } : {},
      order: [desc(jf('id'))],
      limit: lit(1),
    }))
  let namingSince = () => {
    let was = recorded()
    return (values: string[], ids?: number[]): string[] => {
      let id = num(was?.id ?? 0)
      let stands = !was ||
        num(recorded(eq(jf('id'), val(id)))?.tx) == num(was.tx)
      if (!stands) return naming(values, ids)
      return rows(select({
        cols: [col('value')],
        from: table('journal_field'),
        distinct: true,
        where: and(
          gt(col('id'), val(id)),
          among(col('value'), array(values.map((v) => JSON.stringify(v)))),
        ),
      })).map((r) => String(dec(r.value)))
    }
  }
  let retained = (values: string[]): string[] => {
    let candidates = new Set(values), found = new Set<string>()
    let visit = (value: unknown): void => {
      if (typeof value == 'string') {
        if (candidates.has(value)) found.add(value)
      } else if (value && typeof value == 'object') {
        for (let part of Object.values(value)) visit(part)
      }
    }
    for (
      let row of rows(
        select({ cols: [col('value')], from: table('journal_field') }),
      )
    ) {
      visit(dec(row.value))
    }
    if (cas) {
      for (
        let row of rows(select({
          cols: [col(cas.value, 'c')],
          from: table('journal_field', 'jf'),
          joins: [
            join(table(cas.table, 'c'), eq(col(cas.key, 'c'), jf('ref'))),
          ],
        }))
      ) visit(row)
    }
    return [...found]
  }

  return {
    host,
    purge,
    erase,
    naming,
    namingSince,
    retained,
    write,
    patches,
    entries,
    by,
    since,
    at,
    history,
    before,
    latest,
    wrote,
    tip,
    held,
    touchedSince,
    holds,
    seek,
    scrubValue,
    scrubRef,
    refs,
    retarget,
  }
}

export { dec, enc }

// The key a deletion rides from the `precondition` hook, which read what its
// entity held, to the `journal` hook, which records nothing of it. Set here and
// nowhere else: no plugin answers it as a request, so admission refuses a
// caller who sends one.
let UNRECORDED = '$unrecorded'

/**
 * The log as a plugin, so that a graph keeps a journal by listing it:
 * `graph({ storage, vocab, plugins: [journal(log({ rows }), vocab)] })`.
 *
 * Its `journal` hook records the transaction as applied — one row per
 * component the bundles patched or removed, in the order they arrived — under
 * its writer. A batch carrying more than one writer's work is recorded as one
 * transaction per writer, each holding what its entities' bundles wrote
 * (@yaks/graph `writers`), so an entity's history names who wrote it, as its
 * stamps do.
 *
 * A component the vocabulary declares `journal: false` is not recorded: a
 * process's own bookkeeping, such as the stamps or an effect run. Nor is the
 * deletion of an entity that held nothing else, so such an entity leaves no
 * trace at all. That is the one thing read before the write: on the
 * `precondition` phase, what each entity a bundle deletes holds, gathered with
 * the batch's other reads (`wants`).
 *
 * A component declared `journal: { except: [...] }` is left out on an entity
 * that carries one of those named once the batch is written.
 */
export let journal = (
  n: Log,
  vocab: Vocab,
  opts: {
    name?: string
    record?: Recording
  } = {},
): Plugin => {
  let kept = (comp: string) => vocab.comp(comp)?.journal !== false
  // The components that keep `comp` out of history on an entity carrying one.
  // A branch records all it writes, since merging reads it back.
  let markers = (comp: string): readonly string[] =>
    opts.record?.branch == null && vocab.comp(comp)?.unjournaled || []
  let marked = (comp: string, row?: Bundle) =>
    markers(comp).some((marker) => row?.[marker] != null)
  let deleting = (bundles: Bundle[]): Eid[] => [
    ...new Set(
      bundles.filter((b) => b.$delete === true).map((b) => b.entity.eid),
    ),
  ]
  // An entity as the batch found it, holding something and nothing recorded.
  let unrecorded = (b: Bundle) => {
    let held = comps(b)
    return !dead(b) && held.length > 0 &&
      held.every(([c]) => !kept(c) || marked(c, b))
  }
  return {
    name: opts.name ?? '@yaks/journal',
    namespace: null,
    purge: (_graph, eids) => n.purge(eids),
    erase: (_graph, eids, fields) => n.erase(eids, fields),
    naming: (_graph, values, ids, but) => n.naming(values, ids, but),
    namingSince: () => n.namingSince(),
    retained: (_graph, values) => n.retained(values),
    admission: () => true,
    requests: ['$journal_from'],
    wants: (bundles) => {
      let eids = deleting(bundles)
      return eids.length ? [{ eids }] : []
    },
    hooks: {
      normalize: (
        bundles: Bundle[],
        _tx: Tx,
        _err: unknown,
        context?: HookContext,
      ) => {
        for (let b of bundles) {
          if (!('$journal_from' in b)) continue
          if (!context?.trusted) {
            throw new Refused(
              '$journal_from requires a trusted maintenance write',
            )
          }
          if (
            typeof b.$journal_from != 'string' || minted(b.$journal_from) ||
            !minted(b.entity.eid)
          ) {
            throw new Refused(
              '$journal_from is an exact malformed identity, on a generated destination eid',
            )
          }
        }
        return bundles
      },
      precondition: (bundles: Bundle[], tx: Tx) => {
        for (let b of bundles) {
          if (b.$prune && n.refs(b.entity.eid)) {
            throw new Refused(
              `cannot prune ${b.entity.eid}: journal history still references it; repair with $journal_from first`,
            )
          }
        }
        let eids = deleting(bundles)
        if (!eids.length) return bundles
        return after(tx.get(eids), (found) => {
          let quiet = new Set(
            found.filter(unrecorded).map((b) => b.entity.eid),
          )
          return quiet.size
            ? bundles.map((b) =>
              b.$delete === true && quiet.has(b.entity.eid)
                ? { ...b, [UNRECORDED]: true }
                : b
            )
            : bundles
        })
      },
      commit: (bundles: Bundle[]) => {
        for (let b of bundles) {
          if (typeof b.$journal_from == 'string') {
            n.retarget(b.$journal_from, b.entity.eid)
          }
        }
        return bundles
      },
      journal: (
        bundles: Bundle[],
        tx: Tx,
        _err: unknown,
        context?: HookContext,
      ) => {
        let selective = bundles.filter((b) =>
          !dead(b) && comps(b).some(([c]) => markers(c).length)
        )
        if (!selective.length) return record(bundles, tx, context)
        let eids = [...new Set(selective.map((b) => b.entity.eid))]
        let named = [
          ...new Set(
            selective.flatMap((b) => comps(b).flatMap(([c]) => markers(c))),
          ),
        ]
        return after(
          tx.get(eids, named),
          (rows) =>
            record(
              bundles,
              tx,
              context,
              new Map(rows.map((b) => [b.entity.eid, b])),
            ),
        )
      },
    },
  }

  function record(
    bundles: Bundle[],
    tx: Tx,
    context?: HookContext,
    rows?: Map<Eid, Bundle>,
  ): Bundle[] {
    let writer = writers(bundles)
    let by = new Map<string, { actor: Actor; applied: Patch[] }>()
    // The last patch to each component of each entity. A batch that says
    // one again, with nothing to that component between, moved nothing.
    let last = new Map<string, Patch>()
    let put = (actor: Actor, patch: Patch) => {
      let at = `${patch.target} ${patch.comp}`
      let was = last.get(at)
      if (was && same(was.value, patch.value)) return
      if (patch.comp == 'entity') last.clear()
      last.set(at, patch)
      let key = `${actor.by ?? ''} ${actor.via ?? ''}`
      if (!by.has(key)) by.set(key, { actor, applied: [] })
      by.get(key)!.applied.push(patch)
    }
    for (let b of bundles) {
      if (b[UNRECORDED]) continue
      let target = b.entity.eid
      let actor = writer(target)
      if (dead(b)) {
        put(actor, { target, comp: 'entity', value: null })
        continue
      }
      for (let [comp, value] of comps(b)) {
        if (kept(comp) && !marked(comp, rows?.get(target))) {
          put(actor, { target, comp, value: value ?? null })
        }
      }
    }
    // The write's own moment, the one its stamps carry. A clock read here
    // would date it later, by however long it waited to be written.
    let at = context?.now?.() ?? new Date().toISOString()
    // Where the store keeps versions, the transaction its versions name
    // is the first writer's: the batch's own (@yaks/graph `writers`).
    // Another writer's names it as its `clock`.
    let first = true
    for (let { actor, applied } of by.values()) {
      let taken = tx.clock?.()
      let seq = first ? taken : undefined
      let clock = first ? undefined : taken
      first = false
      n.write(
        { at, by: actor.by ?? null, via: actor.via ?? null },
        applied,
        { ...opts.record, seq, clock },
      )
    }
    return bundles.map((b) => {
      if (!(UNRECORDED in b)) return b
      let { [UNRECORDED]: _, ...rest } = b
      return rest as Bundle
    })
  }
}
