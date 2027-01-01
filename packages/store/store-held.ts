// A request as its store holds it: what the answer still waits on once it is
// made, and how long the store had it, said in the answer's headers so the
// caller can take that from its round trip. The host lends its clock, its
// fences and what serves the request.
import { json } from '@yaks/api'
import { FILED } from '@yaks/api/headers'
import { EPOCH } from '@yaks/api/read-batches'
import { mending } from '@yaks/durable-object/directory-protocol'
import { lateness } from '@yaks/durable-object/held'
import { filed } from '@yaks/workerd/defects'
import { HELD, LOWER, WAITS } from '@yaks/workerd/hops'
import { headed } from '@yaks/workerd/upgrade'
import { waiting } from '@yaks/workerd/waits'
import { skewed } from '@yaks/workerd/worker-version'
import { SENT, WAKE, WARM } from './door.ts'

/** What a store lends its confirmations. */
export type ConfirmationsHost = {
  now: () => number
  /** the work running now */
  doing: () => object | undefined
  /** the storage's word that what was written is durable */
  sync: () => Promise<void> | undefined
}

export type Confirmations = {
  /** runs a wait for a confirmation the runtime owes, which a report of a held
   * request leaves out: the object is free meanwhile */
  confirming: <T>(work: () => T | Promise<T>) => Promise<T>
  /** how long a piece of work spent so, in ms */
  waited: (doing: object) => number | undefined
  /** waits until what this object wrote is durable */
  durable: () => Promise<void>
  /** whether the storage is confirming a write now: the runtime holds the
   * object's answers meanwhile */
  syncing: () => boolean
  /** how long ago a write here was last unconfirmed: 0 while one is */
  unsynced: () => number
  /** how long of a window the storage was confirming a write, in ms */
  syncedIn: (from: number, to: number) => number
}

// How many of the storage's latest confirmations are kept.
let KEEP = 32

/** The confirmations one incarnation waits on. */
export let confirmations = (host: ConfirmationsHost): Confirmations => {
  let spent = new WeakMap<object, number>()
  let synced = -Infinity
  // The confirmations under way, numbered as they began. One that lands
  // proves every write before it, so it closes the ones that began earlier: a
  // request canceled while it waits never comes back to close its own, and
  // left open it would call every later wait the storage's.
  let began = 0, open = new Set<number>()
  // When the storage was confirming, confirmations that overlap as one.
  let syncs: { at: number; end?: number }[] = []
  return {
    confirming: async (work) => {
      let at = host.now(), doing = host.doing()
      try {
        return await work()
      } finally {
        if (doing) spent.set(doing, (spent.get(doing) ?? 0) + host.now() - at)
      }
    },
    waited: (doing) => spent.get(doing),
    durable: async () => {
      let nth = began++
      if (!open.size && syncs.push({ at: host.now() }) > KEEP) syncs.shift()
      open.add(nth)
      try {
        await host.sync()
      } finally {
        synced = host.now()
        for (let one of open) if (one <= nth) open.delete(one)
        if (!open.size) syncs.at(-1)!.end ??= synced
      }
    },
    syncing: () => open.size > 0,
    unsynced: () => open.size ? 0 : host.now() - synced,
    syncedIn: (from, to) =>
      syncs.reduce(
        (sum, { at, end = to }) =>
          sum + Math.max(0, Math.min(to, end) - Math.max(from, at)),
        0,
      ),
  }
}

/** What a store lends the requests it holds. */
export type StoreHeldHost = {
  now: () => number
  /** when this incarnation began */
  born: () => number
  confirms: Pick<Confirmations, 'confirming' | 'syncing' | 'unsynced'>
  /** watches begun as a request is taken; each answers what ends it */
  watches: ((request: Request) => (() => void) | undefined)[]
  serve: (request: Request) => Promise<Response>
  /** follows a request's writes in the store's eid filter; `remake` lets it
   * arrange the filter's first publication */
  eids: (wrote: boolean, remake: boolean) => Promise<void>
  /** whether this store is the directory, answering beside a serving copy */
  copied: () => boolean
  /** whether that copy holds a revision, the committed one where none is
   * named; `wrote` waits longer, for an answer no copy can stand in for */
  confirmed: (
    revision: string | null,
    wrote: boolean,
  ) => boolean | Promise<boolean>
  committed: () => number
  /** waits for the fences its writes raised to come down */
  lowered: () => unknown
  /** a request's name among the store's known doors */
  routeKind: (request: Request) => string
  /** the deploy this object runs */
  version: () => Parameters<typeof skewed>[1]
}

/** Answers one request, held until what it answers is confirmed. */
export let storeHeld = (
  host: StoreHeldHost,
): (request: Request) => Promise<Response> =>
async (request) => {
  let ends = host.watches.map((watch) => watch(request))
  let taken = host.now(), since = host.confirms.unsynced()
  // The wait from this request's send to its being taken, once this object had
  // started: its input gate's queue and the way there. The caller takes it as
  // `gate` in HELD.
  let queued = lateness(
    Number(request.headers.get(SENT) ?? NaN),
    host.born(),
    taken,
  ).late
  try {
    let answer = await host.serve(request)
    let path = new URL(request.url).pathname
    let lowering = host.now()
    // A read or write can arrange the filter's first publication, and any
    // write that withdraws one leaves a rebuild on the alarm. A wake or a warm
    // writes nothing for the filter to follow, and the next read or write
    // tells the directory what it would. So neither queues behind the filter's
    // call to the directory, which after a deploy can wait on a directory
    // still starting (bug 955a0e44).
    if (path != WAKE && path != WARM) {
      await waiting('eid filter', () =>
        host.eids(
          !reads(request),
          path == '/query' || path == '/apply',
        ))
    }
    if (host.copied()) {
      if (
        answer.status < 500 && !mending(request, new URL(request.url)) &&
        !await host.confirms.confirming(() =>
          host.confirmed(
            answer.headers.get(EPOCH),
            !reads(request) && path != '/query',
          )
        )
      ) return unconfirmed(host, request, answer)
    } else {
      await waiting(
        'fence lowered',
        () => host.confirms.confirming(() => host.lowered()),
      )
    }
    // The copy's confirmation, named to the caller: bounded by LOWERED, the
    // same 2 s as a tool's budget, so a copy stall otherwise shows only as
    // directory_wait (bugs bdf40021 and c02ee7b4, T-7986).
    answer = withWait(answer, LOWER, host.now() - lowering)
    answer = await unskewed(host, request, answer)
    // How long this object held the request, and whether a write was
    // unconfirmed as it was taken or as it is answered.
    let headers = new Headers(answer.headers)
    headers.set(
      HELD,
      `${host.now() - taken},${host.confirms.syncing() ? 0 : since},${queued}`,
    )
    return headed(answer, headers)
  } finally {
    for (let end of ends) end?.()
  }
}

let reads = (request: Request) =>
  request.method == 'GET' || request.method == 'HEAD'

// The write receipt is already stored. Send a transport failure, so clients
// keep the write pending instead of treating it as a refusal or sending a
// different mutation.
let unconfirmed = (
  host: StoreHeldHost,
  request: Request,
  answer: Response,
): Response => {
  void answer.body?.cancel()
  let occurrence = filed(
    new Error('The directory copy did not confirm the revision'),
    {
      request: 'directory serving fence',
      route: host.routeKind(request),
      method: request.method,
      revision: answer.headers.get(EPOCH) ?? String(host.committed()),
    },
  )
  return new Response(
    reads(request)
      ? 'The directory is taking longer than usual. Try again shortly.'
      : 'The Store has not confirmed the write. Check its state before trying again.',
    {
      status: 504,
      headers: {
        'cache-control': 'no-store',
        ...occurrence ? { [FILED]: '1' } : {},
      },
    },
  )
}

// A wait an answer made after its headers were counted, added to them.
let withWait = (answer: Response, name: string, ms: number): Response => {
  if (ms <= 0) return answer
  let headers = new Headers(answer.headers)
  let said = headers.get(WAITS)
  headers.set(WAITS, `${said ? `${said},` : ''}${name}=${ms}`)
  return headed(answer, headers)
}

// The answer, unless it refuses a caller on a later deploy than this object
// runs: then a failure the caller's door sends again until newer code answers.
let unskewed = async (
  host: StoreHeldHost,
  request: Request,
  answer: Response,
): Promise<Response> => {
  let e = await skewed(request.headers, host.version(), answer)
  if (!e) return answer
  let { name, message, retryable, running, caller, refusal } = e
  return json(
    { error: name, message, retryable, running, caller, refusal },
    503,
  )
}
