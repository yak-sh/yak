// Saved deletions nobody is likely to ask for again leave the database for
// packs in the host's byte store (@yaks/blob/packs). A pack holds each saved
// row and each text the row names, by address. What stays is a stub naming
// the row, `{"$kept": "<sha>", "$text": {…}}`, so a read or a restore of trash
// answers as before, and whatever counts the holders of a text still finds
// the addresses this row names.
//
// The order is what keeps anything from being lost: the pack is written and
// read back whole first, and only then, in one transaction, are the rows made
// stubs and their texts let go. A text a live row names stays in the blob
// table. Finding those rows scans the tables that hold addresses, seconds on
// the box, so it is done before the write lock is taken; under the lock only
// the entities written since are asked again (./written.ts). Where that log
// cannot say, the texts stay.

import {
  among,
  and,
  array,
  as,
  catalogue,
  col,
  type Derived,
  type Driver,
  type Expr,
  field,
  lit,
  ne,
  select,
  table,
} from '@yaks/sql'
import type { Bundle, Comp } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { packedAmong, recordPack, repack, storePack } from '@yaks/blob/packs'
import { address, type Blobs } from '@yaks/blob/store'
import {
  KEPT,
  longText,
  pooled,
  retainedBodies,
  rewriteRetained,
} from './trash.ts'
import { filled } from './trash-versions.ts'
import { meta } from './meta.ts'
import { unit } from './unit.ts'
import { sleep } from '@yaks/fp'
import { follows, newest, wrote } from './written.ts'

export let BLOBS = 'blob_text'
let TEXT = '$text'
let CURSOR = 'archive:trash'

/** A column naming texts in the blob table. */
export type Holder = { comp: string; prop: string }

export type Archiving = {
  driver: Driver
  vocab: Vocab
  derived: Derived
  /** where packs go: a store that also answers at once (`now`) */
  store: Blobs
  /** every column that may name a text in the blob table (@yaks/blob
   * `holders`) */
  holders: Holder[]
  /** which saved rows go */
  goes: (saved: Bundle) => boolean
  /** the most rows, and characters of them, one step takes */
  rows?: number
  size?: number
}

/** What one step did: the rows it read, those it packed, and the texts the
 * blob table let go. */
export type Archived = { read: number; packed: number; freed: number }

// The tables standing in this file that name texts, versions among them.
export let standing = (driver: Driver, holders: Holder[]): Holder[] => {
  let tables = new Set(catalogue(driver).map((o) => o.name))
  return holders.flatMap(({ comp, prop }) =>
    [comp, `${comp}$versions`].filter((t) => tables.has(t))
      .map((t) => ({ comp: t, prop }))
  )
}

let BESIDE = '$versions'

/** Whether the log of written entities (./written.ts) tells of every write to
 * these columns' rows on main: a version is written in the unit that writes
 * its component's own row, which the log follows. A branch's rows are not
 * followed, so they are asked for themselves ({@link branches}). */
export let logs = (driver: Driver, columns: Holder[]): boolean =>
  follows(driver, owners(columns))

let owners = (columns: Holder[]) =>
  new Set(
    columns.map(({ comp }) =>
      comp.endsWith(BESIDE) ? comp.slice(0, -BESIDE.length) : comp
    ),
  )

/** Refuse work that needs {@link logs}, naming each table the log misses. */
export let needsLog = (
  driver: Driver,
  columns: Holder[],
  work: string,
): void => {
  if (logs(driver, columns)) return
  let missed = ['entity', 'tombstone', ...owners(columns)]
    .filter((name) => !follows(driver, [name]))
  // A property of its own, which a report from another thread keeps.
  throw Object.assign(
    new Error(`${work} needs the log of written entities`),
    { unlogged: [...new Set(missed)] },
  )
}

/** The columns whose rows a branch may write, and the test for its rows. An
 * index holds just those, so asking is cheap under the write lock. */
export let branches = (columns: Holder[]): Holder[] =>
  columns.filter(({ comp }) => comp.endsWith(BESIDE))
export let ofBranch = (of?: string): Expr => ne(col('$branch', of), lit(0))

/** Which of these addresses a live row names, asked of every row or of some. */
export let named = (
  driver: Driver,
  holders: Holder[],
  shas: string[],
  only?: Expr,
): Set<string> =>
  new Set(holders.flatMap(({ comp, prop }) =>
    driver.query(select({
      cols: [as(col(field(prop)), 'sha')],
      from: table(comp),
      distinct: true,
      where: and(
        among(col(field(prop)), array(shas)),
        ...only ? [only] : [],
      ),
    })).map((r) => String(r.sha))
  ))

// The texts these addresses name in the blob table.
export let texts = (driver: Driver, shas: string[]): Map<string, string> =>
  new Map(
    driver.query(select({
      cols: [col('sha'), col('value')],
      from: table(BLOBS),
      where: among(col('sha'), array(shas)),
    })).map((r) => [String(r.sha), String(r.value)]),
  )

/**
 * Let the blob table go of each of these addresses no live row names, in one
 * transaction with `body`, which records where they went. Answers how many
 * texts went.
 */
export let release = (
  driver: Driver,
  holders: Holder[],
  shas: string[],
  body: () => void,
): number => {
  let columns = standing(driver, holders)
  let logged = logs(driver, columns)
  let at = logged ? newest(driver) : 0
  let live = named(driver, columns, shas)
  let free = shas.filter((sha) => !live.has(sha))
  return unit(driver, () => {
    body()
    let since = logged ? wrote(driver, at) : undefined
    if (!since || !free.length) return 0
    let again = named(driver, branches(columns), free, ofBranch())
    if (since.size) {
      let wrote = among(col('entity'), array([...since]))
      for (let sha of named(driver, columns, free, wrote)) again.add(sha)
    }
    let gone = free.filter((sha) => !again.has(sha))
    let held = texts(driver, gone)
    driver.query({
      t: 'delete',
      from: BLOBS,
      where: among(col('sha'), array([...held.keys()])),
    })
    return held.size
  })
}

// A saved row with its long texts left out and named, and those texts.
let slim = (row: Bundle, pool: ReturnType<typeof pooled>) => {
  let out: Bundle = { ...row }
  let names = { ...row[TEXT] as unknown as Record<string, string> }
  let held = new Map<string, string>()
  for (let p of pool) {
    let text = longText(row, p)
    if (text === undefined) continue
    let sha = address(text)
    let comp = { ...out[p.comp] as Comp }
    delete comp[p.prop]
    out[p.comp] = comp
    names[p.path] = sha
    held.set(sha, text)
  }
  if (Object.keys(names).length) (out as Record<string, unknown>)[TEXT] = names
  return { body: JSON.stringify(out), names, held }
}

/** One step: the next saved rows that go, packed. Undefined once every saved
 * row has been read. */
export let archive = async (
  o: Archiving,
): Promise<Archived | undefined> => {
  let { driver, size = 8 << 20 } = o
  let at = Number(meta(driver).get(CURSOR) ?? 0)
  let page = retainedBodies(driver, at, o.rows ?? 5000)
  if (!page.length) return
  let total = 0
  let cut = page.findIndex((r) => (total += r.body.length) > size)
  if (cut >= 0) page = page.slice(0, Math.max(1, cut))
  let last = page.at(-1)!.id
  let pool = pooled(o.vocab, o.derived)
  // A pack holds whole values, never the name of a version kept here.
  let full = filled(driver, o.vocab, { derived: o.derived }, page)
  let going = page.flatMap((was, i) => {
    let row = JSON.parse(full[i].body) as Bundle
    return row[KEPT] || !o.goes(row) ? [] : [{ was, ...slim(row, pool) }]
  })
  let step = () => meta(driver).set(CURSOR, String(last))
  if (!going.length) {
    unit(driver, step)
    return { read: page.length, packed: 0, freed: 0 }
  }
  let held = new Map(going.flatMap((g) => [...g.held]))
  let shas = [...new Set(going.flatMap((g) => Object.values(g.names)))]
  // A text the row already named by address is in the blob table, or in a
  // pack an earlier step made.
  for (let [sha, text] of texts(driver, shas.filter((s) => !held.has(s)))) {
    held.set(sha, text)
  }
  let mine = [...held.keys()]
  let stubs = going.map(({ was, body, names }) => {
    let key = address(body)
    held.set(key, body)
    return { was, body: JSON.stringify({ [KEPT]: key, [TEXT]: names }) }
  })
  // One copy of a text across all packs, so a purge has one to erase.
  for (let sha of packedAmong(driver, [...held.keys()])) held.delete(sha)
  let object = held.size ? await storePack(o.store, held) : undefined
  let freed = release(driver, o.holders, mine, () => {
    if (object) recordPack(driver, object, [...held.keys()])
    for (let { was, body } of stubs) rewriteRetained(driver, was, body)
    step()
  })
  return { read: page.length, packed: stubs.length, freed }
}

/** Whether a saved row wore a component whose vocabulary sends its deletions
 * to the archive (`archive: true`). */
export let archivable = (vocab: Vocab): (saved: Bundle) => boolean => {
  let sent = vocab.all.filter((c) => vocab.comp(c)?.keywords.archive === true)
  return (saved) => sent.some((c) => saved[c] != null)
}

let HOUR = 60 * 60 * 1000

/**
 * Archive until `signal` aborts: step after step while saved rows wait, each
 * followed by a pause as long as it took, then a look every hour, so a day's
 * deletions make a few packs rather than hundreds. Each look also rewrites the
 * packs a purge took texts from. A step that fails is told, and the next look
 * tries it again.
 */
export let archiving = async (
  o: Archiving,
  { signal, report, idle = HOUR, turn = (body) => body() }: {
    signal: AbortSignal
    /** runs each step apart from others that write or empty packs */
    turn?: <T>(body: () => Promise<T>) => Promise<T>
    report?: (error: unknown, work: string) => void
    idle?: number
  },
): Promise<void> => {
  while (!signal.aborted) {
    let at = performance.now()
    let did = false
    try {
      did = await turn(async () =>
        await repack(o.driver, o.store, (body) => unit(o.driver, body)) ||
        !!await archive(o)
      )
    } catch (error) {
      report?.(error, 'archive')
    }
    await sleep(did ? Math.max(10, performance.now() - at) : idle, signal)
  }
}
