import { after } from '@yaks/fp'
import {
  type Access,
  type Bundle,
  type Comp,
  composed,
  derivedEid,
  type Eid,
  type ReadTx,
} from '@yaks/graph'
import { absent, and, type Clause, count, eq, or, present } from '@yaks/query'
import type { Handler } from './registry.ts'

/** Query-driven work split by a domain key. Every part commits in one write. */
export type BulkPlan<T> = {
  /** The effect that handles a job. */
  name: string
  target: string
  retired?: string
  source: (target: T) => Clause
  /** Source components to load, by default the whole entity. */
  components?: string[]
  /** One job per distinct key returned, stable across retries. */
  parts: (rows: Bundle[], target: T) => Iterable<string>
  /** Leave an output alone if it already carries any of these components. */
  skip: string[]
  /** Map the current selection to patches with stable output identities. */
  plan: (
    rows: Bundle[],
    target: T,
    part: string,
    tx: ReadTx,
  ) => Bundle[] | Promise<Bundle[]>
}

/** The pooled handlers for one bulk operation and its progress query. */
export type Bulk = {
  /** Run when a target appears or returns. */
  start: Handler
  /** Run on creation of a bulk_job for this handler. */
  fill: Handler
  /** Count the selected bulk outputs and those carrying a completion mark. */
  progress: (
    g: Pick<Access, 'rows'>,
    filter: Clause,
    done: string,
  ) => Promise<{ done: number; total: number }>
}

type Job = { name?: string; target: Eid; part: string }

let progress = (name: string): Bulk['progress'] => async (g, filter, done) => {
  let handler = 'bulk_output.job.bulk_job.name'
  // Jobs predating named bulk operations have only their target and part.
  let scope = or(eq(handler, name), absent(handler))
  let size = async (...extra: Clause[]) => {
    let rows = await g.rows(
      and(present('bulk_output'), scope, filter, ...extra, count()),
    )
    return Number(rows[0]?.n ?? 0)
  }
  return { done: await size(present(done)), total: await size() }
}

let missing = (tx: ReadTx, job: Eid, patches: Bundle[], skip: string[]) => {
  let rows = composed(patches)
  return after(tx.get(rows.map((b) => b.entity.eid), skip), (held) => {
    let known = new Set(
      held.filter((b) => skip.some((c) => b[c])).map((b) => b.entity.eid),
    )
    return rows.filter((b) => !known.has(b.entity.eid)).map((b) => ({
      ...b,
      bulk_output: { job },
    }))
  })
}

/** Schedule one job per part. Re-read the selection and existing work inside
 * the transaction that marks the job planned, so a retry cannot take ownership
 * of work a concurrent writer has already scheduled. */
export let bulk = <T extends Comp = Comp>(
  { name, target, retired, source, components, parts, plan, skip }: BulkPlan<T>,
): Bulk => {
  let names = retired ? [target, retired] : [target]
  let select = (
    tx: ReadTx,
    eid: Eid,
    make: (rows: Bundle[], value: T) => Bundle[] | Promise<Bundle[]>,
  ) =>
    after(tx.get([eid], names), ([row]) => {
      if (!row?.[target] || retired && row[retired]) return []
      let value = row[target] as T
      return after(
        tx.read(and(source(value)), { unordered: true }, components),
        (rows) => rows.length ? make(rows, value) : [],
      )
    })

  let start: Handler = async ({ entity, run }, tx, write) => {
    if (!run) throw Error('bulk needs a durable effect pool')
    let jobs = await select(
      tx,
      entity.eid,
      (rows, value) =>
        [...new Set(parts(rows, value))].map((part) => ({
          entity: { eid: derivedEid(JSON.stringify([run, part])) },
          bulk_job: { name, target: entity.eid, part },
        })),
    )
    if (jobs.length) await write(jobs)
  }

  let outputs = (tx: ReadTx, eid: Eid, job: Job) =>
    select(
      tx,
      job.target,
      (rows, value) =>
        after(
          plan(rows, value, job.part, tx),
          (patches) => missing(tx, eid, patches, skip),
        ),
    )

  let fill: Handler = ({ entity }, _tx, write) =>
    write(
      [{ entity, bulk_planned: {} }],
      (tx) =>
        after(tx.get([entity.eid], ['bulk_job', 'bulk_planned']), ([row]) => {
          let job = row?.bulk_job as Job | undefined
          if (
            !job || row.bulk_planned || job.name && job.name != name
          ) return []
          return outputs(tx, entity.eid, job)
        }),
    )
  return { start, fill, progress: progress(name) }
}
