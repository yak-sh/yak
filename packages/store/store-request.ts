// The request that reaches a store after its maintenance routes and dormancy
// checks. Start only when the answer needs it; keep writes that cannot land,
// hold draft isolation until the serving release is restored, and account for
// the work against the answer that incurred it.
import { json, refuse } from '@yaks/api'
import { logged } from '@yaks/api/log'
import type { Door } from '@yaks/api/receipts'
import { FILED, refusal } from '@yaks/api/refuse'
import { APP_REWIND } from '@yaks/durable-object/bookmarks'
import { Closed } from '@yaks/durable-object/rewind'
import { type Ceiling, stopped } from '@yaks/durable-object/ceiling'
import { Refused } from '@yaks/graph/errors'
import {
  elapsed,
  hop,
  reported,
  type Tally,
  tallying,
  waited,
} from '@yaks/workerd/hops'
import { headed } from '@yaks/workerd/upgrade'
import { waiting as waitingOn } from '@yaks/workerd/waits'
import { BRANCH, WAKE } from './door.ts'
import type { StoreKind } from './store-words.ts'

/** The active graph and the object hosting it. */
export type StoreRequestHost = {
  refusal: Ceiling['refusal']
  started: () => boolean
  opened: () => boolean
  start: (request: Request) => Promise<void>
  rewound: () => boolean
  borrowing: (request: Request) => Response | null
  listing: (request: Request, wake: boolean) => Promise<Response | null>
  dormant: () => boolean
  missing: (request: Request) => Response
  kind: () => StoreKind
  warm: (request: Request, name: string) => void
  alarm: { path: string; check: (request: Request) => Promise<Response> }
  spanning: (request: Request) => Promise<Response | null>
  takeTally: () => Tally
  now: () => number
  offersRestore: (name: string) => boolean
  enter: (draft: boolean) => Promise<() => void>
  log: Pick<Door, 'write' | 'settle'>
  syncs: () => boolean
  confirm: <T>(work: () => T | Promise<T>) => Promise<T>
  durable: () => Promise<void>
  ready: (request: Request) => Promise<Response | null>
  serve: (request: Request, notice: number | null) => Promise<Response>
  restoreRelease: (release: string) => Promise<void>
  owed: () => void
  used: () => void
  profile: () => {
    run: <T>(kind: string, run: () => T) => T
    flush: () => void
  } | null
  routeKind: (request: Request) => string
}

type Incoming = {
  path: string
  kernel: boolean
  waking: boolean
  woke: number
  name: string | null
  listing: boolean
  notice: number | null
}

/** Answer a request after the host has checked that its store is awake. */
export let storeRequest = (
  host: StoreRequestHost,
): (request: Request, incoming: Incoming) => Promise<Response> =>
async (request, { path, kernel, waking, woke, name, listing, notice }) => {
  // Answer stopped reads at once, but authorize and keep people's writes
  // for the window's end. A branch write must not enter the main log.
  let writing = logged(request) && !request.headers.has(BRANCH)
  let stop = host.refusal(writing)
  if (stop && writing && !host.started()) {
    try {
      await host.start(request)
    } catch (e) {
      if (!stopped(e)) throw e
    }
  }
  if (stop && (!writing || !host.started() || !host.opened())) {
    return refuse(stop)
  }
  if (
    waking && !stop && !host.rewound() && path == '/uses' &&
    request.method == 'GET'
  ) {
    let borrowing = host.borrowing(request)
    if (borrowing) return borrowing
  }
  let probe: Tally = new Map()
  if (listing && !stop) {
    let plain = await tallying(
      probe,
      () => host.listing(request, path == WAKE),
    )
    if (plain) return countedAnswer(plain, probe)
    if (host.dormant()) return host.missing(request)
  }
  if (
    kernel && path == WAKE && request.method == 'GET' && name &&
    host.kind() == 'app'
  ) {
    host.warm(request, name)
    return new Response(null, { status: 204 })
  }
  if (kernel && path == host.alarm.path && request.method == 'POST') {
    return stop ? refuse(stop) : await host.alarm.check(request)
  }
  if (!stop) {
    try {
      await waitingOn('start', () => host.start(request))
    } catch (error) {
      if (!(error instanceof Closed)) throw error
      // Expected, so marked as told: no caller files it as a failure.
      return Response.json(refusal(error), {
        status: error.status,
        headers: {
          [FILED]: '1',
          'cache-control': 'no-store',
          'retry-after': String(error.retry.after / 1000),
        },
      })
    }
  }
  let across = stop ? null : await host.spanning(request)
  if (across) return across
  let tally = host.takeTally()
  for (let [name, value] of probe) hop(name, value, tally)
  waited(tally, waking, woke, host.now())
  let run = () =>
    tallying(tally, async () => {
      let base = request.headers.get('x-yak-base-release')
      let restore = kernel && (path == APP_REWIND || path == '/restore') &&
        request.method == 'POST' &&
        !!name &&
        (host.kind() == 'directory' || host.offersRestore(name))
      let leave: (() => void) | undefined
      let answer: Response
      try {
        leave = await elapsed(
          'draft_wait',
          () => host.enter(base != null || restore),
        )
        if (writing) {
          answer = await elapsed(
            'apply_wait',
            () => host.log.write(request),
          )
          // The runtime already holds the directory's response for SQLite.
          // Measure that wait here so it shows beside the apply and vault.
          if (
            path == '/apply' && answer.ok && host.kind() == 'directory' &&
            host.syncs()
          ) {
            await host.confirm(() =>
              elapsed('apply_confirm_wait', host.durable)
            )
          }
        } else {
          let no = await elapsed('ready_wait', () => host.ready(request))
          if (no) answer = no
          else {
            // Writes kept during an outage land before a read is answered.
            // Recovery must be reachable even when a pending write cannot
            // finish: inspecting it is how a caller learns what to fix.
            if (
              !['/writes', '/inspect'].includes(new URL(request.url).pathname)
            ) {
              await elapsed(
                'settle_wait',
                async () => await host.log.settle(),
              )
            }
            answer = await elapsed(
              'serve_wait',
              () => host.serve(request, notice),
            )
          }
        }
      } finally {
        try {
          if (base != null) {
            await host.restoreRelease(base)
          }
        } finally {
          host.profile()?.flush()
          leave?.()
          // The rows put back may owe runs.
          if (restore && !host.rewound()) host.owed()
        }
      }
      if (
        (answer.ok || answer.status == 101) &&
        ['/query', '/apply', '/call', '/storage', '/ws'].includes(path) &&
        (request.headers.has('x-yak-person') ||
          request.headers.has('x-yak-via'))
      ) {
        host.used()
      }
      return countedAnswer(answer, tally)
    })
  try {
    let profile = host.profile()
    return await (profile ? profile.run(host.routeKind(request), run) : run())
  } catch (error) {
    if (error instanceof Refused) {
      return (error as Refused & { status?: number }).status == 503
        ? json({ error: error.name, message: error.message }, 503)
        : refuse(error)
    }
    if (error instanceof Error && error.name == 'Refused') {
      return refuse(new Refused(error.message))
    }
    // The invocation that passed a window meets the ceiling mid-way: a
    // read answers as a stopped one does.
    if (stopped(error)) return refuse(error)
    throw error
  }
}
let countedAnswer = (answer: Response, tally: Tally): Response => {
  let headers = new Headers(answer.headers)
  for (let [name, value] of Object.entries(reported(tally))) {
    headers.set(name, value)
  }
  return headed(answer, headers)
}
