/** Cut over a stopped SQLite source, one atomic group at a time. */
import { isNotFound, statSync } from '@yaks/file/io'
import { type Bundle, derivedEid, type Graph, token } from '@yaks/graph'
import {
  by,
  catalogue,
  col,
  type Driver,
  gt,
  lit,
  type Param,
  type Row,
  scan,
  select,
  table,
  tally,
  val,
} from '@yaks/sql'
import { open } from './read-db.ts'

export { importDoc } from './vocab.ts'

/** A fixed snapshot. Use rows for indexed lookups and group to read an
 * unindexed child table into memory once, grouped by its parent key. */
export type Source = {
  has: (name: string) => boolean
  rows: (name: string, match?: Record<string, Param>) => Row[]
  group: (name: string, column: string, value: unknown) => Row[]
}

let source = (db: Driver): Source => {
  let names = new Set(catalogue(db).map((o) => o.name))
  let indexes = new Map<string, Map<unknown, Row[]>>()
  return {
    has: (name) => names.has(name),
    rows: (name, match) => scan(db, name, match && by(match)),
    group: (name, column, value) => {
      let key = JSON.stringify([name, column])
      let index = indexes.get(key)
      if (!index) {
        index = Map.groupBy(scan(db, name), (row) => row[column])
        indexes.set(key, index)
      }
      return index.get(value) ?? []
    },
  }
}

/** The source file must stay unchanged across restarts. The parent table's
 * key supplies a unique, non-null order. Mappers return trusted graph patches
 * so source stamps can travel with the data via $at. */
export type GroupImport = {
  /** Stable name reserved for this import. Its derived eid holds the checkpoint. */
  name: string
  table: string
  key: string
  /** Additional tables to count on the completion record. */
  count?: string[]
  /** Shared data that must be in place before the first group. */
  before?: (source: Source) => Bundle[]
  map: (source: Source, parent: Row) => Bundle[]
}

/** A missing file or table is a fresh installation. A completed import no
 * longer checks the file. Load importDoc with the destination vocabulary. */
export let importGroups = async (
  graph: Graph,
  path: string,
  plan: GroupImport,
): Promise<void> => {
  if (path == ':memory:') return
  let entity = { eid: derivedEid(plan.name) }
  // A prior importer may already have left its own completion record at
  // this dedicated identity. Only an unfinished checkpoint resumes.
  let [held] = await graph.get([entity.eid])
  if (held && !held.import_progress) return
  try {
    statSync(path)
  } catch (error) {
    if (isNotFound(error) && !held) return
    throw error
  }
  let db = open(path)
  try {
    db.query({ t: 'begin' })
    let data = source(db)
    if (!held && !data.has(plan.table)) return
    let prior = held?.import_progress as { groups: number } | undefined
    let groups = prior?.groups ?? 0
    let checkpoint = (batch: Bundle[], next: number) =>
      graph.apply([...batch, {
        entity,
        import_progress: { source: plan.name, groups: next },
        $was: next == 0
          ? { entity: { eid: null } }
          : { import_progress: { groups: token(groups) } },
      }], { trusted: true })
    if (!held) await checkpoint(plan.before?.(data) ?? [], 0)
    // Seek past committed groups once. Read only one parent and its payloads
    // at a time even when the parent table itself holds large blobs.
    let key = col(plan.key)
    let after: Param | undefined
    while (true) {
      let [row] = db.query(select({
        from: table(plan.table),
        order: [key],
        limit: lit(1),
        offset: after === undefined ? val(groups) : undefined,
        where: after === undefined ? undefined : gt(key, val(after)),
      }))
      if (!row) break
      after = row[plan.key] as Param
      await checkpoint(plan.map(data, row), groups + 1)
      groups++
    }
    let counts = Object.fromEntries(
      [plan.table, ...plan.count ?? []].map((name) => [name, tally(db, name)]),
    )
    if (counts[plan.table] != groups) {
      throw new Error(
        `Imported ${groups} of ${
          counts[plan.table]
        } ${plan.table} rows. Check the source and its unique key ${plan.key}.`,
      )
    }
    await graph.apply([{
      entity,
      import_progress: null,
      imported: { source: plan.name, counts },
      $was: { import_progress: { groups: token(groups) } },
    }], { trusted: true })
  } finally {
    db.close()
  }
}
