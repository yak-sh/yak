// The store's half of ./write-log.ts: its kept writes listed, retried and
// dry-run, and its failed effect runs put back to pending. The host lets in
// only the kernel, since a kept write and a run's state are the server's.
import { json, poured, refuse } from '@yaks/api'
import { decoded, replayed, writes } from '@yaks/api/log'
import { settling } from '@yaks/effects/tools'
import type { Bundle, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Driver, WriteLog } from '@yaks/sql'
import { inspect } from '@yaks/sqlite'
import { context, during, peek, record } from '@yaks/trace'
import type { Vocab } from '@yaks/vocab'
import { phases } from './store-physical.ts'

/** What a host lends the doors onto its store's log. */
export type LogHost = {
  graph: () => Graph
  vocab: () => Vocab
  sql: () => Driver
  writes: () => WriteLog
  now: () => number
  /** the store's own `/apply` */
  apply: (request: Request) => Response | Promise<Response>
  /** takes up the writes waiting in the log */
  mend: () => Promise<unknown>
  /** writes rows as the kernel's own */
  trust: (rows: Bundle[]) => unknown
  /** rings the workers for the effects now owed */
  owed: () => void
}

/** The doors onto one store's log. */
export type LogDoors = {
  /** `GET /inspect?seq=`: a held write applied and rolled back, timed */
  dryRun: (request: Request) => Promise<Response>
  /** `/writes`: the kept writes, or one of them retried */
  kept: (request: Request) => Promise<Response>
  /** `POST /effects?of=`: failed runs back to pending */
  effects: (request: Request) => Promise<Response>
}

// A seq that names no write the store holds for review: what can be, and
// where its seq is found (store_writes).
let unheld = (seq: number, done: 'dry-run' | 'retried') =>
  new Refused(
    `write ${seq} is not held for review: only an interrupted, unreviewed ` +
      `or failed write can be ${done}, never an applied one. The list of held writes gives each seq` +
      (done == 'dry-run' ? '; omit seq to inspect the store’s size' : ''),
  )

let asked = (request: Request) => new URL(request.url).searchParams

let seqOf = (request: Request): number | undefined => {
  let seq = Number(asked(request).get('seq'))
  return Number.isSafeInteger(seq) && seq > 0 ? seq : undefined
}

let worn = (bundles: Bundle[]) =>
  bundles.flatMap((b) =>
    Object.keys(b).filter((name) => name != 'entity' && !name.startsWith('$'))
  )

/** The doors onto the log of the store `host` holds. */
export let logDoors = (host: LogHost): LogDoors => {
  // The dry run is one span, begun as the recording starts, and every phase
  // its apply runs is beneath it.
  let rehearsed = (original: Request) => {
    let checked = new URL(original.url)
    checked.searchParams.set('check', '1')
    let graph = host.graph()
    return record(
      graph,
      () =>
        during(
          peek(graph)?.begin({
            kind: 'request',
            name: 'dry run',
            package: 'worker/store',
          }),
          () => host.apply(new Request(checked, original)),
        ),
      { parent: context()?.parent },
    )
  }

  let dryRun = async (request: Request) => {
    let seq = seqOf(request)
    if (!seq) return refuse(new Refused('/inspect needs a positive seq'))
    let row = host.writes().kept(seq)
    if (!row) return refuse(unheld(seq, 'dry-run'))
    let original = replayed(row)
    if (poured(original)) {
      return refuse(new Refused('streaming writes cannot be dry-run'))
    }
    let bundles: Bundle[]
    try {
      bundles = decoded(host.vocab(), original.headers, row.body) as Bundle[]
      if (!Array.isArray(bundles)) throw new Error('not a batch')
    } catch {
      return refuse(new Refused('held write is not a JSON batch'))
    }
    let physical = inspect(host.sql(), 160, worn(bundles))
    let { result: answer, spans } = await rehearsed(original)
    let applied = answer.ok ? (await answer.json() as Bundle[]).length : null
    return Response.json({
      physical,
      dryRun: {
        seq,
        status: answer.status,
        bundles: applied,
        ms: spans[0]?.duration ?? 0,
        phases: phases(spans),
      },
    })
  }

  let kept = async (request: Request) => {
    let seq = seqOf(request)
    if (request.method == 'GET') {
      return Response.json(
        writes(host.writes(), seq, asked(request).get('recent') == '1'),
      )
    }
    if (request.method != 'POST' || !seq) {
      return refuse(new Refused('/writes retry needs a positive seq'))
    }
    if (!host.writes().retry(seq)) return refuse(unheld(seq, 'retried'))
    await host.mend()
    return Response.json({ seq, writes: writes(host.writes(), seq) })
  }

  // Failed effect runs back to pending with a fresh allowance, once their
  // cause is fixed: the write @yaks/effects' own effect_retry applies, then
  // the workers are rung for them.
  let effects = async (request: Request) => {
    let of = asked(request).get('of') ?? ''
    if (request.method != 'POST' || !of) {
      return refuse(new Refused('/effects retry needs of'))
    }
    let bundles = await settling(
      host.graph(),
      host.vocab(),
      'retry',
      of,
      host.now(),
    )
    if (!bundles.length) {
      return refuse(new Refused(`${of} names no failed effect run`))
    }
    await host.trust(bundles)
    host.owed()
    return json({ retried: bundles.length })
  }

  return { dryRun, kept, effects }
}
