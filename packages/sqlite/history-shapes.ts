// History's archetypes. What an entity holds now, its archetype pointer says;
// `$archetype$versions` says what it held and lost: on main, one row for each
// component removed from an entity, `$to` its latest removal, left where the
// entity takes the component back. So a past read's candidates are what the
// pointer names and what was lost since, and each component's own versions say
// whether it stood then. A branch has no pointer of its own, so its rows name
// every component it wrote, held or removed.
import {
  and,
  col,
  type CreateIndex,
  type Delete,
  type Driver,
  eq,
  exists,
  fn,
  type Insert,
  left,
  lit,
  type Mode,
  ne,
  not,
  oneOf,
  op,
  or,
  select,
  type Stmt,
  table,
  type Update,
  val,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { tablesOf } from '@yaks/archetype/sets'

export let FROM = '$from', TO = '$to', BRANCH = '$branch', BESIDE = '$versions'
export let beside = (comp: string): string => `${comp}${BESIDE}`
/** The component a table of versions is beside; undefined for any other. */
export let besideOf = (table: string): string | undefined =>
  table.endsWith(BESIDE) ? table.slice(0, -BESIDE.length) : undefined
export let SHAPES = '$archetype$versions'
let columns = ['entity', 'component', BRANCH, FROM, TO]

/** A vocabulary index of a component table, kept over its versions too, so a
 * read of the past seeks as a read of the present does. Never unique. */
export let mirrored = (i: CreateIndex): CreateIndex => ({
  ...i,
  name: beside(i.name),
  on: beside(i.on),
  unique: false,
})

export let shapeDdl: Stmt[] = [{
  t: 'create table',
  name: SHAPES,
  ifNot: true,
  cols: [
    {
      name: 'entity',
      type: 'integer',
      notNull: true,
      ref: { table: 'entity', cols: ['id'] },
    },
    { name: 'component', type: 'text', notNull: true },
    { name: BRANCH, type: 'integer', notNull: true },
    { name: FROM, type: 'integer' },
    { name: TO, type: 'integer', notNull: true },
  ],
}, {
  t: 'create index',
  name: `${SHAPES}.key`,
  on: SHAPES,
  ifNot: true,
  unique: true,
  cols: ['entity', 'component', BRANCH, TO].map((c) => col(c)),
}]

// Repair a missing index from the versions: each component an entity has
// versions of and none open is lost at the last one's end, and a branch's rows
// are its own.
let copied = (comp: string): Insert[] => {
  let into = { t: 'insert' as const, into: SHAPES, cols: columns }
  return [{
    ...into,
    q: select({
      cols: [
        col('entity'),
        lit(comp),
        lit(0),
        lit(null),
        fn('max', col(TO)),
      ],
      from: table(beside(comp)),
      where: eq(col(BRANCH), lit(0)),
      group: [col('entity')],
      having: ne(fn('min', col(TO)), lit(0)),
    }),
  }, {
    ...into,
    q: select({
      cols: [col('entity'), lit(comp), col(BRANCH), col(FROM), col(TO)],
      from: table(beside(comp)),
      where: ne(col(BRANCH), lit(0)),
    }),
  }]
}
export let shapeSeeds = (
  comps: string[],
  made: (name: string) => boolean,
): Stmt[] => made(SHAPES) ? comps.flatMap(copied) : []

/** A row's membership changed. Main keeps only what is lost, so there a birth
 * writes nothing; a branch keeps each component's open row and its removal. */
export let shaped = (
  comp: string,
  owners: number[],
  branch: number,
  tx: number,
  present: boolean,
): (Insert | Update | Delete)[] => {
  if (!owners.length) return []
  let own = and(
    oneOf(col('entity'), owners),
    eq(col('component'), lit(comp)),
    eq(col(BRANCH), val(branch)),
  )
  if (!branch) {
    return present ? [] : [
      { t: 'delete', from: SHAPES, where: own },
      {
        t: 'insert',
        into: SHAPES,
        cols: columns,
        rows: owners.map((
          id,
        ) => [val(id), lit(comp), lit(0), lit(null), val(tx)]),
      },
    ]
  }
  if (present) {
    return [{
      t: 'insert',
      into: SHAPES,
      cols: columns,
      q: select({
        cols: [col('id', 'e'), lit(comp), val(branch), val(tx), lit(0)],
        from: table('entity', 'e'),
        where: and(
          oneOf(col('id', 'e'), owners),
          not(exists(select({
            cols: [lit(1)],
            from: table(SHAPES, 's'),
            where: and(
              eq(col('entity', 's'), col('id', 'e')),
              eq(col('component', 's'), lit(comp)),
              eq(col(BRANCH, 's'), val(branch)),
              eq(col(TO, 's'), lit(0)),
            ),
          }))),
        ),
      }),
    }]
  }
  return [
    {
      t: 'delete',
      from: SHAPES,
      where: and(
        own,
        eq(col(TO), lit(0)),
        exists(select({
          cols: [lit(1)],
          from: table(SHAPES, 'closed'),
          where: and(
            eq(col('entity', 'closed'), col('entity', SHAPES)),
            eq(col('component', 'closed'), lit(comp)),
            eq(col(BRANCH, 'closed'), val(branch)),
            eq(col(TO, 'closed'), val(tx)),
          ),
        })),
      ),
    },
    {
      t: 'update',
      table: SHAPES,
      set: { [TO]: val(tx) },
      where: and(own, eq(col(TO), lit(0))),
    },
    // A first branch removal must shadow the main row even if the branch never
    // opened its own membership span.
    {
      t: 'insert',
      or: 'ignore',
      into: SHAPES,
      cols: columns,
      rows: owners.map((
        id,
      ) => [val(id), lit(comp), val(branch), val(tx), val(tx)]),
    },
  ]
}

/** Where clearing main's open rows has reached, in `server_meta`: the last
 * entity taken, or `done`. Main kept a row for what an entity still holds
 * until its archetype pointer answered that. */
export let SHEDDING = 'history:shedding'

/** Clear one page of main's open rows: those of the entities past `after`,
 * `limit` rows at most read. Answers the last entity taken, or null where none
 * is left. */
export let shedPage = (
  driver: Driver,
  after: number,
  limit: number,
): number | null => {
  let page = driver.query(select({
    cols: [col('entity')],
    from: table(SHAPES),
    where: op('>', col('entity'), val(after)),
    order: [col('entity')],
    limit: lit(limit),
  }))
  if (!page.length) return null
  let upto = Number(page.at(-1)!.entity)
  driver.query({
    t: 'delete',
    from: SHAPES,
    where: and(
      op('>', col('entity'), val(after)),
      op('<=', col('entity'), val(upto)),
      eq(col(BRANCH), lit(0)),
      eq(col(TO), lit(0)),
    ),
  })
  return upto
}

/** The tables these owners may have held at this time: what main's pointer
 * names, and what was lost since. A table named that held nothing then answers
 * no row. Branch rows override the components that branch wrote. */
export let pastShapes = (
  driver: Driver,
  vocab: Vocab,
  ids: number[],
  names: readonly string[],
  mode: Mode,
): Map<number, string[]> => {
  if (!ids.length) return new Map()
  let found = new Map(ids.map((id) => [id, new Set<string>()]))
  let branch = 'branch' in mode ? mode.branch : 0
  let at = 'at' in mode ? mode.at : mode.fork
  for (
    let row of driver.query(select({
      cols: [col('id', 'e'), col('tables', 'a')],
      from: { t: 'table', name: 'entity', schema: 'main', as: 'e' },
      joins: [
        left(
          { t: 'table', name: 'archetype', schema: 'main', as: 'a' },
          eq(col('entity', 'a'), col('archetype', 'e')),
        ),
      ],
      where: oneOf(col('id', 'e'), ids),
    }))
  ) {
    // One no pointer speaks for yet may have held any of them.
    let held = row.tables == null ? names : tablesOf(row.tables, vocab)
    for (let name of held) found.get(Number(row.id))!.add(name)
  }
  // A row main left open names one it held, from when main kept those too.
  let lost = and(
    eq(col(BRANCH), lit(0)),
    or(eq(col(TO), lit(0)), op('>', col(TO), val(at))),
  )
  let rows = driver.query(select({
    cols: columns.map((c) => col(c)),
    from: table(SHAPES),
    where: and(
      oneOf(col('entity'), ids),
      branch ? or(lost, eq(col(BRANCH), val(branch))) : lost,
    ),
  }))
  for (let row of rows) {
    if (Number(row[BRANCH]) == 0) {
      found.get(Number(row.entity))!.add(String(row.component))
    }
  }
  // Any branch row, closed or open, shadows main's component. Its open row
  // says it holds it now, even if the same transaction closed another row.
  let own = rows.filter((r) => Number(r[BRANCH]) == branch && branch != 0)
  for (let r of own) found.get(Number(r.entity))!.delete(String(r.component))
  for (let r of own) {
    if (Number(r[TO]) == 0) {
      found.get(Number(r.entity))!.add(String(r.component))
    }
  }
  let allowed = new Set(names)
  return new Map(
    [...found].map((
      [id, held],
    ) => [id, [...held].filter((n) => allowed.has(n))]),
  )
}
