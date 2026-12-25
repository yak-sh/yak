// The plan of a store merge (D-515): what folding one app's store into
// another app of the space would write, what it would refuse and why, what
// the target already holds, which uploads' bytes need copying, and what stays
// pointed at the source. `plan` is pure: the caller reads both stores and
// hands the rows in, a dry run answers the plan, and a verify is the plan
// again, moving nothing. `carry` is the merge: it reads the source a page at
// a time, plans each page against what the target holds, copies the uploads'
// bytes and writes `write` as a trusted writer.
//
// A row moves under its own eid. An eid the target already holds is compared
// one component at a time: components the target lacks move, components it
// holds equal are skipped, and one it holds with other values refuses the
// whole row, since writing it would overwrite the target's own. `updated` is
// not compared: any later write to the row in the target moves it. A row naming
// a word the target does not declare is refused whole too, because part of a
// row is a different row.
//
// A letter or text still waiting to be sent is refused too: the target would
// send it, from its own address, and so might the source.
//
// The platform's own rows in a store (./listing.ts `STORAGE`, `PLATFORM`) and
// the components a store's plugins keep for themselves never move: the target
// has and makes its own.
//
// `wake` never moves. A wake copied while the source still stands would fire
// in both stores, so each one still due is named in `stays` for its owner to
// set again in the target.
import { same } from '@yaks/fp'
import { type Bundle, type Comp, comps, dead, type Graph } from '@yaks/graph'
import { copied, type Objects } from '@yaks/blob'
import { DELIVER } from '@yaks/mail'
import { unclaimed } from '@yaks/mail/delivery'
import { line } from '@yaks/query'
import { byEid, directoryEach } from '@yaks/query/paged'
import { PLATFORM, STORAGE } from '@yaks/platform/listing'
import { cut, PART } from './parts.ts'
import type { Vocab } from '@yaks/vocab'

/** A row that cannot move: `undeclared` names the words the target does not
 * declare, `differs` the components it holds with other values, and `deleted`
 * an eid the target has deleted, and `unsent` a letter or text still waiting
 * to be sent. */
export type Refusal = {
  eid: string
  why: 'undeclared' | 'differs' | 'deleted' | 'unsent'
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
let STAMPS = new Set(['created', 'updated'])

// What the platform keeps in every app's store and nobody saved: how the
// store holds its rows, and the rows it plants (people, access, models,
// tools, the vocabulary's own pages). The target has its own.
let PLANTED = new Set([...STORAGE, ...PLATFORM])

// The components of a row that could move, each without what nobody writes:
// a property read back as null, or one the target computes. A row the
// platform planted has none, and neither has a component the target's own
// plugins keep (`wire: false`: authorship, privacy), which the write there
// makes again.
let carried = (vocab: Vocab, row: Bundle): [string, Comp][] => {
  let worn = comps(row).filter(([, comp]) => comp) as [string, Comp][]
  if (worn.some(([name]) => PLANTED.has(name))) return []
  let sent = worn.flatMap(([name, comp]): [string, Comp][] =>
    name != STAYS && vocab.comp(name)?.wire !== false
      ? [[name, said(vocab, name, comp)]]
      : []
  )
  // A row left with only its stamps was a plugin's own row (an upload's
  // `representation`): nothing of it moves.
  return sent.some(([name]) => !STAMPS.has(name)) ? sent : []
}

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
      name != 'updated' && has(name) &&
      !same(comp, said(vocab, name, held![name] as Comp))
    )
    if (differs.length) {
      return { eid, why: 'differs', words: differs.map(([name]) => name) }
    }
    let missing = sent.filter(([name]) => !has(name))
    if (unclaimed(row) && missing.some(([name]) => name == DELIVER)) {
      return { eid, why: 'unsent', words: [DELIVER] }
    }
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

/** What a merge did: {@link Plan}'s counts summed over every page, with the
 * uploads whose bytes the source's prefix does not hold named in `missing`. */
export type Carried = {
  moves: Record<string, number>
  refused: Refusal[]
  skipped: number
  uploads: { copied: number; bytes: number; missing: string[] }
}

/** Both ends of a merge: each app's store, and where each keeps its uploads
 * in `objects` (its `blobPrefix`). The source may be a trashed app's kept
 * store; it is only read. */
export type Ends = {
  from: Pick<Graph, 'read'>
  into: Pick<Graph, 'vocab' | 'get' | 'apply'>
  objects: Pick<Objects, 'open' | 'has' | 'put'>
  prefix: { from: string; into: string }
}

// How many uploads copy at once.
let ABREAST = 8

/**
 * Carry the source's live rows into the target, eid for eid, and its uploads'
 * bytes from one prefix to the other. The rows are written as a trusted
 * writer with no stamping, so `created`, `updated` and platform-written rows
 * arrive as they were. An upload's bytes are copied before its row is
 * written, and asked after again for a row already there, so a call that
 * stopped part way is finished by calling again; a row the target already
 * holds equal is skipped.
 */
export let carry = async (ends: Ends): Promise<Carried> => {
  let { from, into, objects, prefix } = ends
  let out: Carried = {
    moves: {},
    refused: [],
    skipped: 0,
    uploads: { copied: 0, bytes: 0, missing: [] },
  }
  let page = async (rows: Bundle[]) => {
    let held = await into.get(rows.map((r) => r.entity.eid))
    let made = plan(into.vocab, held)({ rows })
    let refused = new Set(made.refused.map((r) => r.eid))
    let moving = new Set(made.uploads.shas)
    let files = rows.filter((r) => r.blob && !refused.has(r.entity.eid))
    for (let at = 0; at < files.length; at += ABREAST) {
      await Promise.all(
        files.slice(at, at + ABREAST).map(async (file) => {
          let sha = file.entity.eid
          if (!await copied(objects, prefix.from + sha, prefix.into + sha)) {
            out.uploads.missing.push(sha)
          } else if (moving.has(sha)) {
            out.uploads.copied++
            out.uploads.bytes += bytes(file)
          }
        }),
      )
    }
    for (let part of cut(made.write)) {
      await into.apply(part, { trusted: true, stamp: false })
    }
    for (let [name, n] of Object.entries(made.moves)) {
      out.moves[name] = (out.moves[name] ?? 0) + n
    }
    out.refused.push(...made.refused)
    out.skipped += made.skipped
  }
  await directoryEach(
    async (query) => await from.read(query),
    line`.entity&*`,
    PART,
    byEid,
    page,
  )
  return out
}

/** Both stores read side by side, writing nothing: what a merge would move
 * (`moves`, `refused`, `skipped`, as {@link Plan} counts them), what the
 * target lacks of the source (`missing` rows, `uploads.absent` bytes), and
 * per component how many source rows carry it (`from`) and how many of those
 * the target holds equal (`into`). Before a merge it is the dry run; after
 * one, an empty `missing`, `refused` and `uploads.absent` say the source has
 * nothing the target lacks. */
export type Survey = {
  moves: Record<string, number>
  refused: Refusal[]
  skipped: number
  counts: Record<string, { from: number; into: number }>
  missing: { eid: string; words: string[] }[]
  uploads: { absent: string[]; bytes: number }
  stays: Stays
}

/** Read the source a page at a time against the target, as {@link carry}
 * does, and answer the {@link Survey}. `source` says what the directory holds
 * for the source app outside its store. */
export let survey = async (
  ends: Omit<Ends, 'into' | 'objects'> & {
    into: Pick<Graph, 'vocab' | 'get'>
    objects: Pick<Objects, 'has'>
  },
  source: Pick<Source, 'mail' | 'connections'> = {},
): Promise<Survey> => {
  let { from, into, objects, prefix } = ends
  let gifts = new Set<string>()
  let out: Survey = {
    moves: {},
    refused: [],
    skipped: 0,
    counts: {},
    missing: [],
    uploads: { absent: [], bytes: 0 },
    stays: stays({ rows: [], ...source }, []),
  }
  let page = async (rows: Bundle[]) => {
    let held = await into.get(rows.map((r) => r.entity.eid))
    let made = plan(into.vocab, held)({ rows })
    let refused = new Set(made.refused.map((r) => r.eid))
    let lacks = new Map(
      made.write.map((b) => [b.entity.eid, comps(b).map(([name]) => name)]),
    )
    for (let row of rows) {
      let eid = row.entity.eid
      for (let [name] of carried(into.vocab, row)) {
        let n = out.counts[name] ??= { from: 0, into: 0 }
        n.from++
        if (!refused.has(eid) && !lacks.get(eid)?.includes(name)) n.into++
      }
    }
    for (let [eid, words] of lacks) out.missing.push({ eid, words })
    for (let [name, n] of Object.entries(made.moves)) {
      out.moves[name] = (out.moves[name] ?? 0) + n
    }
    out.refused.push(...made.refused)
    out.skipped += made.skipped
    for (let sub of made.stays.gifts) gifts.add(sub)
    out.stays.wakes.push(...made.stays.wakes)
    let files = rows.filter((r) => r.blob)
    for (let at = 0; at < files.length; at += ABREAST) {
      await Promise.all(
        files.slice(at, at + ABREAST).map(async (file) => {
          if (await objects.has(prefix.into + file.entity.eid)) return
          out.uploads.absent.push(file.entity.eid)
          out.uploads.bytes += bytes(file)
        }),
      )
    }
  }
  await directoryEach(
    async (query) => await from.read(query),
    line`.entity&*`,
    PART,
    byEid,
    page,
  )
  out.stays.gifts = [...gifts]
  return out
}
