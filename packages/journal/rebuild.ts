// The journal's recorded values (`journal_field`) told again as versions, for a
// store that is to keep versions instead (./graph.ts `Aspects`). Nothing
// recorded is changed or removed: a store goes on reading its values until it
// composes versions, and each entity's versions are checked to tell what its
// values told before the page that wrote them commits.
import type { Comp, Eid } from '@yaks/graph'
import { TOMBSTONE } from '@yaks/graph/bundle'
import {
  among,
  and,
  array,
  as,
  col,
  type Derived,
  eq,
  fn,
  gt,
  isNull,
  join,
  left,
  lit,
  type Row,
  select,
  table,
  val,
  type Versions,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import type { Entry } from './batch.ts'
import { log, type Rows } from './log.ts'
import { names } from './names.ts'
import { dec, enc } from './value.ts'

/** One recorded change: what a transaction wrote of a component, or null where
 * it removed it. A null of `entity` is the entity's deletion. */
export type Recorded = {
  tx: number
  at: string
  comp: string
  value: Comp | null
}

/** What a component held from one transaction until another, 0 for still. */
export type Held = { comp: string; value: Comp; from: number; to: number }

/** An entity's past, as the store writes it (@yaks/sqlite `Past`). */
export type Past = { spans: Held[]; said: Record<string, string[]> }

let alike = (a: Comp, b: Comp) =>
  Object.keys({ ...a, ...b }).every((p) => enc(a[p]) === enc(b[p]))

/**
 * An entity's recorded changes, oldest first, as the spans each component held
 * a value for.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 *
 * let at = '2026-01-01T00:00:00.000Z'
 * equal(
 *   past([
 *     { tx: 1, at, comp: 'page', value: { title: 'One' } },
 *     { tx: 4, at, comp: 'page', value: { text: 'hi' } },
 *   ]),
 *   {
 *     spans: [
 *       { comp: 'page', value: { title: 'One' }, from: 1, to: 4 },
 *       { comp: 'page', value: { title: 'One', text: 'hi' }, from: 4, to: 0 },
 *     ],
 *     said: { page: ['title', 'text'] },
 *   },
 * )
 * ```
 */
export let past = (changes: Recorded[]): Past => {
  let open = new Map<string, Held>()
  let spans: Held[] = []
  let said = new Map<string, Set<string>>(), broken = new Set<string>()
  let end = (comp: string, tx: number) => {
    let held = open.get(comp)
    if (!held) return
    open.delete(comp)
    if (held.from < tx) spans.push({ ...held, to: tx })
  }
  for (let { tx, at, comp, value } of changes) {
    if (comp == 'entity') {
      if (value) continue
      for (let c of [...open.keys()]) if (c != TOMBSTONE) end(c, tx)
      for (let c of said.keys()) broken.add(c)
      if (!open.has(TOMBSTONE)) {
        open.set(TOMBSTONE, {
          comp: TOMBSTONE,
          value: { deleted_at: at },
          from: tx,
          to: 0,
        })
      }
      continue
    }
    if (!value) {
      end(comp, tx)
      broken.add(comp)
      continue
    }
    end(TOMBSTONE, tx)
    let props = said.get(comp) ?? new Set()
    said.set(comp, props)
    for (let p of Object.keys(value)) props.add(p)
    let was = open.get(comp)
    let now = { ...was?.value, ...value }
    if (was && alike(was.value, now)) continue
    if (was?.from == tx) was.value = now
    else {
      end(comp, tx)
      open.set(comp, { comp, value: now, from: tx, to: 0 })
    }
  }
  return {
    spans: [...spans, ...open.values()],
    said: Object.fromEntries(
      [...said].filter(([c]) => !broken.has(c)).map(([c, p]) => [c, [...p]]),
    ),
  }
}

/** The store a page is rebuilt in: its rows, its words and read overrides, the
 * versions it holds, and what writes an entity's (@yaks/sqlite `chronicle`). */
export type Rebuilding = {
  rows: Rows
  vocab: Vocab
  derived?: Derived
  versions: Versions
  write: (eid: Eid, past: Past) => void
}

// What an entity held as each transaction left it, by what its entries tell.
let states = (entries: Entry[]): [number, string][] => {
  let held: Record<string, Comp> = {}
  return entries.toSorted((a, b) => a.seq - b.seq).map(({ seq, patches }) => {
    for (let { comp, value } of patches) {
      if (comp == 'entity') held = {}
      else if (value) held = { ...held, [comp]: { ...held[comp], ...value } }
      else delete held[comp]
    }
    return [
      seq,
      JSON.stringify(
        Object.keys(held).sort().map((comp) => [
          comp,
          Object.keys(held[comp]).sort().flatMap((p) => {
            let v = enc(held[comp][p])
            return v == null ? [] : [[p, v]]
          }),
        ]),
      ),
    ]
  })
}

/**
 * Rebuild the entities whose newest change is among the next `limit` changes
 * past `after`, each whole, and answer the cursor the next page takes, the
 * changes it read and the entities it rebuilt; `done` once no change is left. An entity changed again
 * while pages are being taken comes round again at its newer change. Run it in
 * a transaction: an entity whose versions would tell anything else than its
 * values throws.
 */
export let rebuild = (
  { rows, vocab, derived, versions, write }: Rebuilding,
  after: number,
  limit: number,
): { after: number; changes: number; entities: number; done: boolean } => {
  let named = names(vocab)
  let jc = (c: string) => col(c, 'jc'), jt = (c: string) => col(c, 'jt')
  let jf = (c: string) => col(c, 'jf')
  let page = rows(select({
    cols: [col('id'), col('entity')],
    from: table('journal_change'),
    where: gt(col('id'), val(after)),
    order: [col('id')],
    limit: lit(limit),
  }))
  if (!page.length) return { after, changes: 0, entities: 0, done: true }
  let last = Number(page.at(-1)!.id)
  let due = rows(select({
    cols: [as(jc('entity'), 'id'), as(fn('max', jc('id')), 'newest')],
    from: table('journal_change', 'jc'),
    where: among(
      jc('entity'),
      array([...new Set(page.map((r) => Number(r.entity)))]),
    ),
    group: [jc('entity')],
  })).filter((r) => Number(r.newest) <= last).map((r) => Number(r.id))
  let recorded = log({ rows, vocab, derived })
  let told = log({ rows, vocab, derived, versions: () => versions })
  for (let id of due) {
    let found = rows(select({
      cols: [
        as(jc('id'), 'id'),
        as(col('eid', 'e'), 'eid'),
        as(fn('coalesce', jt('clock'), jt('id')), 'tx'),
        as(jt('ts'), 'at'),
        as(jc('component'), 'comp'),
        as(jc('operation'), 'op'),
        as(jf('field'), 'field'),
        as(jf('value'), 'value'),
        as(col('eid', 'r'), 'address'),
      ],
      from: table('journal_change', 'jc'),
      joins: [
        join(table('entity', 'e'), eq(col('id', 'e'), jc('entity'))),
        join(table('journal_tx', 'jt'), eq(jt('id'), jc('tx'))),
        left(
          table('journal_field', 'jf'),
          and(eq(jf('change'), jc('id')), eq(jf('present'), lit(1))),
        ),
        left(table('entity', 'r'), eq(col('id', 'r'), jf('ref'))),
      ],
      where: and(eq(jc('entity'), val(id)), isNull(jt('branch'))),
      order: [jc('tx'), jc('ordinal'), jc('id'), jf('ordinal')],
    }))
    if (!found.length) continue
    let eid = String(found[0].eid)
    write(eid, past(changesOf(found, named)))
    let n = found.length
    let was = states(recorded.entries(eid, n)),
      now = states(told.entries(eid, n))
    let moved = was.findIndex(([seq, held], i) =>
      now[i]?.[0] != seq || now[i][1] != held
    )
    if (moved >= 0 || was.length != now.length) {
      throw new Error(
        `the versions of ${eid} tell transaction ${was[moved]?.[0]} otherwise`,
      )
    }
  }
  return {
    after: last,
    changes: page.length,
    entities: due.length,
    done: page.length < limit,
  }
}

// The rows of an entity's changes, a row a field, as its changes.
let changesOf = (
  found: Row[],
  named: ReturnType<typeof names>,
): Recorded[] => {
  let out = new Map<unknown, Recorded>()
  for (let r of found) {
    let change = out.get(r.id)
    if (!change) {
      out.set(
        r.id,
        change = {
          tx: Number(r.tx),
          at: String(r.at),
          comp: named.compLabel(String(r.comp)),
          value: r.op == 'remove' ? null : {},
        },
      )
    }
    if (!change.value || r.field == null) continue
    change.value[named.propLabel(String(r.field))] = r.address ?? dec(r.value)
  }
  return [...out.values()]
}
