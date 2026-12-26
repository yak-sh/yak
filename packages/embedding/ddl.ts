// Canonical vectors, the changes copies held in memory follow, and the
// embedding queue. An exclusive store notes each changed owner in a set its
// one process clears; shared storage keeps vectors as int8 codes, the owners of
// any still stored as floats, and a journal of every vector written, which each
// process's copy reads on from (./held.ts).

import {
  col,
  type CreateTrigger,
  eq,
  exists,
  type Expr,
  fn,
  lit,
  not,
  NOW,
  op,
  select,
  type Statements,
  type Stmt,
  table,
  val,
  type Write,
} from '@yaks/sql'

/** The vector table's name. */
export let TABLE = 'embedding'

/** The exclusive cache generation. Legacy native metadata stays readable by
 * older CLI processes; new searches ignore it. */
export let BUILD = 'embedding_build'

/** Vectors changed since the exclusive reader refreshed its cache. */
export let DIRTY = 'embedding_dirty'

/** The owners of the vectors shared storage still holds as floats, kept by
 * triggers whoever writes them, so asking whether every vector is codes reads
 * one row (./coded.ts). */
export let FLOATS = 'embedding_floats'

/** Every vector written or deleted on shared storage, in the order the writes
 * committed: each process's copy reads on from the last change it folded in
 * (./held.ts). Triggers append to it, whoever writes, and the sweep trims all
 * but the newest. */
export let JOURNAL = 'embedding_change'

/** The queue's name: one row per entity owed a look, and how many writes have
 * queued it since it was last settled. */
export let OWED = 'embedding_owed'

/** Durable cursors of source tables being reconciled into the queue. */
export let FILL = 'embedding_fill'

// An upsert keeps one notice per owner even when the outer write replaces
// rows: a trigger's `insert or ignore` inherits the outer conflict policy.
let triggers = (['insert', 'update', 'delete'] as const).map((
  event,
): CreateTrigger => ({
  t: 'create trigger',
  name: `${DIRTY}_a${event[0]}`,
  ifNot: true,
  timing: 'after',
  event,
  on: TABLE,
  body: [{
    t: 'insert',
    into: DIRTY,
    cols: ['owner'],
    rows: [[col('owner', event == 'delete' ? 'old' : 'new')]],
    upsert: [{ on: [col('owner')] }],
  }],
}))

// Each vector written, changed or deleted, journaled in the statement that
// wrote it.
let journaled = (['insert', 'update', 'delete'] as const).map((
  event,
): CreateTrigger => ({
  t: 'create trigger',
  name: `${JOURNAL}_a${event[0]}`,
  ifNot: true,
  timing: 'after',
  event,
  ...event == 'update' ? { of: ['model', 'vec'] } : {},
  on: TABLE,
  body: [{
    t: 'insert',
    into: JOURNAL,
    cols: ['owner'],
    rows: [[col('owner', event == 'delete' ? 'old' : 'new')]],
  }],
}))

/**
 * Heal a store whose vector tables were made while their key was named
 * `entity`: each such table has the column renamed to `owner`, which SQLite
 * carries into every trigger and index that names it. Run it before
 * {@link schema}. It can be deleted once every store has opened with it.
 */
export let rekey = (db: Statements): void => {
  for (let name of [TABLE, DIRTY, OWED]) {
    let cols = db.query({ t: 'pragma', name: 'table_info', arg: name })
    if (!cols.some((c) => c.name == 'entity')) continue
    db.query({
      t: 'alter table',
      table: name,
      rename: { column: 'entity', to: 'owner' },
    })
  }
}

/**
 * The schema the vectors need, as ordered statements. Run them after the
 * component tables exist — the table references the entity spine. Every
 * statement is idempotent, so a table that already exists is left as it is.
 */
export let schema = (
  ownership: Statements['ownership'] = 'exclusive',
): Stmt[] => [
  {
    t: 'create table',
    name: TABLE,
    ifNot: true,
    cols: [
      {
        name: 'owner',
        type: 'integer',
        pk: true,
        ref: { table: 'entity', cols: ['id'] },
      },
      { name: 'model', type: 'text', notNull: true },
      { name: 'hash', type: 'text', notNull: true },
      { name: 'vec', type: 'blob', notNull: true },
      { name: 'at', type: 'text', notNull: true, default: NOW },
    ],
  },
  {
    t: 'create index',
    name: `${TABLE}_model`,
    on: TABLE,
    cols: [col('model')],
    ifNot: true,
  },
  {
    t: 'create table',
    name: BUILD,
    ifNot: true,
    cols: [
      { name: 'id', type: 'integer', pk: true, check: eq(col('id'), lit(1)) },
      { name: 'n', type: 'integer', notNull: true },
      { name: 'model', type: 'text' },
      { name: 'dim', type: 'integer' },
      { name: 'rows', type: 'integer' },
    ],
  },
  // The exclusive cache has not loaded a generation yet.
  {
    t: 'insert',
    or: 'ignore',
    into: BUILD,
    cols: ['id', 'n'],
    rows: [[lit(1), lit(0)]],
  },
  ...(ownership == 'exclusive' ? tracked() : coded()),
  {
    t: 'create table',
    name: OWED,
    ifNot: true,
    cols: [
      { name: 'owner', type: 'integer', pk: true },
      { name: 'n', type: 'integer', notNull: true },
    ],
  },
  {
    t: 'create table',
    name: FILL,
    ifNot: true,
    cols: [
      { name: 'name', type: 'text', pk: true },
      { name: 'after', type: 'integer', notNull: true },
      { name: 'last', type: 'integer', notNull: true },
    ],
  },
]

let tracked = (): Stmt[] => [{
  t: 'create table',
  name: DIRTY,
  ifNot: true,
  cols: [{ name: 'owner', type: 'integer', pk: true }],
}, ...triggers]

let coded = (): Stmt[] => [
  {
    t: 'create table',
    name: FLOATS,
    ifNot: true,
    cols: [{ name: 'owner', type: 'integer', pk: true }],
  },
  seed,
  ...floats,
  {
    // Autoincrement, so a number is never handed out twice: a copy that has
    // read to change n reads on from n + 1, and a first change past that says
    // the trim took what it had not read.
    t: 'create table',
    name: JOURNAL,
    ifNot: true,
    cols: [
      { name: 'seq', type: 'integer', pk: true, autoincrement: true },
      { name: 'owner', type: 'integer', notNull: true },
    ],
  },
  ...journaled,
]

// Whether a stored vector is floats: codes have a length floats never do
// (./vector.ts `packCodes`).
let isFloats = (vec: Expr) =>
  op('!=', op('%', fn('length', vec), lit(4)), lit(1))

let forget = (owner: Expr): Write => ({
  t: 'delete',
  from: FLOATS,
  where: eq(col('owner'), owner),
})

// The set follows each vector as the statement that wrote it left it.
let floats = (['insert', 'update', 'delete'] as const).map((
  event,
): CreateTrigger => ({
  t: 'create trigger',
  name: `${FLOATS}_a${event[0]}`,
  ifNot: true,
  timing: 'after',
  event,
  ...event == 'update' ? { of: ['vec'] } : {},
  on: TABLE,
  body: event == 'delete' ? [forget(col('owner', 'old'))] : [
    forget(col('owner', 'new')),
    {
      t: 'insert',
      into: FLOATS,
      cols: ['owner'],
      q: select({
        cols: [col('owner', 'new')],
        where: isFloats(col('vec', 'new')),
      }),
    },
  ],
}))

// A store whose vectors predate the triggers notes its floats once: in the
// unit that makes the triggers, and only while they are missing. The guard is
// the outer side of a cross join, so a store that has them reads its
// catalogue, not its vectors.
let seed: Write = {
  t: 'insert',
  into: FLOATS,
  cols: ['owner'],
  q: select({
    cols: [col('owner', 'e')],
    from: {
      t: 'from',
      as: 'g',
      q: select({
        cols: [lit(1)],
        where: not(exists(select({
          cols: [lit(1)],
          from: table('sqlite_master'),
          where: eq(col('name'), val(floats[0].name)),
        }))),
      }),
    },
    joins: [{ how: 'cross', src: table(TABLE, 'e') }],
    where: isFloats(col('vec', 'e')),
  }),
  upsert: [{ on: [col('owner')] }],
}
