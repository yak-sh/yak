// Text that live rows still name, and nobody reads day to day, leaves the blob
// table for packs (@yaks/blob/packs). The rows, their ids and the addresses
// they hold stay as they are: a connection with the packed reader answers the
// same text from the pack. Which rows count is the host's query, and how old
// they must be its `days`.
//
// A text goes only when every live row naming it is one of those. One that a
// younger row also names goes when that row's own turn comes, so the walk is
// by age and never returns.
//
// The pack is written, read back and recorded first. Then short transactions
// each ask again about whatever was written since the scan and let a few texts
// go. The cursor moves last, so a step cut short is made again and finds
// what it already moved gone.

import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  type Expr,
  field,
  join,
  select,
  table,
} from '@yaks/sql'
import { type And, and as both, type Built, line, parse } from '@yaks/query'
import { sleep } from '@yaks/fp'
import { packedAmong, recordPack, storePack } from '@yaks/blob/packs'
import type { Blobs } from '@yaks/blob/store'
import type { ArchivedText } from '@yaks/sql'
import {
  BLOBS,
  branches,
  type Holder,
  logs,
  ofBranch,
  standing,
  texts,
} from './archive.ts'
import { meta } from './meta.ts'
import type { Store } from './mod.ts'
import { unit } from './unit.ts'
import { newest, wrote } from './written.ts'

let CURSOR = 'archive:live'
let DAY = 24 * 60 * 60 * 1000

/** How old a row is, in days, before its text goes, where the host says
 * nothing else. */
export let DAYS = 7

export type Aging = {
  driver: Driver
  db: Pick<Store, 'rows'>
  /** where packs go: a store that also answers at once (`now`) */
  store: Blobs
  /** the text packed under an address (@yaks/blob `packedText`) */
  kept: ArchivedText
  /** every column that may name a text (@yaks/blob `holders`) */
  holders: Holder[]
  /** the rows whose text may go, as a config writes them */
  query: string
  days?: number
  now?: () => number
  /** the most rows one step reads, and characters one pack holds */
  rows?: number
  size?: number
  /** the most live copies let go under one write lock */
  window?: number
  /** the shortest text worth a pack's entry */
  least?: number
}

/** What one step did: the rows it read and the texts that left. */
export type Aged = { read: number; freed: number }

// The rows that may go, narrowed. The host's query is joined as a tree, so an
// `|` in it stays its own.
let old = (o: Aging, more: Built): And =>
  both(parse(o.query), ...parse(more).clauses)

type Found = { eid: string; 'created.at': string }

let chunks = <T>(list: T[], n: number): T[][] =>
  Array.from(
    { length: Math.ceil(list.length / n) },
    (_, i) => list.slice(i * n, (i + 1) * n),
  )

// The rows naming any of these addresses that `where` finds.
let naming = (
  driver: Driver,
  columns: Holder[],
  where: (stored: Expr) => Expr,
) =>
  columns.flatMap(({ comp, prop }) =>
    driver.query(select({
      cols: [as(col('eid', 'e'), 'eid'), as(col(field(prop), 'h'), 'sha')],
      from: table(comp, 'h'),
      joins: [
        join(table('entity', 'e'), eq(col('id', 'e'), col('entity', 'h'))),
      ],
      where: where(col(field(prop), 'h')),
    })).map((r) => ({ eid: String(r.eid), sha: String(r.sha) }))
  )

// Which of these addresses a row that stays names: one the query leaves out,
// or one still too young. With `since`, only what may name one since every row
// was asked: the entities the log says were written, and branches' rows.
let staying = (
  o: Aging,
  before: string,
  shas: string[],
  since?: Set<number>,
): Set<string> => {
  let asked = new Set(shas), columns = standing(o.driver, o.holders)
  let holds = (stored: Expr) => among(stored, array(shas))
  let found = since
    ? [
      ...naming(
        o.driver,
        branches(columns),
        (stored) => and(ofBranch('h'), holds(stored)),
      ),
      ...since.size
        ? naming(
          o.driver,
          columns,
          () => among(col('entity', 'h'), array([...since])),
        )
        : [],
    ]
    : naming(o.driver, columns, holds)
  let rows = found.filter((r) => asked.has(r.sha))
  let going = new Set(
    chunks([...new Set(rows.map((r) => r.eid))], 500).flatMap((eids) =>
      o.db.rows(
        old(
          o,
          line`.entity.eid=${eids} .created.at<${before} .fields=entity.eid`,
        ),
      ).map((r) => String(r.eid))
    ),
  )
  return new Set(rows.filter((r) => !going.has(r.eid)).map((r) => r.sha))
}

/** One step: the next rows old enough, and each text only such rows name moved
 * to a pack. Undefined once every row old enough has been read. */
export let age = async (o: Aging): Promise<Aged | undefined> => {
  let { driver, rows = 5000, size = 4 << 20, least = 512 } = o
  let before = new Date((o.now ?? Date.now)() - (o.days ?? DAYS) * DAY)
    .toISOString()
  let from = meta(driver).get(CURSOR) ?? '1970-01-01T00:00:00.000Z'
  let page = o.db.rows(
    old(
      o,
      line`.created.at>=${from} .created.at<${before} .order=created.at .limit=${rows} .fields=created.at`,
    ),
  ) as Found[]
  if (!page.length) return
  // Rows made at one moment are read together, or a full page would end
  // among them and the next begin past the rest.
  let last = page.at(-1)!['created.at']
  if (page.length == rows) {
    page = page.filter((r) => r['created.at'] < last)
    if (!page.length) {
      page = o.db.rows(
        old(o, line`.created.at=${last} .fields=created.at`),
      ) as Found[]
      last = new Date(Date.parse(last) + 1).toISOString()
    }
  } else last = new Date(Date.parse(last) + 1).toISOString()

  let columns = standing(driver, o.holders)
  if (!logs(driver, columns)) {
    throw new Error('archiving live text needs the log of written entities')
  }
  let at = newest(driver)
  let shas = [
    ...new Set(
      columns.flatMap(({ comp, prop }) =>
        chunks(page.map((r) => r.eid), 5000).flatMap((eids) =>
          driver.query(select({
            cols: [as(col(field(prop), 'h'), 'sha')],
            from: table('entity', 'e'),
            joins: [
              join(table(comp, 'h'), eq(col('entity', 'h'), col('id', 'e'))),
            ],
            where: among(col('eid', 'e'), array(eids)),
          })).flatMap((r) => r.sha == null ? [] : [String(r.sha)])
        )
      ),
    ),
  ]
  let held = [...texts(driver, shas)].filter(([, t]) => t.length >= least)
  let stays = held.length
    ? staying(o, before, held.map(([sha]) => sha))
    : new Set<string>()
  let packs: [string, string][][] = [], total = Infinity
  for (let one of held) {
    if (stays.has(one[0])) continue
    if (total + one[1].length > size) packs.push([]), total = 0
    packs.at(-1)!.push(one)
    total += one[1].length
  }
  let freed = 0
  for (let going of packs) {
    let known = packedAmong(driver, going.map(([sha]) => sha))
    for (let [sha, text] of going) {
      if (known.has(sha) && o.kept(sha) !== text) {
        throw new Error(`the pack holding ${sha} does not read back`)
      }
    }
    let fresh = new Map(going.filter(([sha]) => !known.has(sha)))
    let object = fresh.size ? await storePack(o.store, fresh) : undefined
    if (object) {
      unit(driver, () => recordPack(driver, object, [...fresh.keys()]))
    }
    // A text in both places reads the same, so the live copies go a few to a
    // lock, and a step cut short here is finished by the next.
    let windows = chunks(going.map(([sha]) => sha), o.window ?? 100)
    for (let [i, mine] of windows.entries()) {
      if (i) await sleep(10)
      freed += unit(driver, () => {
        let since = wrote(driver, at)
        if (!since) {
          throw new Error('the log no longer says what was written meanwhile')
        }
        let again = staying(o, before, mine, since)
        // A purge may have unlisted one since it was packed.
        let listed = packedAmong(driver, mine)
        let gone = mine.filter((sha) => !again.has(sha) && listed.has(sha))
        driver.query({
          t: 'delete',
          from: BLOBS,
          where: among(col('sha'), array(gone)),
        })
        return gone.length
      })
    }
  }
  unit(driver, () => meta(driver).set(CURSOR, last))
  return { read: page.length, freed }
}

let HOUR = 60 * 60 * 1000

/** Move old text until `signal` aborts: a step at a time while rows wait, each
 * followed by a pause as long as it took, then a look every hour. A step that
 * fails is told, and the next look tries it again. */
export let aging = async (
  o: Aging,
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
    let did: Aged | undefined
    try {
      did = await turn(() => age(o))
    } catch (error) {
      report?.(error, 'archive live text')
    }
    await sleep(did ? Math.max(10, performance.now() - at) : idle, signal)
  }
}
