// Where a request's time went, as a header anyone can read: one stopwatch per
// request, each stage named, emitted as `Server-Timing` — the standard the
// browser's own network panel already knows how to draw. Serving an app's
// file is a chain of round trips (the directory, the app's own worker, the
// bytes), each of them to a service whose home may be an ocean away, and
// until this existed the only thing anyone could see was the second the whole
// chain took. A stage that grew is now visible in a curl.
//
// The clock is `Date.now()` unless a caller hands the stopwatch its own, and
// in a Worker it advances only when I/O completes — so a mark measures
// waiting and reads zero for pure compute. That is exactly the thing being
// measured here; a stage that is slow because of CPU belongs in a profile, not
// a header.
//
// Three entries carry a count in `dur` rather than milliseconds: `hops`, the
// round trips this request made to a store (door.ts), `stmts`, the statements
// those stores ran, and `r2`, the operations
// it made against the bucket (@yaks/platform/bucket `counted`). Server-Timing has no unit
// but time, and a count is worth more than the field's tidiness: a duration
// cannot tell one slow wait from forty fast ones, and forty fast ones is the
// bug we keep writing. `hops;dur=7` is an N+1 read straight off a curl.
//
// `wake` is milliseconds again, and appears only when a store this request
// reached had not yet started (graph.ts `#fetch`): what those stores waited
// for while starting. Their compute is not in it, since a store's clock moves
// only across I/O; the difference is in the stage that called them.
//
// Every `<name>_wait` is milliseconds spent waiting on one kind of service,
// summed over the request wherever it waited (hops.ts `elapsed`), a store's
// own waits included: `directory_wait` and `store_wait` at the door onto a
// store (door.ts), `operator_wait` at the door onto a space's Operator
// (build-door.ts `builderOf`), `copy_wait` on the serving copy (directory-copy.ts),
// `r2_wait` on the bucket, `analytics_wait` on Cloudflare's SQL API for visit
// counts (@yaks/visits), `oauth_wait` on the OAuth provider's grants and clients
// (identity.ts `grants`), `vault_wait` on the vault's database and
// `vault_lock_wait` for a key's lease in it (vault.ts), `apply_effects_wait`
// on a write's effects, which its answer waits on (graph.ts `effectsTimed`),
// `tracker_wait` on a space's tracker (@yaks/tracker/space-tracker), `machine_wait` on a
// person's machine through their space's tunnel (tunnel.ts `machine`),
// `sandbox_wait` on a linked machine's container (@yaks/sandbox/workbench
// `machineSandbox`),
// `catalog_wait` on the integration catalog a place's cache keeps
// (@yaks/connections/connection-catalog `keptCatalog`).
//
// Every `at_<stage>` is when, in ms from the request's start, it first
// reached that stage (hops.ts `reached`): the waits overlap, and these say
// which one the request stood on.
//
// Every `<stage>_from` and `<stage>_to` is when, in ms from the clock's start,
// a timed stage's first run began and ended: what ran beside what, and which
// one the request waited on.
//
// Every `<stage>_rows` is a count again: the rows stores read while a timed
// stage ran (`time`), when it read any. Stages that run at once each count
// the other's rows. `<stage>_heaviest` is the most rows one statement read
// then, when one read 512 or more, and its `desc` that statement's shape
// (hops.ts `heavy`). `heaviest` alone is the same for the whole request.
import {
  counts,
  heaviest,
  heavyCount,
  printable,
  type Tally,
  tallying,
} from './hops.ts'
import { headed } from './upgrade.ts'

export type Clock = {
  measure: <T>(name: string, work: () => T) => T
  sum: (name: string) => <T>(work: () => Promise<T>) => Promise<T>
  time: <T>(
    name: string,
    work: () => Promise<T>,
    said?: (out: T) => string | null,
  ) => Promise<T>
  include: (header: string | null) => void
  since: () => (name: string) => number
  counting: <T>(work: () => T) => T
  stages: () => string
  header: (prefix?: string) => string
}

export let clock = (now: () => number = Date.now): Clock => {
  let marks: string[] = []
  let sums = new Map<string, number>()
  let tally: Tally = new Map()
  let born = now()
  // The stages timed so far, whose first span is said once (`time`).
  let spanned = new Set<string>()
  let mark = (name: string, ms: number, desc?: string | null) =>
    marks.push(`${name};dur=${ms}${desc ? `;desc=${desc}` : ''}`)
  let span = (name: string, at: number, desc?: string | null) => {
    let end = now()
    mark(name, end - at, desc)
    if (!spanned.has(name)) {
      spanned.add(name)
      mark(`${name}_from`, at - born)
      mark(`${name}_to`, end - born)
    }
  }
  let stages = () => [
    ...marks,
    ...[...sums].map(([name, ms]) => `${name};dur=${ms}`),
  ]
  return {
    measure: <T>(name: string, work: () => T): T => {
      let at = now()
      try {
        return work()
      } finally {
        span(name, at)
      }
    },
    // One stage that happens many times — a put per file — summed under one
    // name, so a twenty-file write reads as one `put` and not twenty.
    sum: (name: string) => async <T>(work: () => Promise<T>): Promise<T> => {
      let at = now()
      try {
        return await work()
      } finally {
        sums.set(name, (sums.get(name) ?? 0) + now() - at)
      }
    },
    // One stage: whatever it answers is answered on, and the time it took is
    // recorded either way — a stage that threw is the one worth seeing.
    //
    // `said` is for a stage whose duration is only half the story: serving a
    // file is fast or slow because Cloudflare's cache hit or missed
    // (@yaks/workerd/cache `hit`), and `Cf-Cache-Status` is the word for
    // which. It rides the same Server-Timing entry as `desc`, which is where
    // the standard puts it, so reading a request still means reading one
    // header.
    time: async <T>(
      name: string,
      work: () => Promise<T>,
      said?: (out: T) => string | null,
    ): Promise<T> => {
      let at = now()
      let rows = tally.get('rows') ?? 0
      let heard = heavyCount(tally)
      let out
      try {
        return out = await work()
      } finally {
        span(name, at, out === undefined ? null : said?.(out))
        let read = (tally.get('rows') ?? 0) - rows
        if (read) mark(`${name}_rows`, read)
        let most = heaviest(tally, heard)
        if (most) mark(`${name}_heaviest`, most[0], `"${printable(most[1])}"`)
      }
    },
    // Timings from a trusted internal service, already named for that service.
    // Keep its native-runtime CPU durations, not the Worker's I/O-only clock.
    include: (header: string | null) => {
      if (header) marks.push(header)
    },
    // A stage that is not one call: `since()` hands back the marker.
    since: () => {
      let at = now()
      return (name: string) => mark(name, now() - at)
    },
    // The request's round trips, counted wherever they are made rather than
    // threaded down to them (hops.ts): run the whole request in here and
    // everything it awaits lands on this clock's tally.
    counting: <T>(work: () => T) => tallying(tally, work),
    stages: () => stages().join(', '),
    header: (prefix = '') => {
      let { hops, r2 } = counts(tally)
      let most = heaviest(tally)
      return [
        ...stages(),
        `hops;dur=${hops}`,
        `stmts;dur=${tally.get('stmts') ?? 0}`,
        ...(tally.has('rows') ? [`rows;dur=${tally.get('rows')}`] : []),
        ...most ? [`heaviest;dur=${most[0]};desc="${printable(most[1])}"`] : [],
        ...(tally.has('wake') ? [`wake;dur=${tally.get('wake')}`] : []),
        ...[...tally].filter(([name]) =>
          name.endsWith('_wait') || name.startsWith('at_')
        ).map(([name, ms]) => `${name};dur=${ms}`),
        `r2;dur=${r2}`,
        `total;dur=${now() - born}`,
      ].map((mark) => mark.replace(/(^|, )(\w+);/g, `$1${prefix}$2;`)).join(
        ', ',
      )
    },
  }
}

// The header onto a response. A 101 carries the runtime's own socket: the
// runtime's Response takes it over (`webSocket`), as the router's own
// headers do (kernel.ts `handler`), and one with no socket to hand over is
// left untouched — the same rule apps.ts `reporting` reads.
export let timed = (res: Response, c: Clock, prefix = ''): Response => {
  let headers = new Headers(res.headers)
  headers.set('server-timing', c.header(prefix))
  return headed(res, headers)
}
