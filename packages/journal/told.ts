// What a transaction wrote, told from the versions its store keeps
// (@yaks/sql `Versions`) rather than from values of the journal's own. The
// journal's rows say who changed which component when; a version says what the
// component held from one transaction to the next. So a change's value is the
// difference between the version that stood before it and the one after.
//
// Versions keep what a write left, not each step it took: a component one
// transaction wrote twice tells its whole movement at the last of them, and a
// property written to the value it already had did not move.
//
// The versions of one write name one transaction, its first writer's. A write
// carrying another writer's work records that as a transaction of its own,
// whose `clock` is the one its versions name.

import type { Comp, Eid } from '@yaks/graph'
import { TOMBSTONE } from '@yaks/graph/bundle'
import {
  among,
  and,
  array,
  as,
  col,
  eq,
  type Expr,
  fn,
  isNull,
  join,
  oneOf,
  type Row,
  select,
  type Stmt,
  sub,
  table,
  val,
  type Version,
  type Versions,
  type VersionsAsked,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import type { Patch } from './batch.ts'
import type { Hit } from './log.ts'
import { names } from './names.ts'
import { enc } from './value.ts'

let jc = (c: string) => col(c, 'jc')
let jt = (c: string) => col(c, 'jt')
let clock = fn('coalesce', jt('clock'), jt('id'))

/** Whether a version stood just before the transaction. */
export let before = (at: number): (v: Version) => boolean => (v) =>
  (v.from == null || v.from < at) && (v.to == 0 || v.to >= at)
/** Whether a version stood just after the transaction. */
export let after = (at: number): (v: Version) => boolean => (v) =>
  (v.from == null || v.from <= at) && (v.to == 0 || v.to > at)

/** The properties that moved between two values, each at what it became, null
 * where it was cleared.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(moved({ a: 1, b: 2, c: 3 }, { a: 1, b: 4 }), { b: 4, c: null })
 * ```
 */
export let moved = (was: Comp, now: Comp): Comp =>
  Object.fromEntries(
    [...new Set([...Object.keys(now), ...Object.keys(was)])]
      .filter((p) => enc(was[p]) !== enc(now[p]))
      .map((p) => [p, now[p] ?? null]),
  )

/** These by what `key` calls each, in the order they came. */
export let grouped = <T>(all: T[], key: (t: T) => string): Map<string, T[]> => {
  let out = new Map<string, T[]>()
  for (let t of all) {
    let k = key(t), held = out.get(k)
    if (held) held.push(t)
    else out.set(k, [t])
  }
  return out
}

// One change as the journal recorded it.
type Op = {
  id: number
  tx: number
  at: number
  eid: Eid
  comp: string
  gone: boolean
}

/** One property as one transaction left it. */
export type Write = {
  target: Eid
  comp: string
  prop: string
  value: unknown
  seq: number
}

/** The journal's questions about values, asked of versions given at each. */
export type Telling = {
  /** the changes `where` admits, by id, in the order they were made */
  values: (versions: Versions, where: Expr) => [number, Patch][]
  /** the same, as the patches they applied */
  patches: (versions: Versions, where: Expr) => Patch[]
  /** what these transactions wrote to one entity, by transaction, each told as
   * `patches` tells it alone, and what the entity held before the first of
   * them: every component where one deletes it, and otherwise those they wrote
   * and its tombstone. All of it is one read of the versions. */
  window: (versions: Versions, eid: Eid, txs: number[]) => {
    patches: Map<number, Patch[]>
    before: Record<string, Comp>
  }
  /** what an entity held just before a transaction, by component */
  before: (versions: Versions, eid: Eid, seq: number) => Record<string, Comp>
  /** every property the versions asked for moved, oldest first */
  writes: (versions: Versions, asked: VersionsAsked) => Write[]
  /** every value holding `text`, where a transaction first wrote it */
  seek: (versions: Versions, text: string) => Hit[]
}

/** Tell the changes `rows` reads, in the words `vocab` reads them by. */
export let telling = (
  rows: (s: Stmt) => Row[],
  vocab: Vocab,
  spine = { table: 'entity', id: 'id', eid: 'eid' },
): Telling => {
  let named = names(vocab)

  // The changes main's transactions made: a branch's are its own, and no
  // version of main says what they wrote.
  let ops = (where: Expr): Op[] =>
    rows(select({
      cols: [
        as(jc('id'), 'id'),
        as(jc('tx'), 'tx'),
        as(clock, 'at'),
        as(col(spine.eid, 'e'), 'eid'),
        as(jc('component'), 'component'),
        as(jc('operation'), 'operation'),
      ],
      from: table('journal_change', 'jc'),
      joins: [
        join(table('journal_tx', 'jt'), eq(jt('id'), jc('tx'))),
        join(table(spine.table, 'e'), eq(col(spine.id, 'e'), jc('entity'))),
      ],
      where: and(where, isNull(jt('branch'))),
      order: [jc('tx'), jc('ordinal')],
    })).map((r) => ({
      id: Number(r.id),
      tx: Number(r.tx),
      at: Number(r.at),
      eid: String(r.eid),
      comp: named.compLabel(String(r.component)),
      gone: r.operation == 'remove',
    }))

  let asking = ({ of }: Versions, asked: VersionsAsked): Version[] =>
    of({ ...asked, comps: asked.comps?.map(named.kept) })
      .map((v) => ({ ...v, comp: named.compLabel(v.comp) }))

  // The versions these changes stand between: of the components they wrote, or
  // of `comps`, or of all the entities held where that is null.
  let around = (
    versions: Versions,
    all: Op[],
    comps: string[] | null = [...new Set(all.map((o) => o.comp))],
  ): Version[] => {
    if (!all.length) return []
    let ats = all.map((o) => o.at)
    return asking(versions, {
      eids: [...new Set(all.map((o) => o.eid))],
      ...comps ? { comps } : {},
      since: ats.reduce((a, b) => Math.min(a, b)),
      until: ats.reduce((a, b) => Math.max(a, b)),
    })
  }

  let tell = (all: Op[], vs: Version[]): [number, Patch][] => {
    let held = grouped(vs, (v) => `${v.eid} ${v.comp}`)
    let steps = grouped(all, (o) => `${o.eid} ${o.comp} ${o.at}`)
    return all.map((o) => {
      let patch = (value: Comp | null): [number, Patch] => [
        o.id,
        { target: o.eid, comp: o.comp, value },
      ]
      if (o.gone) return patch(null)
      let step = steps.get(`${o.eid} ${o.comp} ${o.at}`)!
      if (step.at(-1) != o) return patch({})
      let mine = held.get(`${o.eid} ${o.comp}`) ?? []
      let was = step.some((s) => s.gone) ? undefined : mine.find(before(o.at))
      return patch(
        moved(was?.value ?? {}, (mine.find(after(o.at)) ?? was)?.value ?? {}),
      )
    })
  }

  let values: Telling['values'] = (versions, where) => {
    let all = ops(where)
    return tell(all, around(versions, all.filter((o) => !o.gone)))
  }

  // The transaction each of these versions was opened in, by who wrote it:
  // the one it names, or another writer's of the same write.
  let writers = (vs: Version[]): (v: Version) => number => {
    let ats = [...new Set(vs.flatMap((v) => v.from ?? []))]
    let others = new Map(
      (ats.length
        ? rows(select({
          cols: [
            as(jt('clock'), 'at'),
            as(jt('id'), 'seq'),
            as(col(spine.eid, 'e'), 'eid'),
          ],
          from: table('journal_tx', 'jt'),
          joins: [
            join(table('journal_change', 'jc'), eq(jc('tx'), jt('id'))),
            join(table(spine.table, 'e'), eq(col(spine.id, 'e'), jc('entity'))),
          ],
          // Found by entity, which an index answers; none stands on `clock`.
          where: and(
            among(
              col(spine.eid, 'e'),
              array([...new Set(vs.map((v) => v.eid))]),
            ),
            among(jt('clock'), array(ats)),
          ),
        }))
        : []).map((r) => [`${r.at} ${r.eid}`, Number(r.seq)]),
    )
    return (v) => others.get(`${v.from} ${v.eid}`) ?? v.from ?? 0
  }

  // The writes of these versions, each against the version it replaced.
  let written = (vs: Version[], among: (v: Version) => boolean): Write[] => {
    let last = new Map<string, Version>()
    let seq = writers(vs.filter(among))
    return vs.flatMap((v) => {
      let key = `${v.eid} ${v.comp}`
      let older = last.get(key)
      last.set(key, v)
      if (!among(v)) return []
      let was = older && older.to == v.from ? older.value : {}
      return Object.entries(moved(was, v.value)).map(([prop, value]) => ({
        target: v.eid,
        comp: v.comp,
        prop,
        value,
        seq: seq(v),
      }))
    })
  }

  return {
    values,
    patches: (versions, where) => values(versions, where).map(([, p]) => p),
    window: (versions, eid, txs) => {
      let all = ops(and(
        eq(
          jc('entity'),
          sub(select({
            cols: [col(spine.id, 's')],
            from: table(spine.table, 's'),
            where: eq(col(spine.eid, 's'), val(eid)),
          })),
        ),
        among(jc('tx'), array(txs)),
      ))
      let comps = new Set(all.map((o) => o.comp)).add(TOMBSTONE)
      let dies = all.some((o) => o.gone && o.comp == 'entity')
      let vs = around(versions, all, dies ? null : [...comps])
      let patches = new Map<number, Patch[]>()
      let told = tell(all, vs)
      all.forEach(({ tx }, i) => {
        let mine = patches.get(tx)
        if (mine) mine.push(told[i][1])
        else patches.set(tx, [told[i][1]])
      })
      return {
        patches,
        before: Object.fromEntries(
          all.length
            ? vs.filter(before(all[0].at)).map((v) => [v.comp, v.value])
            : [],
        ),
      }
    },
    before: (versions, eid, seq) => {
      let [tx] = rows(select({
        cols: [as(clock, 'at')],
        from: table('journal_tx', 'jt'),
        where: eq(jt('id'), val(seq)),
      }))
      let at = Number(tx?.at ?? seq)
      return Object.fromEntries(
        asking(versions, { eids: [eid], since: at, until: at })
          .filter(before(at)).map((v) => [v.comp, v.value]),
      )
    },
    writes: (versions, asked) => written(asking(versions, asked), () => true),
    seek: (versions, text) => {
      let holding = asking(versions, { text })
      if (!holding.length) return []
      let key = (v: Version) => `${v.eid} ${v.comp} ${v.from}`
      let found = new Set(holding.map(key))
      let has = (value: unknown): boolean =>
        typeof value == 'string'
          ? value.includes(text)
          : !!value && typeof value == 'object' &&
            Object.values(value).some(has)
      let hits = written(
        asking(versions, {
          eids: [...new Set(holding.map((v) => v.eid))],
          comps: [...new Set(holding.map((v) => v.comp))],
        }),
        (v) => found.has(key(v)),
      ).filter((w) => has(w.value))
      let seqs = [...new Set(hits.map((w) => w.seq))]
      let when = new Map(
        (seqs.length
          ? rows(select({
            cols: [col('id'), col('ts')],
            from: table('journal_tx'),
            where: oneOf(col('id'), seqs),
          }))
          : []).map((r) => [Number(r.id), String(r.ts)]),
      )
      return hits.map((w): Hit => ({
        ...w,
        at: when.get(w.seq) ?? '',
        content: null,
      }))
    },
  }
}
