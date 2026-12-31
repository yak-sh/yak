// Values whose life ended leave everything that keeps a copy of them, while
// the rows that held them stay. In one transaction `erase` notes the addresses
// the live rows name, has the caller clear those rows (`clear`, a write that
// keeps no recoverable copy, @yaks/graph `Tx.book`), and takes the same fields
// out of the entities' versions, saved deletions and journal.
//
// An erased column often held the address of a text that something else may
// still name, and finding out scans every table that holds addresses. So
// `erase` only writes each address down (@yaks/blob/packs `loosen`), in its own
// transaction, and `sweep` asks about many of them in one scan. A text any row,
// version, branch or saved deletion names stays.

import {
  among,
  and,
  array,
  as,
  type BindOpts,
  call,
  catalogue,
  col,
  cross,
  desc,
  type Driver,
  eq,
  type Expr,
  field,
  fn,
  gt,
  isNull,
  not,
  select,
  table,
  val,
} from '@yaks/sql'
import type { Bundle, Comp } from '@yaks/graph'
import type { Vocab } from '@yaks/vocab'
import { stringify } from '@yaks/vocab/wire'
import { loose, loosen, settled, unlist } from '@yaks/blob/packs'
import {
  BLOBS,
  branches,
  type Holder,
  named,
  needsLog,
  ofBranch,
  standing,
  texts,
} from './archive.ts'
import { sleep } from '@yaks/fp'
import { meta } from './meta.ts'
import { erased } from './mode.ts'
import { stood, tables, words } from './physical.ts'
import { KEPT, savedBody, TRASH } from './trash.ts'
import { filled, unlinked } from './trash-versions.ts'
import { unit } from './unit.ts'
import { newest, WRITTEN, wrote } from './written.ts'

let TEXT = '$text'
let ADDRESS = /^[0-9a-f]{64}$/

/** What a saved row says in place of the values it lost, given how long each
 * was, by path (`content.body`). */
export type Mark = (
  sizes: Record<string, number>,
  saved: Bundle,
) => Record<string, unknown>

/** Something else in this file that keeps written values, such as a journal
 * that records them (@yaks/journal `Log`). */
export type Keeper = {
  /** take these fields of these entities out, answering what they held */
  erase: (eids: string[], fields: Holder[]) => unknown[]
  /** which of these strings it still holds, of every entity or of those with
   * these spine ids, leaving out those with the ids in `but` */
  naming: (values: string[], ids?: number[], but?: number[]) => string[]
  /** begin a look: what this returns answers as `naming` does, but only from
   * values kept after now */
  namingSince?: () => (values: string[], ids?: number[]) => string[]
}

export type Erasing = {
  driver: Driver
  vocab: Vocab
  opts: BindOpts
  also?: Keeper[]
}

/** A saved row as {@link eraseSaved} reads it. */
export type SavedRow = { rowid: number; body: string }

// The addresses among what a column held. A reference is held by spine id, and
// one to a file names it by the file's address, its eid.
let addressed = (
  { driver, vocab }: Erasing,
  { comp, prop }: Holder,
  held: unknown[],
): string[] =>
  (held.length && vocab.prop(comp, prop)?.category == 'ref'
    ? driver.query(select({
      cols: [col('eid')],
      from: table('entity'),
      where: among(col('id'), array(held.map(Number))),
    })).map((r) => r.eid)
    : held).map(String).filter((v) => ADDRESS.test(v))

let sized = (value: unknown): number =>
  typeof value == 'string' ? value.length : JSON.stringify(value).length

// How long each of these fields is in a saved row, by path.
let sizesOf = (
  { driver, opts }: Erasing,
  row: Bundle,
  fields: Holder[],
): Record<string, number> => {
  let names = (row[TEXT] ?? {}) as unknown as Record<string, string>
  return Object.fromEntries(fields.flatMap(({ comp, prop }) => {
    let path = `${comp}.${prop}`, sha = names[path]
    let held = (row[comp] as Comp | undefined)?.[prop]
    if (sha == null && held == null) return []
    return [[
      path,
      sha == null
        ? sized(held)
        : (texts(driver, [sha]).get(sha) ?? opts.kept?.(sha) ?? '').length,
    ]]
  }))
}

/** Take these fields out of saved rows, leaving the rest of each. A row that
 * went to a pack whole comes back into the table without them, so the pack
 * can let its copy go. Answers the addresses let go of. */
export let eraseSaved = (
  o: Erasing,
  rows: SavedRow[],
  fields: Holder[],
  mark: Mark,
): string[] => {
  let { driver, opts } = o
  let gone: string[] = []
  for (let { rowid, body } of rows) {
    let key = JSON.parse(body)[KEPT]
    let row = savedBody(opts.kept, body)
    let names = { ...row[TEXT] as unknown as Record<string, string> }
    let sizes = sizesOf(o, row, fields)
    for (let { comp, prop } of fields) {
      let path = `${comp}.${prop}`
      if (!(path in sizes)) continue
      let held = row[comp] as Comp | undefined
      let sha = names[path]
      if (sha != null) gone.push(String(sha))
      else if (ADDRESS.test(String(held?.[prop]))) {
        gone.push(String(held![prop]))
      }
      delete names[path]
      if (held) {
        let { [prop]: _, ...rest } = held
        row[comp] = rest
      }
    }
    if (!Object.keys(sizes).length) continue
    if (typeof key == 'string') gone.push(key)
    let { [TEXT]: _, ...rest } = row as Record<string, unknown>
    let out = {
      ...rest,
      ...mark(sizes, row),
      entity: row.entity,
      ...Object.keys(names).length ? { [TEXT]: names } : {},
    }
    driver.query({
      t: 'update',
      table: TRASH,
      set: { body: val(stringify(out as Bundle)) },
      where: among(col('rowid'), array([rowid])),
    })
  }
  return gone
}

// The tables the insert and update triggers on `names` look a row up in by its
// entity, each with the column that names it: a vector's, say.
let lookedUp = (driver: Driver, names: string[]): [string, string][] => {
  let said = new Set(
    catalogue(driver).flatMap((o) =>
      o.type == 'trigger' && names.includes(o.tbl_name) &&
        !/\bafter delete\b/i.test(o.sql ?? '')
        ? [...words(o.sql ?? '')]
        : []
    ),
  )
  let found = stood(driver, (n) => said.has(n) && !names.includes(n))
  return Object.entries(found).flatMap(([name, { cols, keys }]) => {
    let key = cols.find((c) => c.pk && keys.includes(String(c.name)))
    return key ? [[name, String(key.name)] as [string, string]] : []
  })
}

/** Read what {@link erase} will touch of these entities, before it takes the
 * write lock: their rows in the tables `names`, what those tables' triggers
 * look up, versions, saved deletions and what the keepers hold. A page that
 * has to come from a busy disk is then waited for while others can write. */
export let warm = (
  { driver, also = [] }: Erasing,
  eids: string[],
  names: string[],
): void => {
  if (!eids.length) return
  let ids = driver.query(select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), array(eids)),
  })).map((r) => Number(r.id))
  let held = new Set(tables(driver))
  // The spine is read by id above. It has no `entity` column, and SQLite takes
  // a quoted name it can't find for a string, so asking by one reads it whole.
  let mine = [...names, ...names.map((name) => `${name}$versions`), TRASH]
    .filter((name) => name != 'entity' && held.has(name))
    .map((name): [string, string] => [name, 'entity'])
  for (let [name, key] of [...mine, ...lookedUp(driver, names)]) {
    driver.query(select({
      from: table(name),
      where: among(col(key), array(ids)),
    }))
  }
  for (let keeper of also) keeper.naming([''], ids)
}

/** Take these fields out of these entities' live rows, through `clear`, and
 * out of every version and saved deletion of them, and write down the
 * addresses they named for {@link sweep}. */
export let erase = (
  o: Erasing,
  eids: string[],
  fields: Holder[],
  mark: Mark,
  clear: () => void,
): void => {
  if (!eids.length) return
  let { driver, vocab, opts } = o
  unit(driver, () => {
    let ids = driver.query(select({
      cols: [col('id')],
      from: table('entity'),
      where: among(col('eid'), array(eids)),
    })).map((r) => Number(r.id))
    let mine = among(col('entity'), array(ids))
    // Read before the rows are cleared: a component that keeps no versions
    // names its text here and nowhere else.
    let gone: string[] = []
    let live = stood(driver, (name) => fields.some((f) => f.comp == name))
    for (let { comp, prop } of fields) {
      if (!live[comp]?.cols.some((c) => c.name == field(prop))) continue
      let held = driver.query(select({
        cols: [as(col(field(prop)), 'held')],
        from: table(comp),
        where: and(mine, not(isNull(col(field(prop))))),
      })).map((r) => r.held)
      gone.push(...addressed(o, { comp, prop }, held))
    }
    clear()
    // A saved row may name one of these versions in place of a value.
    unlinked(driver, vocab, opts, ids)
    let beside = new Set(fields.map((f) => `${f.comp}$versions`))
    let shapes = stood(driver, (name) => beside.has(name))
    for (let { comp, prop } of fields) {
      let name = `${comp}$versions`
      if (!shapes[name]?.cols.some((c) => c.name == field(prop))) continue
      let where = and(mine, not(isNull(col(field(prop)))))
      let held = driver.query(select({
        cols: [as(col(field(prop)), 'held')],
        from: table(name),
        distinct: true,
        where,
      })).map((r) => r.held)
      gone.push(...addressed(o, { comp, prop }, held))
      driver.query({
        t: 'update',
        table: name,
        set: { [field(prop)]: val(null) },
        where,
      })
    }
    let saved = driver.query(select({
      cols: [as(col('rowid'), 'id'), col('body')],
      from: table(TRASH),
      where: mine,
    })).map((r) => ({ rowid: Number(r.id), body: String(r.body) }))
    gone.push(...eraseSaved(o, saved, fields, mark))
    for (let keeper of o.also ?? []) {
      for (let held of keeper.erase(eids, fields)) {
        if (ADDRESS.test(String(held))) gone.push(String(held))
      }
    }
    loosen(driver, gone)
    if (tables(driver).includes(WRITTEN)) {
      driver.query({
        t: 'insert',
        into: WRITTEN,
        cols: ['entity'],
        rows: ids.map((id) => [val(id)]),
      })
    }
    erased(driver)
  })
}

let CURSOR = 'erase:trash'

// Which of these entities still hold one of these fields in a live row.
let holding = (driver: Driver, eids: string[], fields: Holder[]) => {
  let live = stood(driver, (name) => fields.some((f) => f.comp == name))
  let ids = select({
    cols: [col('id')],
    from: table('entity'),
    where: among(col('eid'), array(eids)),
  })
  return new Set(
    fields.flatMap(({ comp, prop }) =>
      !live[comp]?.cols.some((c) => c.name == field(prop))
        ? []
        : driver.query(select({
          cols: [col('entity')],
          from: table(comp),
          where: and(
            among(col('entity'), ids),
            not(isNull(col(field(prop)))),
          ),
        })).map((r) => Number(r.entity))
    ),
  )
}

/** Whether an entity, live or in a saved deletion, wears a component. Each
 * answer is remembered. */
export let wearing = (
  { driver, vocab, opts }: Erasing,
): (eid: string, comp: string) => boolean => {
  let known = new Map<string, boolean>()
  return (eid, comp) => {
    let key = `${comp} ${eid}`
    let had = known.get(key)
    if (had !== undefined) return had
    let id = select({
      cols: [col('id')],
      from: table('entity'),
      where: eq(col('eid'), val(eid)),
    })
    let found = !!vocab.comp(comp) && tables(driver).includes(comp) &&
        driver.query(select({
            cols: [col('entity')],
            from: table(comp),
            where: among(col('entity'), id),
          })).length > 0 ||
      driver.query(select({
        cols: [col('body')],
        from: table(TRASH),
        where: among(col('entity'), id),
      })).some((r) => !!savedBody(opts.kept, String(r.body))[comp])
    if (known.size > 50_000) known.clear()
    known.set(key, found)
    return found
  }
}

/** Take `fields` out of every saved deletion that `goes` and was made before
 * `before`, and out of its entity's versions and journal, a few rows to a
 * transaction. An entity whose live row still holds one is left to whoever
 * clears that row, since {@link erase} then empties these too. The walk resumes at the first such
 * row that was still too young, so a day's pass reads about as much trash as
 * the age limit spans. With `check` it counts and writes nothing. */
export let eraseTrash = async (
  o: Erasing,
  {
    before,
    goes,
    fields,
    mark,
    signal,
    check,
    rows = 1000,
    window = 50,
    rest = (ms) => Math.max(5, ms),
    room,
  }: {
    before: string
    goes: (
      saved: Bundle,
      wears: (eid: string, comp: string) => boolean,
    ) => boolean
    fields: Holder[]
    mark: Mark
    signal?: AbortSignal
    check?: boolean
    rows?: number
    window?: number
    /** how long to rest after a transaction that took so many milliseconds */
    rest?: (ms: number) => number
    /** waited for before each window that writes, with no lock held */
    room?: () => void | Promise<void>
  },
): Promise<{ read: number; rows: number; size: number }> => {
  let { driver, vocab, opts } = o
  let did = { read: 0, rows: 0, size: 0 }
  if (!tables(driver).includes(TRASH)) return did
  let wears = wearing(o)
  let at = Number(meta(driver).get(CURSOR) ?? 0), waiting = false
  while (!signal?.aborted) {
    let page = driver.query(select({
      cols: [as(col('rowid'), 'id'), col('entity'), col('at'), col('body')],
      from: table(TRASH),
      where: gt(col('rowid'), val(at)),
      order: [col('rowid')],
      limit: val(rows),
    }))
    if (!page.length) break
    did.read += page.length
    let going: { id: number; eid: string; row: Bundle }[] = []
    let resume: number | undefined
    // A value may stand in a version the saved row names.
    for (let r of filled(driver, vocab, opts, page)) {
      let body = String(r.body), row = savedBody(opts.kept, body)
      let names = (row[TEXT] ?? {}) as unknown as Record<string, unknown>
      let held = fields.filter(({ comp, prop }) =>
        names[`${comp}.${prop}`] != null ||
        (row[comp] as Comp | undefined)?.[prop] != null
      )
      if (!held.length || !goes(row, wears)) continue
      let made = (row.created as Comp | undefined)?.at ?? r.at
      if (String(made) >= before) {
        resume ??= Number(r.id) - 1
        continue
      }
      going.push({ id: Number(r.entity), eid: row.entity.eid, row })
    }
    for (let i = 0; i < going.length && !signal?.aborted; i += window) {
      if (!check) await room?.()
      if (signal?.aborted) break
      let some = going.slice(i, i + window), since = performance.now()
      let count: Mark = (sizes, row) => {
        did.rows++
        did.size += Math.max(0, ...Object.values(sizes))
        return mark(sizes, row)
      }
      if (check) {
        for (let { row } of some) count(sizesOf(o, row, fields), row)
        continue
      }
      let eids = [...new Set(some.map((r) => r.eid))]
      let live = holding(driver, eids, fields)
      let mine = some.filter((r) => !live.has(r.id)).map((r) => r.eid)
      erase(o, [...new Set(mine)], fields, count, () => {})
      await sleep(rest(performance.now() - since), signal)
    }
    if (signal?.aborted) break
    at = Number(page.at(-1)!.id)
    if (!check && !waiting) {
      unit(driver, () => meta(driver).set(CURSOR, String(resume ?? at)))
    }
    waiting ||= resume !== undefined
    await sleep(0)
  }
  return did
}

// Which of these addresses a saved deletion names, of every one or of some
// entities': the texts left out of it, and its own body where that is packed.
let savedNaming = (
  driver: Driver,
  shas: string[],
  only?: Expr,
): string[] => {
  let list = array(shas)
  let key = fn('json_extract', col('body', 't'), val(`$."${KEPT}"`))
  return [
    ...driver.query(select({
      cols: [as(col('value', 'n'), 'sha')],
      from: table(TRASH, 't'),
      joins: [
        cross(
          call('json_each', [col('body', 't'), val(`$."${TEXT}"`)], 'n'),
        ),
      ],
      where: and(among(col('value', 'n'), list), ...only ? [only] : []),
    })),
    ...driver.query(select({
      cols: [as(key, 'sha')],
      from: table(TRASH, 't'),
      where: and(among(key, list), ...only ? [only] : []),
    })),
  ].map((r) => String(r.sha))
}

// The newest saved deletion. A row saved after it has a higher rowid for as
// long as it stands: once it is purged, SQLite may give its rowid again, so it
// is known by its batch and entity too.
type Saved = { rowid: number; batch?: unknown; entity?: unknown }
let newestSaved = (driver: Driver): Saved => {
  let [row] = driver.query(select({
    cols: [as(col('rowid'), 'rowid'), col('batch'), col('entity')],
    from: table(TRASH),
    order: [desc(col('rowid'))],
    limit: val(1),
  }))
  return row
    ? { rowid: Number(row.rowid), batch: row.batch, entity: row.entity }
    : { rowid: 0 }
}

// The saved deletions made since `was` was the newest, or every one of the
// entities written since where `was` is gone. An entity can have tens of
// thousands (a lease let go again and again), too many to read under the write
// lock. An older row comes to name nothing a look did not see: a purge puts
// back only what a version named, and packing one takes turns with a sweep.
let savedSince = (driver: Driver, was: Saved, ids: number[]): Expr => {
  let stands = !was.rowid || driver.query(select({
        cols: [col('entity')],
        from: table(TRASH),
        where: and(
          eq(col('rowid'), val(was.rowid)),
          eq(col('batch'), val(String(was.batch))),
          eq(col('entity'), val(Number(was.entity))),
        ),
      })).length > 0
  return stands
    ? gt(col('rowid', 't'), val(was.rowid))
    : among(col('entity', 't'), array(ids))
}

/** Let go of the written-down addresses nothing names any longer, from the
 * blob table and from packs, whose next rewrite leaves them out
 * (@yaks/blob/packs `repack`). Everything is asked before the write lock is
 * taken, what others wrote meanwhile included; under it, only about what was
 * written since that last look. Answers how many it read and how many texts
 * went, or undefined when none were written down. */
export let sweep = async (
  driver: Driver,
  holders: Holder[],
  {
    rows = 200_000,
    window = 100,
    behind = 1000,
    also = [],
    rest = (ms) => Math.max(10, ms),
    room,
    signal,
  }: {
    rows?: number
    window?: number
    /** how many rows the log of written entities may gain before every address
     * left is asked about them, rather than each window's own. Well under what
     * the log keeps, so a long sweep never falls off its end. */
    behind?: number
    also?: Keeper[]
    /** how long to rest after a transaction that took so many milliseconds */
    rest?: (ms: number) => number
    /** waited for before each window, with no lock held: until the WAL has been
     * cut back, say. It bounds its own wait. */
    room?: () => void | Promise<void>
    signal?: AbortSignal
  } = {},
): Promise<{ read: number; freed: number } | undefined> => {
  let shas = loose(driver, rows)
  if (!shas.length) return
  let columns = standing(driver, holders)
  needsLog(driver, columns, 'sweeping erased text')
  // Where a look began, and what was written since one.
  type Naming = (values: string[], ids?: number[]) => string[]
  type Look = { at: number; saved: Saved; also: Naming[] }
  type Since = { ids: number[]; saved: Saved; also: Naming[] }
  // Which of these something names, of everything or of what was written.
  let asked = (shas: string[], since?: Since): string[] => {
    if (!shas.length || since?.ids.length === 0) return []
    let ids = since?.ids
    let list = ids && array(ids)
    return [
      ...named(driver, columns, shas, list && among(col('entity'), list)),
      ...savedNaming(
        driver,
        shas,
        since && savedSince(driver, since.saved, since.ids),
      ),
      ...(since?.also ?? also.map((k) => k.naming))
        .flatMap((naming) => naming(shas, ids)),
    ]
  }
  let look = (): Look => ({
    at: newest(driver),
    saved: newestSaved(driver),
    also: also.map((k) => k.namingSince?.() ?? k.naming),
  })
  let after = ({ at, ...from }: Look): Since => {
    let ids = wrote(driver, at)
    if (!ids) {
      throw new Error('the log no longer says what was written meanwhile')
    }
    return { ids: [...ids], ...from }
  }
  let last = look()
  let held = new Set(asked(shas))
  let unheld = (shas: string[]) => shas.filter((sha) => !held.has(sha))
  let hold = (shas: string[]) => {
    for (let sha of shas) held.add(sha)
  }
  let freed = 0
  for (let i = 0; i < shas.length && !signal?.aborted; i += window) {
    await room?.()
    if (signal?.aborted) break
    let mine = shas.slice(i, i + window)
    // Where to look from is read first, so a write during a look is seen by
    // the next one.
    let now = look(), since = after(last)
    if (now.at - last.at > behind) {
      hold(asked(unheld(shas.slice(i)), since))
      last = now
      now = look()
      since = after(last)
    }
    hold(asked(unheld(mine), since))
    let began = performance.now()
    freed += unit(driver, () => {
      let free = unheld(mine)
      let again = new Set([
        ...named(driver, branches(columns), free, ofBranch()),
        ...asked(free, after(now)),
      ])
      let gone = free.filter((sha) => !again.has(sha))
      driver.query({
        t: 'delete',
        from: BLOBS,
        where: among(col('sha'), array(gone)),
      })
      unlist(driver, gone)
      settled(driver, mine)
      return gone.length
    })
    if (i + window < shas.length) {
      await sleep(rest(performance.now() - began), signal)
    }
  }
  return { read: shas.length, freed }
}
