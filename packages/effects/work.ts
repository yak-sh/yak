// The worker's side: declared effects' handlers, run by a process that opens
// no graph. It claims runs through a store's door (./door.ts), and a handler
// is called as the pool calls it. What it writes is collected and lands with
// the run's answer, in one apply, so a run answered late writes nothing at
// all. What must be on record before the handler reaches outside, or is read
// back by it, is landed first (`Attempt.land`).
import type {
  Access,
  ApplyOpts,
  Bundle,
  Eid,
  ReadOpts,
  ReadTx,
} from '@yaks/graph'
import { anySignal, backoff, type Clock, system } from '@yaks/fp'
import { Refused, Stale } from '@yaks/graph/errors'
import { and, eq, every, list, stringify as text, want } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { decode, stringify } from '@yaks/vocab/wire'
import {
  type Answer,
  type Claimed,
  type Door,
  dormant,
  type Landing,
  lapsed,
  PATHS,
  type Scoped,
} from './door.ts'
import { perform, retryOf } from './perform.ts'
import { foremost } from './ready.ts'
import type { Attempt } from './pool.ts'
import type { Handlers, Rank, Report } from './registry.ts'
import { eventOf, said } from './run.ts'
import type { Write } from './write.ts'

/** A store as a worker reaches it: its door, its committed rows, and what a
 * lease is read and written through. */
export type Remote =
  & Door
  & { tx: ReadTx }
  & Pick<Access, 'read' | 'rows' | 'book'>

/** A door's answer, or what it refused, thrown as the error it was there. */
export let answered = async (response: Response): Promise<unknown> => {
  if (response.ok) return response.json()
  let body = await response.text()
  let told: Record<string, unknown> = {}
  try {
    told = JSON.parse(body) ?? {}
  } catch { /* not a refusal's JSON: said as it came */ }
  let { error, message, ...rest } = told
  if (error == 'Stale') {
    throw new Stale(
      String(rest.eid),
      String(rest.comp),
      String(rest.prop),
      rest.current,
    )
  }
  // A handler tells a refusal of its writes from a fault by its class.
  if (error == 'Refused') {
    let { summary: _, ...at } = rest
    throw Object.assign(new Refused(String(message ?? body)), at, {
      status: response.status,
    })
  }
  throw Object.assign(new Error(String(message ?? body)), rest, {
    name: String(error ?? 'Error'),
    status: response.status,
  })
}

/** What of a read's options the store must be told, beside the eids and the
 * moment every read may name; none where nothing is. `keyed` is told, since
 * the store may queue its reads and a claim waits for these. An abort, an
 * activity parent and `first` are this process's own. */
export let scope = (opts: ReadOpts = {}): ReadOpts | undefined => {
  let {
    signal: _signal,
    parent: _parent,
    first: _first,
    ...said
  } = opts
  if (said.branch != null) {
    throw new Error("a store's door reads no branch: ask the branch's own")
  }
  let named = Object.entries(said).filter(([, v]) => v !== undefined)
  return named.some(([k]) => k != 'eids' && k != 'now')
    ? Object.fromEntries(named)
    : undefined
}

/** A write's options as they cross to its store. A callback cannot, so one is
 * refused rather than dropped: `below` says as data what `when` checks. */
export let landing = (opts: ApplyOpts = {}): Landing => {
  let { when, expand, deferEffects, branch, parent: _, ...how } = opts
  if (when || expand || deferEffects) {
    throw new Error("a write over a store's door carries no callback")
  }
  if (branch != null) {
    throw new Error("a store's door writes no branch: ask the branch's own")
  }
  return { ...how, trusted: !!how.trusted }
}

/** A store reached over HTTP. `go` carries a request to it with whatever makes
 * the store trust this worker, and `query` is where that reads committed rows
 * whole (default `/query`). `vocab` decodes binary properties. */
export let remote = (
  go: (path: string, init?: RequestInit) => Promise<Response>,
  opts: { query?: string; vocab?: Pick<Vocab, 'def'> } = {},
): Remote => {
  let rows = <T>(found: T): T => opts.vocab ? decode(opts.vocab, found) : found
  let post = async <T>(path: string, body: unknown): Promise<T> =>
    await answered(
      await go(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: stringify(body),
      }),
    ) as T
  let ask = async (q: string): Promise<Bundle[]> => {
    let path = opts.query ?? '/query'
    let by = path.includes('?') ? '&' : '?'
    let found = await go(`${path}${by}q=${encodeURIComponent(q)}`)
    return rows(await answered(found) as Bundle[])
  }
  let scoped = async (asked: Scoped) =>
    rows(await post<Bundle[]>(PATHS.scoped, asked))
  let line = (q: unknown) => typeof q == 'string' ? q : text(q as never)
  let among = (eids: readonly Eid[]) => eq('entity.eid', list(...eids))
  return {
    claim: async (asked) =>
      (await post<Claimed[]>(
        asked.park ? PATHS.park : PATHS.claim,
        asked,
      )).map((c) => ({
        ...c,
        ...c.target ? { target: rows([c.target])[0] } : {},
      })),
    renew: (run, token, progressed) =>
      post(PATHS.renew, { run, token, progressed }),
    // A store on older code would drop the options, so a write that has any
    // goes to a path only a store that keeps them serves.
    land: async (run, token, bundles, opts) => {
      if (!opts) {
        return rows(await post<Bundle[]>(PATHS.land, { run, token, bundles }))
      }
      let { receipt, ...how } = opts
      return rows(
        await post<Bundle[]>(PATHS.write, {
          run,
          token,
          bundles,
          how,
          say: !!receipt,
        }),
      )
    },
    answer: (run, token, answer) => post(PATHS.answer, { run, token, answer }),
    read: ((q, o) =>
      scoped({
        verb: 'read',
        q: line(q),
        opts: scope(o) ?? { eids: o?.eids, now: o?.now },
      })) as Access['read'],
    rows: ((q, o) => {
      let { eids, now } = o ?? {}
      let opts = scope(o) ?? (eids || now != null ? { eids, now } : undefined)
      return opts
        ? post(PATHS.scoped, { verb: 'rows', q: line(q), opts })
        : post(PATHS.rows, { q: line(q) })
    }) as Access['rows'],
    book: (bundles) => post(PATHS.book, { bundles }),
    tx: {
      read: (async (q, o, comps) => {
        if (o?.eids && !o.eids.length) return []
        let opts = scope(o)
        if (opts) {
          return await scoped({ verb: 'tx.read', q: line(q), comps, opts })
        }
        return rows(
          await post<Bundle[]>(PATHS.read, {
            q: line(q),
            eids: o?.eids,
            now: o?.now,
            comps,
          }),
        )
      }) as ReadTx['read'],
      get: async (eids, comps, o) => {
        // An empty eid names no row, as in a graph's own `get`.
        let named = eids.filter(Boolean)
        if (!named.length) return []
        let opts = scope(o)
        return opts
          ? await scoped({ verb: 'tx.get', eids: named, comps, opts })
          : await ask(
            text(and(among(named), ...comps ? comps.map(want) : [every()])),
          )
      },
      bindings: (...asked) => post(PATHS.bindings, asked),
    },
  }
}

/** Tell the store at `go` that this worker holds all it can, so it looks at
 * once for ready runs that want another. */
export let filled = async (
  go: (path: string, init: RequestInit) => Promise<Response>,
): Promise<void> => {
  await answered(await go(PATHS.full, { method: 'POST' }))
}

export type WorkerOpts = {
  /** who this worker is, which its claims name (default: a fresh id) */
  owner?: Eid
  /** the code it runs (`PoolOpts.version`) */
  version?: string
  /** how many runs it takes at once (default 8) */
  max?: number
  /** how late its event loop may run (ms) before it takes no more until it
   * catches up. Runs that wait on the network or a child process cost the
   * thread nothing, so a worker given this can go without a `max`. */
  late?: number
  /** Handed, as it starts to work, what a ring heard meanwhile calls: it takes
   * more at once where it has room. Unset, it looks as each run ends. */
  hear?: (ring: () => void) => void
  /** It holds all it can, or takes no more, and more may be ready: for a
   * machine that can start another worker. */
  full?: () => void
  /** Keep a claim parked at the store's door, so a run a commit leaves is sent
   * to it at once (./park.ts): for a worker a person waits on, whose `max` is
   * `Infinity`.
   * `work` then ends only as its signal aborts, or the store goes dormant. */
  parks?: boolean
  clock?: Clock
  /** What this worker could not say through the store: an answer that never
   * reached it, a renewal that failed. A run's own failure is the store's to
   * report. */
  report?: Report
}

export type Worker = {
  /** Take ready runs until there are none, and settle once every run taken
   * has been answered; how many it took. An aborted signal takes no more, and
   * neither does a store that has gone dormant. */
  work: (signal?: AbortSignal) => Promise<number>
}

// The most runs one claim asks for.
let PAGE = 8

// How long a claim is left parked before it is asked again (ms), and the
// shortest a store that parks it takes to answer it with nothing.
let PARK = 60_000
let KEPT = 1_000

// How many claims are kept parked. One answered leaves another for the next
// commit while the store's thread has yet to read its replacement.
let PARKS = 2

// How long a worker whose thread is behind waits before it looks again (ms).
let BREATH = 250

/** A worker over `store`, for the effects `handlers` has the code of. */
export let worker = (
  store: Remote,
  handlers: Handlers,
  opts: WorkerOpts = {},
): Worker => {
  let time = opts.clock ?? system
  let owner = opts.owner ?? crypto.randomUUID()
  let max = opts.max ?? 8
  let report = opts.report ??
    ((err, { handler }) => console.warn(`effect ${handler} —`, err))
  let ranks = Object.entries(handlers).flatMap(([name, run]) =>
    'rank' in run ? [[name, run as { rank: Rank }] as const] : []
  )
  let pause = (ms: number) =>
    new Promise<void>((done) => void time.after(ms, done))

  let run = async (c: Claimed, signal?: AbortSignal): Promise<void> => {
    let event = eventOf(c.run, c.effect, c.target)
    let handler = String(c.effect.handler)
    let tell = (err: unknown) => report(err, { handler, event })
    let lost = new AbortController()
    let leaving = signal ? anySignal([signal, lost.signal]) : lost.signal
    // Each claim call settles before the next begins, so the answer never
    // crosses a renewal.
    let over = false
    let cancel = () => {}
    let renewing: Promise<void> = Promise.resolve()
    let beat = () => {
      if (over || lost.signal.aborted) return
      cancel = time.after(Math.max(1, Math.floor(c.hold / 3)), () => {
        renewing = store.renew(c.run, c.token).catch((err) => {
          if (lapsed(err, c.run) || dormant(err)) lost.abort(err)
          else tell(err)
        }).then(beat)
      })
    }
    beat()

    let tries = Number(c.effect.attempts)
    let kept: Bundle[] = []
    let due: number | undefined, reason: string | undefined
    let defer = (at: number) => due = Math.max(due ?? 0, at)
    let write: Write = (bundles, expand) => {
      if (expand) {
        throw new Error('a worker collects its writes: it cannot expand one')
      }
      kept.push(...bundles)
      return bundles
    }
    // What was collected before it goes with it, so writes keep their order.
    let land = async (bundles: Bundle[]) => {
      let batch = [...kept, ...bundles]
      let applied = await store.land(c.run, c.token, batch)
      kept = []
      return applied
    }
    let attempt: Attempt = {
      claim: { run: c.run, token: c.token },
      leaving,
      last: () => tries >= c.tries,
      land,
      defer: (delay, why) => {
        if (!Number.isFinite(delay) || delay <= 0) {
          throw new RangeError('an effect deferral needs a positive delay')
        }
        defer(time.now() + delay)
        reason = why
        return Promise.resolve()
      },
      progressed: async () => {
        tries = 1
        await store.renew(c.run, c.token, true)
      },
      perform: perform({
        clock: time,
        leaving,
        wait: backoff,
        tries: c.tries,
        report: tell,
        defer,
        save: async (patch) => {
          await land([{ ...patch, entity: event.entity }])
        },
      }),
    }
    let answer: Answer
    let since = time.now()
    try {
      await handlers[handler](event, store.tx, write, attempt)
      answer = {
        bundles: kept,
        ...due != null
          ? { defer: { ms: Math.max(1, due - time.now()), reason } }
          : {},
      }
    } catch (err) {
      let retry = retryOf(err)
      answer = {
        bundles: kept,
        failure: {
          error: said(err),
          ...err instanceof Error && err.stack ? { stack: err.stack } : {},
          ...retry ? { retry } : {},
          ...(err as { counted?: unknown } | null)?.counted === true
            ? { counted: true }
            : {},
        },
      }
    }
    answer.ran = Math.max(0, time.now() - since)
    // The claim is kept while the answer is on its way. One the store took
    // but could not say so is refused the second time, and written once.
    try {
      for (let n = 1; !lost.signal.aborted; n++) {
        try {
          await store.answer(c.run, c.token, answer)
          return
        } catch (err) {
          if (lapsed(err, c.run) || dormant(err)) return
          if (n == 5) return tell(err)
          await pause(backoff(n))
        }
      }
    } finally {
      over = true
      cancel()
      await renewing
    }
  }

  return {
    work: async (signal) => {
      let going = new Map<Promise<void>, Eid>()
      let took = 0
      // A ring heard while it claims is kept until it would wait.
      let rung = false, stir = () => {}
      // Whether a run ended since the last claim, which may free a resource's
      // slot or the next of a queue.
      let ended = false
      let start = (runs: Claimed[]) => {
        took += runs.length
        for (let c of runs) {
          let one: Promise<void> = run(c, signal).finally(() => {
            going.delete(one)
            ended = true
          })
          going.set(one, c.run)
        }
      }
      // The claims parked at the door, and what one failed with.
      let parked = new Set<Promise<void>>()
      let failed: { error: unknown } | undefined
      // A store that answers one with nothing at once parks none.
      let parks = !!opts.parks && max == Infinity
      // It ranks nothing, so a ranked queue's runs are asked for by name.
      let unranked = Object.keys(handlers).filter((name) =>
        !ranks.some(([ranked]) => ranked == name)
      )
      let park = (waiting: Record<string, string>) => {
        let since = time.now()
        let one: Promise<void> = store.claim({
          handlers: unranked,
          n: PAGE,
          owner,
          version: opts.version,
          waiting,
          ...going.size ? { running: [...going.values()] } : {},
          park: PARK,
        }).then((runs) => {
          if (!runs.length && time.now() - since < KEPT) parks = false
          start(runs)
          // A whole page came, so more may be ready.
          if (runs.length == PAGE) rung = true
        }, (error) => {
          failed = { error }
        }).finally(() => parked.delete(one))
        parked.add(one)
      }
      let wake = () => stir()
      signal?.addEventListener('abort', wake)
      // Whether its thread is behind, as of the last look.
      let behind = false
      let look = async () => {
        if (opts.late == null || !going.size) return false
        let at = time.now()
        await pause(0)
        return time.now() - at > opts.late
      }
      opts.hear?.(() => {
        if (signal?.aborted || behind || going.size >= max) {
          return opts.full?.()
        }
        rung = true
        stir()
      })
      try {
        while (!signal?.aborted) {
          // A ring says no parked claim took what is ready.
          let asked = rung || ended
          rung = ended = false
          behind = await look()
          let n = behind ? 0 : Math.min(PAGE, max - going.size)
          let waiting: Record<string, string> = {}
          for (let [name, handler] of Object.entries(handlers)) {
            let why = handler.waiting?.()
            if (why) waiting[name] = why
          }
          let first: Record<string, Eid> = {}
          for (let [name, { rank }] of n > 0 ? ranks : []) {
            let head = await foremost(
              store,
              store.tx,
              name,
              rank,
              time.now(),
              new Set(going.values()),
            )
            if (head) first[name] = head.entity.eid
          }
          // A parked claim takes what is ready as it arrives, so it is this
          // turn's claim too.
          let parking = parks && unranked.length > 0
          while (parking && n > 0 && parked.size < PARKS) park(waiting)
          let runs = n > 0 && (!parking || asked || ranks.length)
            ? await store.claim({
              handlers: Object.keys(handlers),
              n,
              owner,
              version: opts.version,
              waiting,
              ...ranks.length ? { first } : {},
              ...going.size ? { running: [...going.values()] } : {},
            })
            : []
          start(runs)
          if (!going.size && !parked.size) {
            if (failed) throw failed.error
            // Its last run ended as it looked at its thread: it asked for none.
            // One that parks claims parks the next.
            if (rung || behind || parks && unranked.length) continue
            break
          }
          if (behind || runs.length && going.size >= max) opts.full?.()
          // A whole page came, so more may be ready.
          if (rung || runs.length == PAGE && going.size < max) continue
          // Told to leave while it claimed, when nothing was waiting to hear.
          if (signal?.aborted) break
          let heard = new Promise<void>((go) => stir = go)
          let cancel = behind ? time.after(BREATH, stir) : () => {}
          await Promise.race([
            ...going.keys(),
            heard,
            ...parked,
          ])
          cancel()
          if (failed) throw failed.error
        }
      } catch (err) {
        if (!dormant(err)) throw err
      } finally {
        signal?.removeEventListener('abort', wake)
        // The store answers a parked claim, rather than the request being cut:
        // runs claimed into it would be lost until their claims lapsed.
        if (parked.size) {
          await store.claim({ handlers: [], owner, leaving: true })
            .catch((err) => dormant(err) || report(err, { handler: 'leave' }))
          await Promise.all(parked)
        }
        await Promise.all(going.keys())
      }
      return took
    },
  }
}
