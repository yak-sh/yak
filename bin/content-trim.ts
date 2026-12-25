// T-11335: clear the history the box no longer keeps of `content` on rows that
// also carry a component its vocabulary names (`journal: {except: [...]}`):
// main's versions of it, their journal rows and its writer spans. Live rows,
// branches' versions, saved memories, transactions and unmarked rows stay. A
// trash row naming one of those versions gets the value back first.
//
//   deno run -A bin/content-trim.ts <config>           counts, writes nothing
//   deno run -A bin/content-trim.ts <config> --write
//
// A backup is what undoes it.
import { blobRead } from '@yaks/blob'
import type { Bundle, Storage } from '@yaks/graph'
import { authors, type Fields } from '@yaks/provenance/authorship'
import {
  among,
  and,
  array,
  as,
  col,
  type Driver,
  eq,
  type Expr,
  fn,
  isNull,
  lit,
  not,
  op,
  select,
  table,
  tally,
  val,
} from '@yaks/sql'
import { stood } from '@yaks/sqlite/physical'
import { TRASH } from '@yaks/sqlite/trash'
import type { Vocab } from '@yaks/vocab'
import { filled } from '../packages/sqlite/trash-versions.ts'

export let trim = async (
  { storage, vocab }: { storage: Storage; vocab: Vocab },
  db: Driver,
  { write = false, window = 200, pause = 20 } = {},
) => {
  let have = new Set(Object.keys(stood(db, () => true)))
  let ids = (name: string, column: string, where: Expr) =>
    db.query(select({ cols: [col(column)], from: table(name), where }))
      .map((r) => Number(r[column]))
  let markers = (vocab.comp('content')?.unjournaled ?? [])
    .filter((m) => have.has(m))
  // The journal names a component by its word, under each name it has had.
  let words = [
    'content',
    ...db.query(select({
      cols: [col('recorded')],
      from: table('journal_word'),
      where: eq(col('label'), val('content')),
    })).map((r) => String(r.recorded)),
  ]
  // Trash has no index by entity, so the rows naming a version of `content` are
  // found once outside any write lock, then each window reads only those saved
  // since (a delete can save one while this runs).
  let named = new Map<number, Set<number>>()
  let seen = 0
  let top = () =>
    Number(
      db.query(select({
        cols: [as(fn('max', col('rowid')), 'n')],
        from: table(TRASH),
      }))[0]?.n ?? 0,
    )
  let naming = (after: number) =>
    have.has(TRASH)
      ? db.query(select({
        cols: [col('rowid'), col('entity')],
        from: table(TRASH),
        where: and(
          op('>', col('rowid'), val(after)),
          not(isNull(
            fn('json_extract', col('body'), val('$.$versions.content')),
          )),
        ),
      }))
      : []
  let note = () => {
    if (!have.has(TRASH)) return 0
    let to = top()
    let found = naming(seen)
    for (let r of found) {
      let id = Number(r.entity)
      named.set(id, (named.get(id) ?? new Set()).add(Number(r.rowid)))
    }
    seen = to
    return found.length
  }
  let trashNaming = note()

  // A branch reads main's versions as of its fork, so clearing one changes
  // what it reads. There were none on 2026-12-25.
  if (write && have.has('$branch') && tally(db, '$branch')) {
    throw new Error('this store has branches')
  }

  let n = {
    write,
    markers,
    entities: 0,
    versions: 0,
    changes: 0,
    fields: 0,
    spansCleared: 0,
    authorshipRemoved: 0,
    actorsUnnamed: 0,
    trashNaming,
    trashFilled: 0,
    trashStillNaming: 0,
    windows: 0,
    maxMs: 0,
  }
  let gone = (name: string, where: Expr) => {
    let found = tally(db, name, where)
    if (write && found) db.query({ t: 'delete', from: name, where })
    return found
  }

  let refill = (rows: number[]) => {
    let held = db.query(select({
      cols: [col('rowid'), col('entity'), col('body')],
      from: table(TRASH),
      where: among(col('rowid'), array(rows)),
    }))
    let derived = blobRead(vocab)
    for (let row of filled(db, vocab, { derived }, held)) {
      db.query({
        t: 'update',
        table: TRASH,
        set: { body: val(String(row.body)) },
        where: eq(col('rowid'), val(Number(row.rowid))),
      })
    }
  }

  // The writer spans of `content` on these entities, as patches.
  let unspanned = (mine: number[], get: Storage['get']): Bundle[] => {
    if (!have.has('authorship')) return []
    let eids = db.query(select({
      cols: [col('eid')],
      from: table('entity'),
      where: among(
        col('id'),
        select({
          cols: [col('entity')],
          from: table('authorship'),
          where: among(col('entity'), array(mine)),
        }),
      ),
    })).map((r) => String(r.eid))
    let rows = get(eids, ['authorship', 'created', 'updated']) as Bundle[]
    return rows.flatMap((row): Bundle[] => {
      let fields = (row.authorship as { fields?: Fields }).fields ?? {}
      let all = Object.entries(fields)
      let kept = all.filter(([key]) => JSON.parse(key)[0] != 'content')
      if (kept.length == all.length) return []
      let authorship = kept.some(([, spans]) => spans.length)
        ? { fields: Object.fromEntries(kept) }
        : null
      n.spansCleared++
      if (!authorship) n.authorshipRemoved++
      let now = authors({ ...row, authorship: authorship ?? undefined })
      if (authors(row).some((a) => a.by && !now.some((b) => b.by == a.by))) {
        n.actorsUnnamed++
      }
      return [{ entity: { eid: row.entity.eid }, authorship } as Bundle]
    })
  }

  let step = (
    page: number[],
    earlier: string[],
    get: Storage['get'],
  ): Bundle[] => {
    // Saved memories stay whole; a row with two markers is counted once.
    let skip = new Set(
      ['memory', ...earlier].filter((c) => have.has(c)).flatMap((c) =>
        ids(c, 'entity', among(col('entity'), array(page)))
      ),
    )
    let mine = page.filter((id) => !skip.has(id))
    n.entities += mine.length
    note()
    let rows = mine.flatMap((id) => [...named.get(id) ?? []])
    if (write && rows.length) refill(rows)
    n.trashFilled += rows.length
    let of = among(col('entity'), array(mine))
    n.versions += gone('content$versions', and(of, eq(col('$branch'), lit(0))))
    let changes = and(of, among(col('component'), array(words)))
    if (have.has('journal_field')) {
      n.fields += gone(
        'journal_field',
        among(
          col('change'),
          select({
            cols: [col('id')],
            from: table('journal_change'),
            where: changes,
          }),
        ),
      )
    }
    n.changes += gone('journal_change', changes)
    return unspanned(mine, get)
  }

  for (let [i, marker] of markers.entries()) {
    let after = 0
    while (true) {
      let page = db.query(select({
        cols: [col('entity')],
        from: table(marker),
        where: op('>', col('entity'), val(after)),
        order: [col('entity')],
        limit: val(window),
      })).map((r) => Number(r.entity))
      if (!page.length) break
      after = page.at(-1)!
      let began = performance.now()
      if (write) {
        await storage.tx((tx) => {
          let patches = step(page, markers.slice(0, i), tx.get)
          if (patches.length) tx.book!(patches)
        })
      } else step(page, markers.slice(0, i), storage.get)
      let held = performance.now() - began
      n.maxMs = Math.max(n.maxMs, Math.round(held))
      if (++n.windows % 1000 == 0) console.error(JSON.stringify(n))
      // Other writers get the lock for at least as long as this held it.
      if (write) {
        await new Promise((done) => setTimeout(done, Math.max(pause, held)))
      }
    }
  }
  n.trashStillNaming = naming(0).length
  return n
}

if (import.meta.main) {
  let [path, flag] = Deno.args
  if (!path || flag && flag != '--write') {
    throw new Error('usage: <config> [--write]')
  }
  let { compose } = await import('@yaks/cli/host')
  let { dbOf, read } = await import('../packages/cli/config.ts')
  let { open } = await import('@yaks/sqlite/db')
  let config = read(path)
  let db = open(dbOf(config))
  let host = await compose(config, ['graph'], undefined, { db })
  try {
    console.log(
      JSON.stringify(await trim(host, db, { write: flag == '--write' })),
    )
  } finally {
    await host.close()
    db.close()
  }
}
