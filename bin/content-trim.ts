// T-11335: count or trim main history for transcript and tool text. This
// command uses a working copy by default. The live journal-only run is explicit.
//   deno run -A bin/content-trim.ts <scratch-config> [--journal[=expired,tool,words]] [--write [window [trashed-branch…]]]
import { blobRead } from '@yaks/blob'
import { type Clock, sleep, system } from '@yaks/fp'
import type { Storage } from '@yaks/graph'
import {
  and,
  as,
  catalogue,
  col,
  type Driver,
  eq,
  gt,
  left,
  lit,
  oneOf,
  select,
  table,
  val,
} from '@yaks/sql'
import type { ArchivedText } from '@yaks/sql'
import { BRANCH_TRASH, BRANCHES } from '../packages/sqlite/history.ts'
import { mainTables } from '@yaks/sqlite/physical'
import { unit } from '../packages/sqlite/unit.ts'
import type { Vocab } from '@yaks/vocab'
import type { MissingField } from './content-trim-fields.ts'
import { LIVE, watch } from './content-trim-watch.ts'
import {
  historyOf,
  journalOf,
  type Kind,
  KINDS,
  trashOf,
  writersOf,
} from './content-trim-rows.ts'

let markers = ['entry', 'result', 'output']

let checked = (vocab: Vocab, db: Driver) => {
  let without = vocab.comp('content')?.unjournaled ?? []
  if (
    without.length != markers.length ||
    !markers.every((m) => without.includes(m))
  ) {
    throw new Error(
      'expected content history to exclude entry, result and output',
    )
  }
  let have = new Set(mainTables(db).map((t) => t.name))
  for (
    let name of [
      'content$versions',
      'journal_tx',
      'journal_change',
      'journal_word',
      '_yaks_trash',
    ]
  ) {
    if (!have.has(name)) throw new Error(`missing ${name}`)
  }
  if (
    !catalogue(db).some((o) =>
      o.type == 'index' && o.name == '_yaks_trash_entity'
    )
  ) {
    throw new Error('missing the trash entity index')
  }
  return have
}

// A fork reads main's history as of its making, so any branch refuses a write,
// a trashed one too, since it can be restored. A caller may name branches whose
// view of this text may go: each must be in the trash and hold no writes. That
// is read once; a window then checks, under its lock, that each is still in the
// trash since the same moment, as a restore and another drop would change it.
let branchesOf = (db: Driver, have: Set<string>, forks: number[]) => {
  let standing = () =>
    have.has(BRANCHES)
      ? db.query(select({
        cols: [col('id', 'b'), col('fork', 'b'), as(col('at', 't'), 'trashed')],
        from: table(BRANCHES, 'b'),
        joins: [
          left(table(BRANCH_TRASH, 't'), eq(col('id', 'b'), col('id', 't'))),
        ],
        order: [col('id', 'b')],
      }))
      : []
  let seen = standing()
  for (let b of seen) {
    let id = Number(b.id)
    if (!forks.includes(id)) continue
    let wrote = [...have].filter((t) =>
      t.endsWith('$versions')
    ).some((t) =>
      db.query(select({
        cols: [lit(1)],
        from: table(t),
        where: eq(col('$branch'), lit(id)),
        limit: lit(1),
      })).length
    ) || db.query(select({
      cols: [lit(1)],
      from: table('journal_tx'),
      where: and(
        gt(col('id'), val(Number(b.fork))),
        eq(col('branch'), val(id)),
      ),
      limit: lit(1),
    })).length
    if (wrote) throw new Error(`branch ${id} holds writes`)
  }
  let was = JSON.stringify(seen)
  return () => {
    let now = standing()
    if (now.some((b) => !forks.includes(Number(b.id)) || b.trashed == null)) {
      throw new Error(
        'an existing branch (including a trashed one) may read main at its fork',
      )
    }
    if (JSON.stringify(now) != was) throw new Error('a branch changed')
  }
}

let pageOf = (db: Driver, marker: string, after: number, window: number) =>
  db.query(select({
    cols: [col('entity')],
    from: table(marker),
    where: gt(col('entity'), val(after)),
    order: [col('entity')],
    limit: val(window),
  })).map((r) => Number(r.entity))

// The page is read without a write lock. Decide eligibility afresh inside
// the transaction, including whether a transcript line became a memory.
let eligible = (db: Driver, page: number[], marker: string, skip: string[]) => {
  let ids = (name: string) =>
    db.query(select({
      cols: [col('entity')],
      from: table(name),
      where: oneOf(col('entity'), page),
    })).map((r) => Number(r.entity))
  let kept = new Set(skip.flatMap(ids))
  return ids(marker).filter((id) => !kept.has(id))
}

export let trim = async (
  { storage, vocab }: { storage: Storage; vocab: Vocab },
  db: Driver,
  {
    write = false,
    window = 200,
    pause = 20,
    lockMs = 2000,
    clock = { ...system, now: () => performance.now() },
    kept,
    forks = [],
    journalOnly = false,
    kinds,
    full,
    poll = 250,
    drainMs = 300_000,
    guard,
    reportMissing,
  }: {
    write?: boolean
    window?: number
    pause?: number
    lockMs?: number
    clock?: Clock
    kept?: ArchivedText
    /** trashed, empty branches whose view of this text may go */
    forks?: number[]
    /** clear journal rows alone: versions, shapes, trash and spans stay */
    journalOnly?: boolean
    /** which kinds of text a journal-only trim takes; every kind by default */
    kinds?: Kind[]
    /** whether the log holds more than it is kept to */
    full?: () => boolean
    poll?: number
    drainMs?: number
    /** true allows another window, false stops without another write. */
    guard?: () => Promise<boolean>
    reportMissing?: (field: MissingField) => void
  } = {},
) => {
  if (
    !Number.isInteger(window) || window < 1 || window > 500 ||
    !Number.isFinite(lockMs) ||
    lockMs <= 0 || !Number.isFinite(pause) || pause < 0
  ) {
    throw new Error('invalid window or lock limit')
  }
  let have = checked(vocab, db)
  let unread = branchesOf(db, have, forks)
  let times: number[] = []
  let present = markers.filter((m) => have.has(m))
  let history = historyOf(db, have, write)
  let journal = journalOf(db, have, write, kinds, reportMissing)
  let peek = journalOf(db, have, false, kinds)
  let trash = trashOf(db, vocab, { derived: blobRead(vocab), kept }, write)
  let writers = writersOf(db, have)
  let n = {
    write,
    entities: 0,
    versions: 0,
    versionsOpen: 0,
    shapes: 0,
    changes: 0,
    /** left, since their transaction holds something else too */
    changesMixed: 0,
    /** left to preserve the scope evidence for an old deletion */
    changesGraves: 0,
    /** left for archive and output expiry; may also be counted as graves */
    changesRecorded: 0,
    /** left, since their transaction holds a kind not asked for */
    changesLater: 0,
    ofExpired: 0,
    ofTool: 0,
    ofWords: 0,
    fields: 0,
    fieldsMissing: 0,
    transactionsRecorded: 0,
    transactionsCleared: 0,
    trashFilled: 0,
    spansCleared: 0,
    authorshipRemoved: 0,
    attributionHeld: 0,
    writersAtRisk: 0,
    windows: 0,
    /** pages with nothing to clear, which took no write lock */
    idle: 0,
    p50Ms: 0,
    p99Ms: 0,
    over100Ms: 0,
    maxMs: 0,
    logWaits: 0,
    logWaitMs: 0,
    stopped: false,
  }
  let step = (mine: number[], get: Storage['get']) => {
    if (!mine.length) return []
    n.entities += mine.length
    if (journalOnly) {
      let went = journal(mine)
      for (let k of Object.keys(went) as (keyof typeof went)[]) n[k] += went[k]
      return []
    }
    let attribution = writers(mine, get)
    n.trashFilled += trash(mine)
    let { versions, open, shapes, changes, fields } = history(mine)
    n.versions += versions
    n.versionsOpen += open
    n.shapes += shapes
    n.changes += changes
    n.fields += fields
    n.spansCleared += attribution.patches.length
    n.authorshipRemoved +=
      attribution.patches.filter((p) => !p.authorship).length
    n.attributionHeld += attribution.held
    n.writersAtRisk += attribution.atRisk
    return attribution.patches
  }
  let done = () => {
    let sorted = times.toSorted((a, b) => a - b)
    let at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))] ?? 0
    n.p50Ms = at(0.5)
    n.p99Ms = at(0.99)
    n.over100Ms = times.filter((t) => t > 100).length
    return n
  }
  // Let the checkpoint catch up without adding frames of our own.
  let drain = async () => {
    if (!full?.()) return true
    let since = clock.now()
    n.logWaits++
    while (full() && clock.now() - since < drainMs) {
      if (guard && !await guard()) return false
      unit(db, () => {}, 'read')
      await sleep(poll, undefined, clock)
    }
    n.logWaitMs += clock.now() - since
    return !full()
  }
  for (let [i, marker] of present.entries()) {
    let skip = [...present.slice(0, i), ...have.has('memory') ? ['memory'] : []]
    for (let after = 0;;) {
      if (write && guard && !await guard()) {
        n.stopped = true
        return done()
      }
      let page = pageOf(db, marker, after, window)
      if (!page.length) break
      after = page.at(-1)!
      if (write && journalOnly) {
        let idle = false
        unit(db, () => {
          let mine = eligible(db, page, marker, skip)
          let went = peek(mine)
          if (went.changes) return
          idle = true
          n.entities += mine.length
          for (let k of Object.keys(went) as (keyof typeof went)[]) {
            n[k] += went[k]
          }
        }, 'read')
        if (idle) {
          n.idle++
          continue
        }
      }
      if (write && guard && (!await guard() || !await drain())) {
        n.stopped = true
        return done()
      }
      let locked = 0
      if (write && journalOnly) {
        unit(
          db,
          () => {
            locked = clock.now()
            unread()
            step(eligible(db, page, marker, skip), storage.get)
          },
          'write',
          { wait: !guard },
        )
      } else if (write) {
        await storage.tx((tx) => {
          locked = clock.now()
          unread()
          let patches = step(eligible(db, page, marker, skip), tx.get)
          if (patches.length && tx.book!(patches) instanceof Promise) {
            throw new Error('expected a synchronous SQLite writer')
          }
        })
      } else {unit(db, () =>
          step(eligible(db, page, marker, skip), storage.get), 'read')}
      let held = write ? clock.now() - locked : 0
      times.push(held)
      if (held > 250) {
        let at = new Date().toISOString()
        console.error(
          JSON.stringify({ slow: Math.round(held), at, marker, after }),
        )
      }
      n.maxMs = Math.max(n.maxMs, held)
      n.stopped = held > lockMs
      if (++n.windows % 1000 == 0) {
        console.error(JSON.stringify({ ...done(), marker, after }))
      }
      if (n.stopped) return done()
      if (write && Math.max(pause, held) > 0) {
        await sleep(Math.max(pause, held), undefined, clock)
      }
      if (write && !await drain()) {
        n.stopped = true
        return done()
      }
    }
  }
  return done()
}

if (import.meta.main) {
  let asked = Deno.args.find((a) => /^--journal(=|$)/.test(a))
  let journalOnly = asked != null
  let kinds = asked?.includes('=')
    ? asked.slice('--journal='.length).split(',') as Kind[]
    : undefined
  if (kinds?.some((k) => !KINDS.includes(k))) throw new Error('unknown kind')
  let live = Deno.args.includes('--live')
  let watched = Deno.args.includes('--watch') || live
  let [path, flag, size, ...forks] = Deno.args.filter((a) =>
    a != asked && a != '--live' && a != '--watch'
  )
  if (!path || flag && flag != '--write') {
    throw new Error(
      'usage: <scratch-config> [--journal[=expired,tool,words]] [--write [window [branch…]]] [--watch | --live]',
    )
  }
  if (Deno.env.get('YAK_AT') || Deno.env.get('YAK_BRANCH')) {
    throw new Error('open the working copy on main')
  }
  let { compose } = await import('@yaks/cli/host')
  let { dbOf, read } = await import('../packages/cli/config.ts')
  let { filled, open, WAL } = await import('@yaks/sqlite/db')
  let config = read(path)
  let file = Deno.realPathSync(dbOf(config))
  let write = flag == '--write'
  if (live) {
    if (
      file != LIVE || asked != '--journal' ||
      (write && size != '50')
    ) {
      throw new Error(
        'live mode requires the box database, --journal, and --write 50 for writes',
      )
    }
  } else if (
    !file.startsWith('/mnt/yak-copies/') ||
    file == '/mnt/yak-copies/baseline.db'
  ) {
    throw new Error(
      'use a working copy from bin/copy-db, not the shared baseline',
    )
  }
  let guard = watched && write ? watch(file) : undefined
  if (guard && !await guard()) Deno.exit(1)
  let reader = open(file, { readOnly: journalOnly || !write })
  let db = reader
  let host: Awaited<ReturnType<typeof compose>> | undefined
  let stopped = false
  try {
    host = await compose(config, ['graph'], undefined, {
      db: reader,
      process: false,
      readOnly: journalOnly || !write,
    })
    if (journalOnly && write) {
      checked(host.vocab, reader)
      if (
        catalogue(reader).some((o) =>
          o.type == 'trigger' &&
          ['journal_change', 'journal_field'].includes(o.tbl_name)
        )
      ) throw new Error('unexpected trigger on a journal table')
      if (guard && !await guard()) {
        throw new Error('live guard stopped before opening the writer')
      }
      db = open(file)
    }
    let kept = host.storage.statements?.kept
    let result = await trim(host, db, {
      write,
      kept,
      forks: forks.map(Number),
      journalOnly,
      guard,
      reportMissing: !write
        ? (field) => console.error(JSON.stringify({ keptField: field }))
        : undefined,
      kinds,
      full: write ? filled(db, WAL) : undefined,
      window: size == null ? undefined : Number(size),
    })
    console.log(JSON.stringify(result))
    stopped = result.stopped
  } finally {
    try {
      await host?.close()
    } finally {
      if (db != reader) db.close()
      reader.close()
    }
  }
  if (stopped) Deno.exit(1)
}
