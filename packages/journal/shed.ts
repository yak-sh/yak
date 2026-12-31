// The values a journal recorded before its store kept versions
// (`journal_field`), let go of a page at a time once the versions say the same
// (./rebuild.ts). A value no version agrees with stays where it is and is
// counted by why, so nothing only these rows know is lost.
import {
  among,
  and,
  array,
  as,
  col,
  eq,
  fn,
  gt,
  join,
  lit,
  oneOf,
  select,
  table,
  type Versions,
} from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'
import type { Rows } from './log.ts'
import { names } from './names.ts'
import { after as stoodAfter, grouped, telling } from './told.ts'
import { dec, enc } from './value.ts'

/** The store a page is shed in: its rows and words, its versions as a reader
 * sees them (`told`), and as they are stored, a text by its address
 * (`stored`), which is how a recorded value names one. */
export type Shedding = {
  rows: Rows
  vocab: Vocab
  told: Versions
  stored: Versions
}

/** One page: the cursor the next takes, how many rows went, and every row read
 * counted by its component and what became of it. */
export type Shed = {
  after: number
  removed: number
  found: Record<string, number>
  done: boolean
}

/** How many values the journal holds, or null where the file has no such table
 * of the journal's: an app may name a component of its own `journal_field`. */
export let recordedValues = (rows: Rows): number | null => {
  let cols = rows({ t: 'pragma', name: 'table_info', arg: 'journal_field' })
    .map((c) => String(c.name))
  if (!['change', 'present', 'value'].every((c) => cols.includes(c))) {
    return null
  }
  return Number(
    rows(select({
      cols: [as(fn('count', lit('*')), 'n')],
      from: table('journal_field'),
    }))[0].n,
  )
}

/**
 * Remove the values among the next `limit` past `after` that the store's
 * versions tell just as well: the version standing once their transaction had
 * written says the same, or says nothing where a null or a removal was
 * recorded. Run it in a transaction: a page after which any change it touched
 * reads differently throws.
 */
export let shed = (
  { rows, vocab, told, stored }: Shedding,
  after: number,
  limit: number,
): Shed => {
  let named = names(vocab)
  let jf = (c: string) => col(c, 'jf'), jc = (c: string) => col(c, 'jc')
  let jt = (c: string) => col(c, 'jt')
  let page = rows(select({
    cols: [
      as(jf('id'), 'id'),
      as(jf('change'), 'change'),
      as(jf('field'), 'field'),
      as(jf('present'), 'present'),
      as(jf('value'), 'value'),
      as(jf('ref'), 'ref'),
      as(jc('component'), 'comp'),
      as(col('eid', 'e'), 'eid'),
      as(jt('branch'), 'branch'),
      as(fn('coalesce', jt('clock'), jt('id')), 'at'),
    ],
    from: table('journal_field', 'jf'),
    joins: [
      join(table('journal_change', 'jc'), eq(jc('id'), jf('change'))),
      join(table('journal_tx', 'jt'), eq(jt('id'), jc('tx'))),
      join(table('entity', 'e'), eq(col('id', 'e'), jc('entity'))),
    ],
    where: and(gt(jf('id'), lit(after))),
    order: [jf('id')],
    limit: lit(limit),
  })).map((r) => ({
    id: Number(r.id),
    change: Number(r.change),
    at: Number(r.at),
    key: `${r.eid} ${named.compLabel(String(r.comp))}`,
    eid: String(r.eid),
    comp: named.compLabel(String(r.comp)),
    prop: named.propLabel(String(r.field)),
    value: Number(r.present) ? enc(dec(r.value)) : null,
    ref: r.ref != null,
    branch: r.branch != null,
  }))
  if (!page.length) return { after, removed: 0, found: {}, done: true }
  let ats = page.map((r) => r.at)
  let held = grouped(
    stored.of({
      eids: [...new Set(page.map((r) => r.eid))],
      comps: [...new Set(page.map((r) => named.kept(r.comp)))],
      since: Math.min(...ats),
      until: Math.max(...ats),
    }),
    (v) => `${v.eid} ${named.compLabel(v.comp)}`,
  )
  let why = (r: typeof page[number]): string | undefined => {
    if (r.branch) return "a branch's"
    if (r.ref) return 'kept by reference'
    // Even a null stays where no version is seen: a reader that finds none
    // proves nothing.
    let mine = held.get(r.key) ?? []
    if (!mine.length) return 'no version'
    let now = enc(mine.find(stoodAfter(r.at))?.value[r.prop])
    if (now === r.value) return
    return mine.some((v) => enc(v.value[r.prop]) === r.value)
      ? 'said at another time'
      : 'said by no version'
  }
  let found: Record<string, number> = {}
  let going = page.filter((r) => {
    let reason = why(r)
    let key = `${r.comp}: ${
      reason ? `${r.prop} ${reason}` : r.value == null ? 'nothing' : 'held'
    }`
    found[key] = (found[key] ?? 0) + 1
    return !reason
  }).map((r) => r.id)
  let changes = [...new Set(page.map((r) => r.change))]
  let tells = telling(rows, vocab)
  let read = () => JSON.stringify(tells.values(told, oneOf(jc('id'), changes)))
  let was = read()
  rows({
    t: 'delete',
    from: 'journal_field',
    where: among(col('id'), array(going)),
  })
  if (read() != was) {
    throw new Error(`history past value ${after} would read otherwise`)
  }
  return {
    after: page.at(-1)!.id,
    removed: going.length,
    found,
    done: page.length < limit,
  }
}
