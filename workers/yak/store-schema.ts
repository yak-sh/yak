// Stored words and schema fitting, independent of a Durable Object host.
import { blobRead, blobSchema } from '@yaks/blob'
import {
  rekey,
  schema as vectorSchema,
  triggers as queueTriggers,
  watch as watchEmbedding,
} from '@yaks/embedding'
import { adopt, type Field, indexed, schema as ftsSchema } from '@yaks/fts'
import { once } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { ddl as journalDdl } from '@yaks/journal'
import { history as historyOf } from '@yaks/journal/graph'
import {
  among,
  and,
  array,
  call,
  cell,
  col,
  type CreateTable,
  type Derived,
  type Driver,
  eq,
  fn,
  ge,
  type History,
  type Insert,
  lt,
  not,
  op,
  parts,
  render,
  select,
  type Stmt,
  sub,
  table,
  val,
} from '@yaks/sql'
import {
  add,
  bindStorage,
  FIT,
  follow,
  forget,
  installed,
  printed,
  printFor,
  printOf,
  schema,
  type Seat,
  statements,
  storage,
  unseat,
} from '@yaks/sqlite'
import type { Vocab } from '@yaks/vocab'
import { GIT_STORE } from '@yaks/platform/door'
import { PLATFORM_STORE } from '@yaks/platform/names'
import {
  documented,
  lifecycleColumns,
  respelled,
  unholed,
  unworded,
} from './migrate.ts'
import { appDerived, appWords, numbered, storeWords } from './vocab.ts'
import { texts } from './embedding-read.ts'
import { versions } from '@yaks/platform/config'
import { directoryDerived } from '@yaks/platform/directory-derived'

let storeKind = (name: string) =>
  name == PLATFORM_STORE ? 'directory' : name == GIT_STORE ? 'git' : 'app'

/** What a store raises out of its words (`#build`): the words, whether it is
 * one of the platform's own two stores rather than an app, what its storage
 * reads a stored value through, which properties are searched, and the schema
 * as one word: its print (@yaks/sqlite `follow`), and the stamp an older
 * release kept in `yak_kv`, which a rollback still reads. The print and the
 * stamp render the whole schema, so they are made when first asked, which a
 * store whose schema this code already stood up never does (`#schema`).
 * `key` names the shape in every isolate: which store and which words. */
export type Shape = {
  readonly words: ReturnType<typeof storeWords>
  readonly vocab: Vocab
  own: boolean
  readonly derived: Derived
  readonly searchable: Field[]
  /** how the store keeps versions, where it does: an app store whose data
   * requires @yaks/journal (config.ts `versions`) */
  history?: History
  /** what the store's schema holds beside its own tables: the blob table,
   * the search indexes, the vectors and, where its words keep one, the
   * journal */
  readonly beside: Stmt[]
  readonly print: string
  readonly stamp: string
  readonly ddl: Stmt[]
  /** what the store keeps over its component tables beside its own schema
   * (the search indexes and the embedding queue's triggers), made with a
   * component's table by its first write (@yaks/sqlite `over`) */
  readonly over: Stmt[]
  overFor: (layout: Vocab) => Stmt[]
  readonly key: string
}

// Fixed kinds and the core app shape live for this isolate. App declarations
// use a bounded cache; a burst of them cannot evict the fixed shapes. A shape
// is pure in which store it is and the `vocab.json` it holds, so a wake under
// cached words loads, renders and hashes nothing.
let shapes = new Map<string, Shape>()
let fixedShapes = new Map<string, Shape>()
let SHAPES = 16

// The text of a declaration that declares nothing, whatever steps it says it
// holds.
let BARE = /^\{("\$defs":\{\})?(,?"\$speaks":\{[^{}]*\})?\}$/

// Whether a store is one of the platform's own two rather than an app's.
export let ownStore = (name: string) =>
  name == PLATFORM_STORE || name == GIT_STORE

export let shapeOf = (
  name: string,
  declared: string | null,
  versioned = false,
): Shape => {
  // Neither the directory nor the git object graph is an app: each speaks its
  // own words whatever it holds, so its name is the whole key.
  let own = ownStore(name)
  let fixed = own || declared == null || BARE.test(declared)
  let kept = !own && versioned
  let key = (own ? name : fixed ? 'app' : `app ${declared}`) +
    (kept ? ' versions' : '')
  let cache = fixed ? fixedShapes : shapes
  let held = cache.get(key)
  if (held) {
    if (!fixed) {
      cache.delete(key)
      cache.set(key, held)
    }
    return held
  }
  // Composed when first asked for: a wake whose store stands at its fitted
  // shape asks that shape's key alone (graph.ts `#stood`).
  let composed = once(() => {
    let words = own ? storeWords(storeKind(name)) : appWords(declared ?? {})
    let { vocab } = words
    let read = blobRead(vocab)
    // The directory says who is a test and when each was last active, which
    // no row stores (@yaks/platform/directory-derived).
    let derived = {
      ...words.derived,
      ...read,
      ...(name == PLATFORM_STORE
        ? directoryDerived
        : own
        ? {}
        : appDerived(vocab, read)),
    }
    return { words, vocab, read, derived, searchable: indexed(vocab) }
  })
  // The blob table first: the `doc_value` view and the search triggers read a
  // body's text out of it, so it has to be standing before they are.
  let after = () => {
    let { vocab, read, searchable } = composed()
    return [
      ...ftsSchema(searchable, read, vocab),
      ...vectorSchema(),
      ...(kept || vocab.comp('_tx') ? journalDdl(vocab) : []),
    ]
  }
  let history = kept ? historyOf(versions.with) : undefined
  // The print is the box's (packages/cli/host.ts): the storage's own print,
  // which carries the revision of the fitting that brings standing tables to
  // it (@yaks/sqlite `FIT`), and every statement beside it. The stamp is the
  // same schema in the shape an older release kept, for a rollback to find.
  let print: string | undefined, stamp: string | undefined
  let ddl: Stmt[] | undefined, named: string | undefined
  let over = new WeakMap<Vocab, Stmt[]>()
  let beside: Stmt[] | undefined
  let overFor = (layout: Vocab) => {
    let held = over.get(layout)
    if (!held) {
      let { vocab, read, searchable } = composed()
      over.set(
        layout,
        held = [
          ...ftsSchema(searchable, read, layout),
          ...queueTriggers(texts(vocab, read)),
        ],
      )
    }
    return held
  }
  let shape: Shape = {
    get words() {
      return composed().words
    },
    get vocab() {
      return composed().vocab
    },
    own,
    get derived() {
      return composed().derived
    },
    get searchable() {
      return composed().searchable
    },
    ...history ? { history } : {},
    get beside() {
      return beside ??= [...blobSchema(), ...after()]
    },
    get print() {
      return print ??= printOf(
        `${INSTALL}:${printFor(shape.vocab, shape.derived)}${
          history ? ';history' : ''
        }`,
        shape.beside,
      )
    },
    get ddl() {
      return ddl ??= [
        ...blobSchema(),
        ...schema(shape.vocab, shape.derived),
        ...after(),
      ]
    },
    get over() {
      return overFor(shape.vocab)
    },
    overFor,
    get stamp() {
      return stamp ??= sha256(
        [
          FIT,
          INSTALL,
          ...history ? ['history'] : [],
          ...shape.ddl.map((s) => render(s).sql),
        ].join('\n'),
      )
    },
    get key() {
      return named ??= sha256(key)
    },
  }
  cache.set(key, shape)
  if (shapes.size > SHAPES) shapes.delete(shapes.keys().next().value!)
  return shape
}

export let KV: CreateTable = {
  t: 'create table',
  name: 'yak_kv',
  ifNot: true,
  cols: [
    { name: 'k', type: 'text', pk: true },
    { name: 'v', type: 'text', notNull: true },
  ],
}

// A runtime that names no version (a test, a local run) is named by its
// process: the code it runs cannot change while it lives. Cloudflare can
// load this module before allowing any randomness, so mint on first use.
let processVersion: string | undefined
let localVersion = () => processVersion ??= `process ${crypto.randomUUID()}`

// What a schema pass is remembered by: the Worker version it ran under, the
// words it fitted and the stamp it left. A wake finding the same three renders
// no schema; one finding any moved asks the print again.
export let fitOf = (
  version: string | null,
  key: string,
  schema: string | null,
): string => `${version ?? localVersion()} ${key} ${schema ?? ''}`
export let stands = (held: string | null, fit: string): boolean => held == fit

type Read = (key: string) => string | null
type Write = (key: string, value: string) => void

let slotWrite: Insert = {
  t: 'insert',
  into: KV.name,
  cols: ['k', 'v'],
  upsert: [{ on: [col('k')], set: { v: col('v', 'excluded') } }],
}

// A branch's declaration (graph.ts `#branchWords`) is kept once, under its
// hash, however many branches say it: `branch-words:<id>` names the
// `words:<sha>` slot holding the text. Every draft leaves its branch behind,
// trashed and restorable, and nothing purges one, so a store holds hundreds
// saying the same few declarations. The names differ from the `branch:<id>` of
// an earlier release, so that code, rolled back to, reads no pointer as words.
let WORDS = 'words:'
let SAID = 'branch-words:'

// The slots whose keys start with `prefix`, which ends in a colon.
let under = (prefix: string) =>
  and(
    ge(col('k'), val(prefix)),
    lt(col('k'), val(prefix.slice(0, -1) + ';')),
  )

/** The Store's raw key/value slots, with a cache its transaction holder clears. */
export let slotsOf = <K extends string = string>(
  driver: () => Driver,
  cache = new Map<K, string | null>(),
) => ({
  /** Each declaration the branches hold, in the order each was first said:
   * the few texts alone, however many branches say them. */
  branches: (): string[] =>
    driver().query(select({
      cols: [col('v')],
      from: table(KV.name),
      where: under(WORDS),
      order: [col('rowid')],
    })).map((row) => String(row.v)),
  /** The declaration branch `id` holds, or null where it said none. */
  said: (id: number): string | null => {
    let [row] = driver().query(select({
      cols: [col('v')],
      from: table(KV.name),
      where: eq(
        col('k'),
        sub(select({
          cols: [col('v')],
          from: table(KV.name),
          where: eq(col('k'), val(SAID + id)),
        })),
      ),
    }))
    return row ? String(row.v) : null
  },
  /** Branch `id` says `words` from now on, and a declaration no branch says
   * any more goes. Run it in a transaction. */
  say: (id: number, words: string): void => {
    let key = WORDS + sha256(words)
    driver().query({
      ...slotWrite,
      rows: [[val(key), val(words)], [val(SAID + id), val(key)]],
    })
    driver().query({
      t: 'delete',
      from: KV.name,
      where: and(
        under(WORDS),
        not(among(
          col('k'),
          select({
            cols: [col('v')],
            from: table(KV.name),
            where: under(SAID),
          }),
        )),
      ),
    })
  },
  /** Declarations an earlier release kept whole under each branch
   * (`branch:<id>`), each kept once, in the order that release read them, so
   * the schema they widen stands. Run it in a transaction. */
  gather: (): void => {
    let whole = under('branch:')
    let held = driver().query(select({
      cols: [col('v')],
      from: table(KV.name),
      where: whole,
      group: [col('v')],
      order: [fn('min', col('k'))],
    }))
    if (!held.length) return
    for (let { v } of held) {
      let words = String(v), key = WORDS + sha256(words)
      driver().query({ ...slotWrite, rows: [[val(key), val(words)]] })
      driver().query({
        ...slotWrite,
        q: select({
          cols: [
            op(
              '||',
              val(SAID),
              fn('substr', col('k'), val('branch:'.length + 1)),
            ),
            val(key),
          ],
          from: table(KV.name),
          where: and(whole, eq(col('v'), val(words))),
        }),
      })
    }
    driver().query({ t: 'delete', from: KV.name, where: whole })
  },
  read: (key: K): string | null => {
    if (cache.has(key)) return cache.get(key)!
    let [row] = driver().query(select({
      cols: [col('v')],
      from: table(KV.name),
      where: eq(col('k'), val(key)),
    }))
    let value = row ? String(row.v) : null
    cache.set(key, value)
    return value
  },
  prefetch: (keys: readonly K[]): void => {
    let missing = keys.filter((key) => !cache.has(key))
    if (!missing.length) return
    let rows = driver().query(select({
      cols: [col('k'), col('v')],
      from: table(KV.name),
      where: among(col('k'), array(missing)),
    }))
    for (let key of missing) cache.set(key, null)
    for (let { k, v } of rows) cache.set(k as K, String(v))
  },
  write: (key: K, value: string) => {
    driver().query({
      ...slotWrite,
      rows: [[val(key), val(value)]],
    })
    cache.set(key, value)
  },
  writeAll: (entries: readonly (readonly [K, string])[]): void => {
    for (let batch of parts(entries)) {
      driver().query({
        ...slotWrite,
        q: select({
          cols: [cell(0), cell(1)],
          from: call('json_each', [val(batch)]),
          where: and(),
        }),
      })
    }
    for (let [key, value] of entries) cache.set(key, value)
  },
  /** `key` read as `value` from now on, before it is written: a reader that
   * holds a word must still `write` it. */
  hold: (key: K, value: string) => {
    cache.set(key, value)
  },
})

/** Rewrite held declarations before any graph or schema reads them. */
export let reshapeSlots = (read: Read, write: Write) => {
  let shapes = [
    ['vocab', documented],
    ['tools', unholed],
    ['tools', unworded],
    ['tools', respelled],
  ] as const
  for (let [key, to] of shapes) {
    let held = read(key)
    let next = held && to(held)
    if (next) write(key, next)
  }
}

// Installation semantics participate in the Store print even when its words
// did not change (for example, a component removed by an earlier release, the
// journal an app store no longer keeps, or a component's table made by its
// first write rather than here, @yaks/sqlite `raise`, which code that made
// every table here must find a store still owes it, or a print an earlier
// release kept over columns that were not there: a candidate's rolled-back
// schema read back from the catalogue, @yaks/sql `tracked`, or a contract's
// drop, @yaks/sqlite `unseat`).
export let INSTALL = 8

/** What one schema pass is asked for: a store's words and the schema they
 * compose ({@link Shape}). */
export type Pass =
  & Pick<
    Shape,
    'vocab' | 'derived' | 'beside' | 'print' | 'stamp' | 'own' | 'history'
  >
  & Partial<Pick<Shape, 'overFor'>>

/** The schema a store's words compose, brought over whatever the object
 * holds: its storage's own install (@yaks/sqlite), with what stands beside
 * it, the search indexes adopted and the vectors' watch kept. Before it, what
 * an older release left that these words no longer read is moved out of the
 * way (migrate.ts). What it had to leave undone comes back for the caller to
 * report, and the store serves the shape it holds: a table that could not be
 * fitted, and a new unique index the rows already there break. */
export let install = (
  d: Driver,
  { vocab, derived, beside, history, overFor }: Pick<
    Pass,
    'vocab' | 'derived' | 'beside' | 'history' | 'overFor'
  >,
): Error[] => {
  vocab = bindStorage(d, vocab)
  let read = blobRead(vocab)
  lifecycleColumns(d, vocab)
  // The vectors' tables were once keyed by `entity`, which `add` would see as
  // a column `owner` to add beside it.
  rekey(statements(d))
  let left = [
    // The blob table first: the `doc_value` view and the search triggers
    // read a body's text out of it.
    ...add(d, [
      ...blobSchema(),
      ...(history || vocab.comp('_tx') ? journalDdl(vocab) : []),
    ]),
    // What it leaves undone is answered here, for the caller to report once.
    // Versions a store begins to keep are seeded a page at a time, by its
    // alarm (graph.ts `#seeding`), so no install writes a row per row held.
    ...storage(d, vocab, {
      derived,
      number: numbered(vocab),
      report: () => {},
      ...history ? { history, paced: true } : {},
    }).install(overFor?.(vocab) ?? beside),
    ...add(d, vectorSchema()),
  ]
  adopt(d, indexed(vocab), read, { heal: false })
  if (!left.length) watchEmbedding(statements(d), texts(vocab, read))
  return left
}

/** The words a store's declaration let go of, `comp` or `comp.prop`, dropped:
 * a component's table, and a property's column (@yaks/sqlite `unseat`). The
 * caller decided they go (vocab.ts `grew` lets one go only once nothing is
 * stored under it), and the next pass ({@link install}) makes again what the
 * schema still wants of what went with them. */
export let contract = (d: Driver, names: readonly string[]) =>
  unseat(
    d,
    names.map((name): Seat => {
      let [comp, prop] = name.split('.')
      return prop ? [comp, prop] : [comp]
    }),
  )

/** One wake's schema pass, for the print a vocabulary renders to and the
 * stamp an older release kept. The stamp decides when the pass ({@link
 * install}) runs while that release can still run (a rollback): where the store
 * holds another, the print is forgotten and the pass runs again; where it
 * holds this one and its install receipt stands, a print the store lacks is
 * recorded with no pass. A pass
 * that leaves something undone leaves the print unrecorded, so the next wake
 * tries again, and `stamp` is what the store is to record as its own once the
 * pass ran clean.
 *
 * The platform's own two stores speak only the words this code gives them,
 * so what their files hold beyond those, an emptied table or a column no row
 * holds a value in, is shed (@yaks/sqlite `follow`). An app's words can
 * shrink and grow back (a release rolled back, a declaration restored), so
 * an app's store keeps everything and only its explicit contract removes. */
export let passed = (
  d: Driver,
  shape: Pass,
  held: string | null,
  pass = install,
): { left: Error[]; stamp: string | null } => {
  let { beside, print, stamp, own } = shape
  let vocab = bindStorage(d, shape.vocab)
  let left: Error[] = []
  let ran = false
  if (held && held != stamp) forget(d, print)
  follow(d, print, () => {
    // A contract that dropped a column took the install receipt with it
    // (@yaks/sqlite `unseat`): the stamp says what was installed, not what
    // stands, so the pass runs again.
    if (held == stamp && installed(d)) return
    left = pass(d, shape)
    if (left.length) return false
    ran = true
  }, own ? { vocab, beside } : undefined)
  return { left, stamp: ran ? stamp : null }
}

/** Whether a fit that moved only by its Worker version leaves the schema
 * where it stands: the store holds this code's stamp and has recorded its
 * print, so the pass ({@link passed}) would not run. A read can be served over
 * it; the fit's once-a-version work (requirements, index adoption, the
 * embedding watch) waits for the next full start, which writes `fitted`. */
export let unmoved = (
  driver: Driver,
  shape: Pick<Shape, 'print' | 'stamp'>,
  read: Read,
): boolean => read('schema') == shape.stamp && printed(driver, shape.print)

/** Fit the stored vocabulary over existing SQLite tables and retain its receipt. */
export let fitSchema = (
  driver: Driver,
  shape: Pass & Pick<Shape, 'key'>,
  read: Read,
  write: Write,
  version: () => string | null,
  report?: (error: Error, tags: Record<string, string>) => unknown,
): Error[] => {
  let held = read('schema')
  if (!(read('name') || held)) return []
  let fitted = () => fitOf(version(), shape.key, read('schema'))
  if (stands(read('fitted'), fitted())) {
    bindStorage(driver, shape.vocab)
    return []
  }
  let { left, stamp } = passed(driver, shape, held)
  if (stamp) write('schema', stamp)
  // A draft written by an older runtime could raise a component without its
  // search and embedding objects while retaining the schema stamp. Fit them
  // once this version, including terms and queued embeddings for held rows.
  if (!left.length && !stamp) {
    let read = blobRead(shape.vocab)
    adopt(driver, indexed(shape.vocab), read, { heal: false })
    watchEmbedding(statements(driver), texts(shape.vocab, read))
  }
  let fit = fitted()
  if (!left.length) write('fitted', fit)
  if (report) {
    for (let e of left) {
      report(e, { request: 'schema fit', store: read('name') ?? '' })
    }
  }
  return left
}
