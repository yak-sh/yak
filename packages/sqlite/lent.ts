// The versions a store with history keeps (./history.ts), lent as data: what
// each entity's component held, and the transactions it held it between. A
// history plugin (@yaks/journal) reads its values here, and never the tables
// they stand in.

import {
  absentDerived,
  among,
  and,
  array,
  as,
  type Backings,
  type BindOpts,
  col,
  derivedOf,
  type Driver,
  eq,
  exists,
  type Expr,
  field,
  isNull,
  left,
  lit,
  ne,
  oneOf,
  op,
  or,
  select,
  table,
  val,
  type Version,
  type Versions,
  type VersionsAsked,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { tablesOf } from '@yaks/archetype/sets'
import { ledger } from './ledger.ts'
import { versionedIn } from './history.ts'
import { beside, BRANCH, FROM, SHAPES, TO } from './history-shapes.ts'
import { unraised } from './raise.ts'
import { versionsIn } from './read.ts'

// The components these entities have held at any time: what their archetypes
// name and what they lost, so a read asks only the tables that hold them.
let worn = (driver: Driver, vocab: Vocab, ids: number[]): string[] => {
  let now = driver.query(select({
    cols: [col('eid', 'e'), col('tables', 'a')],
    from: table('entity', 'e'),
    joins: [
      left(
        table('archetype', 'a'),
        eq(col('entity', 'a'), col('archetype', 'e')),
      ),
    ],
    where: oneOf(col('id', 'e'), ids),
  }))
  // The open transaction's ledger says what a pointer does not yet.
  let book = ledger(driver)
  let held = now.map((r) => {
    let pointed = r.tables == null ? null : tablesOf(r.tables, vocab)
    return book.held(String(r.eid), pointed) ?? pointed
  })
  // One nothing speaks for may have held any of them.
  if (held.some((h) => !h)) return versionedIn(driver, vocab)
  let lost = driver.query(select({
    distinct: true,
    cols: [col('component')],
    from: table(SHAPES),
    where: and(oneOf(col('entity'), ids), eq(col(BRANCH), lit(0))),
  }))
  return [
    ...new Set([
      ...held.flatMap((h) => h!),
      ...lost.map((r) => String(r.component)),
    ]),
  ]
}

// A computed property reads other components' live tables, and one nothing has
// written yet has none: it reads as worn by nobody, as in ./read.ts `get`.
let standing = (driver: Driver, vocab: Vocab, opts: BindOpts): BindOpts => {
  let absent = opts.absent ?? unraised(driver, vocab)
  return absent.length
    ? {
      ...opts,
      absent,
      derived: absentDerived(vocab, derivedOf(vocab, opts.derived), absent),
    }
    : opts
}

/** The versions main keeps in the store over `driver`, read with `opts` as
 * its reads are. */
export let versions = (
  driver: Driver,
  vocab: Vocab,
  opts: () => BindOpts = () => ({}),
): Versions => ({
  of: ({ eids, comps, since, until, text }: VersionsAsked) => {
    let named = (where: Expr) =>
      driver.query(select({
        cols: [col('id'), col('eid')],
        from: table('entity'),
        where,
      })).map((r): [number, string] => [Number(r.id), String(r.eid)])
    let names = new Map(eids ? named(among(col('eid'), array(eids))) : [])
    if (eids && !names.size) return []
    let ids = eids && [...names.keys()]
    let stand = versionedIn(driver, vocab)
    let reads = standing(driver, vocab, opts())
    let asked = comps ?? (ids ? worn(driver, vocab, ids) : stand)
    // A component no longer kept (`journal: false`) has what was kept before;
    // one never kept has none, nor one nobody has written.
    let found = asked.filter((c) => c != 'archetype' && stand.includes(c))
      .flatMap((comp) => {
        let own = (name: string) => col(name, comp)
        return versionsIn(
          driver,
          vocab,
          comp,
          beside(comp),
          and(
            eq(own(BRANCH), lit(0)),
            ...ids ? [oneOf(own('entity'), ids)] : [],
            // One that ended at `since` is what stood just before it.
            ...since == null
              ? []
              : [or(eq(own(TO), lit(0)), op('>=', own(TO), val(since)))],
            ...until == null
              ? []
              : [or(isNull(own(FROM)), op('<=', own(FROM), val(until)))],
          ),
          reads,
          { also: [FROM, TO], text },
        ).map(([id, value, row]) => ({
          id,
          comp,
          // A computed property is read from what stands now, never kept.
          value: Object.fromEntries(
            Object.entries(value).filter(([p]) =>
              !vocab.prop(comp, p)?.computed
            ),
          ),
          from: row[FROM] == null ? null : Number(row[FROM]),
          to: Number(row[TO]),
          ...row.incomplete ? { incomplete: true as const } : {},
        }))
      })
    let lost = [...new Set(found.map((v) => v.id))].filter((i) => !names.has(i))
    if (lost.length) {
      for (let [id, eid] of named(oneOf(col('id'), lost))) names.set(id, eid)
    }
    return found
      .sort((a, b) => (a.from ?? 0) - (b.from ?? 0))
      .map(({ id, ...v }): Version => ({ eid: names.get(id)!, ...v }))
  },
})

// Each registry's own over versions, made once, so stores sharing a registry
// go on sharing every statement compiled through it.
let told = new WeakMap<Backings, Backings>()

/** `backed` with each history telling what an entity last held (`held`) from
 * the versions: a component's open one, or the one its entity's deletion
 * ended. */
export let lasting = (backed: Backings): Backings => {
  let made = told.get(backed)
  if (made) return made
  made = Object.fromEntries(
    Object.entries(backed).map(([name, b]) => [
      name,
      b.held
        ? {
          ...b,
          // What a deleted entity lost is told here too, whatever
          // attribution the history still keeps.
          told: select({
            cols: [
              as(col('entity'), 'about'),
              col('component'),
            ],
            from: table(SHAPES),
            // A tombstone a restore lifted is nothing the entity held.
            where: and(
              eq(col(BRANCH), lit(0)),
              ne(col('component'), lit(TOMBSTONE)),
            ),
          }),
          held: (comp, props) => {
            let v = (c: string) => col(c, '__v'),
              t = (c: string) => col(c, '__t')
            return select({
              cols: [
                as(v('entity'), 'entity'),
                ...props.map((p) => as(v(field(p.name)), p.as)),
              ],
              from: table(beside(comp), '__v'),
              where: and(
                eq(v(BRANCH), lit(0)),
                or(
                  eq(v(TO), lit(0)),
                  exists(select({
                    cols: [lit(1)],
                    from: table(beside(TOMBSTONE), '__t'),
                    where: and(
                      eq(t('entity'), v('entity')),
                      eq(t(BRANCH), lit(0)),
                      eq(t(TO), lit(0)),
                      eq(t(FROM), v(TO)),
                    ),
                  })),
                ),
              ),
            })
          },
        }
        : b,
    ]),
  )
  told.set(backed, made)
  return made
}
