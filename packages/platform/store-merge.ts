// The plan of a store merge (D-515): what folding one app's store into
// another app of the space would write, what it would refuse and why, what
// the target already holds, which uploads' bytes need copying, and what stays
// pointed at the source. Pure: the caller reads both stores and hands the
// rows in, a dry run answers the plan, a merge writes `write` as a trusted
// writer and copies `uploads`, and a verify is this plan again, moving
// nothing.
//
// A row moves under its own eid. An eid the target already holds is compared
// one component at a time: components the target lacks move, components it
// holds equal are skipped, and one it holds with other values refuses the
// whole row, since writing it would overwrite the target's own. A row naming
// a word the target does not declare is refused whole too, because part of a
// row is a different row.
//
// `wake` never moves. A wake copied while the source still stands would fire
// in both stores, so each one still due is named in `stays` for its owner to
// set again in the target.
import { same } from '@yaks/fp'
import { type Bundle, type Comp, comps, dead } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'

/** A row that cannot move: `undeclared` names the words the target does not
 * declare, `differs` the components it holds with other values, and `deleted`
 * an eid the target has deleted. */
export type Refusal = {
  eid: string
  why: 'undeclared' | 'differs' | 'deleted'
  words: string[]
}

/** What keeps pointing at the source app after a merge: each monthly gift's
 * subscription at the payment provider, each wake still due, the app's mail
 * address and its connections. */
export type Stays = {
  gifts: string[]
  wakes: string[]
  mail: string | null
  connections: string[]
}

/** The source: its live rows, its upload rows (`blob{bytes}` at the bytes'
 * SHA), and what the directory says it holds outside its store. */
export type Source = {
  rows: Bundle[]
  uploads?: Bundle[]
  mail?: string | null
  connections?: string[]
}

export type Plan = {
  /** the patches a merge writes, trusted, eid for eid */
  write: Bundle[]
  /** per component, how many rows gain it */
  moves: Record<string, number>
  refused: Refusal[]
  /** rows the target already holds equal */
  skipped: number
  /** the uploads whose bytes copy to the target's prefix */
  uploads: { shas: string[]; bytes: number }
  stays: Stays
}

let STAYS = 'wake'

// The components of a row that could move, each without what nobody writes:
// a property read back as null, or one the target computes.
let carried = (vocab: Vocab, row: Bundle): [string, Comp][] =>
  comps(row).flatMap(([name, comp]) =>
    comp && name != STAYS ? [[name, said(vocab, name, comp)]] : []
  )

let said = (vocab: Vocab, name: string, comp: Comp): Comp =>
  Object.fromEntries(
    Object.entries(comp).filter(([k, v]) =>
      v != null && !vocab.prop(name, k)?.computed
    ),
  )

// The words of one component the target does not declare.
let alien = (vocab: Vocab) => ([name, comp]: [string, Comp]): string[] =>
  vocab.comp(name)
    ? Object.keys(comp).filter((k) => !vocab.prop(name, k))
      .map((k) => `${name}.${k}`)
    : [name]

// One row against the target: a refusal, the patch that moves it, or null
// where the target holds all of it.
let judge =
  (vocab: Vocab, there: Map<string, Bundle>) =>
  (row: Bundle): Refusal | Bundle | null => {
    let eid = row.entity.eid
    let sent = carried(vocab, row)
    let words = sent.flatMap(alien(vocab))
    if (words.length) return { eid, why: 'undeclared', words }
    let held = there.get(eid)
    if (held && dead(held)) return { eid, why: 'deleted', words: [] }
    let has = (name: string) => held?.[name] != null
    let differs = sent.filter(([name, comp]) =>
      has(name) && !same(comp, said(vocab, name, held![name] as Comp))
    )
    if (differs.length) {
      return { eid, why: 'differs', words: differs.map(([name]) => name) }
    }
    let missing = sent.filter(([name]) => !has(name))
    return missing.length
      ? { entity: { eid }, ...Object.fromEntries(missing) }
      : null
  }

let moving = (v: Refusal | Bundle | null): v is Bundle =>
  v != null && 'entity' in v

let refusal = (v: Refusal | Bundle | null): v is Refusal =>
  v != null && 'why' in v && !('entity' in v)

let tally = (write: Bundle[]): Record<string, number> => {
  let out: Record<string, number> = {}
  for (let b of write) {
    for (let [name] of comps(b)) out[name] = (out[name] ?? 0) + 1
  }
  return out
}

let distinct = (rows: Bundle[]): Bundle[] => [
  ...new Map(rows.map((r) => [r.entity.eid, r])).values(),
]

let part = (row: Bundle, name: string) => row[name] as Comp | null | undefined

let monthly = (row: Bundle): string[] => {
  let gift = part(row, 'gift')
  return gift?.per == 'month' && typeof gift.subscription == 'string'
    ? [gift.subscription]
    : []
}

let stays = (source: Source, rows: Bundle[]): Stays => ({
  gifts: [...new Set(rows.flatMap(monthly))],
  wakes: rows.filter((r) => part(r, STAYS)?.at != null)
    .map((r) => r.entity.eid),
  mail: source.mail ?? null,
  connections: source.connections ?? [],
})

let bytes = (b: Bundle) => Number(part(b, 'blob')?.bytes ?? 0)

/** Plan a merge into a store speaking `vocab` that holds `held` for the
 * source's eids. Planning again after the merge moves nothing. */
export let plan = (vocab: Vocab, held: Bundle[]) => (source: Source): Plan => {
  let there = new Map(held.map((b) => [b.entity.eid, b]))
  let rows = distinct([...source.rows, ...source.uploads ?? []])
  let verdicts = rows.filter((r) => carried(vocab, r).length)
    .map(judge(vocab, there))
  let write = verdicts.filter(moving)
  let files = write.filter((b) => b.blob)
  return {
    write,
    moves: tally(write),
    refused: verdicts.filter(refusal),
    skipped: verdicts.filter((v) => v == null).length,
    uploads: {
      shas: files.map((b) => b.entity.eid),
      bytes: files.reduce((n, b) => n + bytes(b), 0),
    },
    stays: stays(source, rows),
  }
}
