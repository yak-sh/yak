// Subscriptions over graphs this host can ask but not watch: the members of a
// reach (@yaks/reach), several graphs answering as one. No member's commit
// passes through here as a transaction the registry could route, so a member
// feeding news says only that something moved: every line is asked again,
// whole, and its answer is sent when it moved. Like a tide table read again
// whenever any harbour reports, rather than a harbour's own log.
//
// A line is answered in the frames `subscriptions` speaks: whole, with
// `reset`, and again after each change that moved it. {@link beside} puts it
// next to a graph's own registry, which keeps the raw feed and relayed
// values, so one socket asks each line of whichever answers it.

import type { Bundle, Graph, ReadOpts, Reduced } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { after, type Clock, system } from '@yaks/fp'
import type { Load } from './recall.ts'
import { fault, refusal, type Tags } from './refuse.ts'
import type {
  Ask,
  Frame,
  Opening,
  RecoverableListening,
  Sink,
  Subs,
} from './subs.ts'
import type { PeerWriter } from './save.ts'

/** A registry over a reach, as {@link reached} makes one. */
export type Reached = {
  /** Watch a line as `opts` and `writer` say who asks, and send its
   * answer. */
  open: (
    sink: Sink,
    id: string,
    line: string,
    opts?: ReadOpts,
    writer?: PeerWriter,
  ) => void
  /** Reopen saved watches. With `quiet`, each is held and not asked until
   * {@link Reached.resume} or the next {@link Reached.hear}: a page that
   * kept its answers through its host's sleep is not sent them again. */
  restore: (openings: Opening[], quiet?: boolean) => void | Promise<void>
  /** Ask every watch held quiet. */
  resume: () => void | Promise<void>
  close: (sink: Sink, id: string) => void
  drop: (sink: Sink) => void
  /** A member's graph moved: each watch selected by its line and read
   * options is asked again. Omit `only` to refresh every watch. */
  hear: (only?: (line: string, read?: ReadOpts) => boolean) => Promise<void>
  /** Whether any line is watched. */
  watching: () => boolean
}

type Watch = {
  line: string
  asked: number
  opts?: ReadOpts
  writer?: PeerWriter
  said?: string
  cancel?: () => void
  revision?: number
  /** Until it is answered, what its first answer read outside the graph
   * (./recall.ts). One reopened after its host slept has none. */
  load?: Load
}

type Read = (
  line: string,
  opts?: ReadOpts,
  writer?: PeerWriter,
  /** Present until the watch is first answered, a page's load: a read that
   * costs something outside the graph pays it then (./recall.ts). */
  load?: Load,
) => Promise<Bundle[] | Reduced>

type Reader = { read: Read; readBatch?: never } | {
  read?: never
  /** Open a reader for one set of watches, so their reads can share work. */
  readBatch: () => Read
}

/**
 * Subscriptions answered by `read`, the reach's one answer to a line, and
 * asked again on each {@link Reached.hear}. A refusal is sent under its id
 * and the subscription stays open: the next change asks again, and a member
 * that came back answers.
 *
 * ```ts
 * import { reached } from '@yaks/api/reached'
 * import { equal, until } from '@yaks/testing'
 *
 * let books = [{ entity: { eid: 'dune' }, book: {} }]
 * let subs = reached({ read: () => Promise.resolve(books) })
 * let frames: unknown[] = []
 * subs.open((f) => frames.push(f), 'all', '.book')
 * await until(() => frames.length == 1)
 * books = [...books, { entity: { eid: 'emma' }, book: {} }]
 * await subs.hear()
 * equal(frames[1], { id: 'all', bundles: books, reset: true })
 * ```
 */
export let reached = (
  opts: Reader & {
    /** told of every answer refused, with its line, for a host that knows
     * whose line it was */
    refused?: (error: unknown, line: string) => void
    /** what a failure reported here is tagged with (./refuse.ts `fault`) */
    tags?: Tags
    /** When a time-dependent answer next changes without a write. */
    renew?: (answer: Bundle[] | Reduced) => number | undefined
    /** Schedule a renewal at an absolute time. Defaults to the clock's timer. */
    renewAt?: (at: number, read: () => Promise<void>) => () => void
    clock?: Clock
    /** The local revision at which a derived read starts. */
    revision?: () => number
    /** Give other requests a turn between watches asked one after another:
     * those recovered after wake, and those a change asks again. */
    yieldRecovery?: () => Promise<void>
    /** Watches whose rows signal an upstream change on every refresh. */
    signals?: (line: string) => boolean
  },
): Reached => {
  let held = new Map<Sink, Map<string, Watch>>()
  let clock = opts.clock ?? system
  let reader = opts.readBatch ?? (() => opts.read!)
  // A reader for watches asked together, where those asking the same line as
  // the same reader share the read under way: a woken host's every tab asks
  // its person's Updates. A page's load is its own, and so is a line opened
  // alone, which could join a read begun before a commit it must see.
  let together = (): Read => {
    let read = reader()
    let under = new Map<string, ReturnType<Read>>()
    return (line, as, writer, load) => {
      if (load) return read(line, as, writer, load)
      let key = JSON.stringify([line, as ?? null, writer ?? null])
      let answer = under.get(key)
      if (!answer) {
        under.set(key, answer = read(line, as, writer))
        let over = () => void under.delete(key)
        answer.then(over, over)
      }
      return answer
    }
  }
  // The lines opened in one burst share a reader, as those a change asks
  // again do: a restart's sockets all subscribe at once, and each tab's
  // Updates, sidebar and Friends lines read the same person's seats
  // (bug 73244693).
  let burst: { read: Read; at: number } | undefined
  let opening = () => {
    let now = clock.now()
    if (!burst || now - burst.at >= BURST) burst = { read: reader(), at: now }
    return burst.read
  }
  // A newer ask, a replacement or a close makes an answer still on its way
  // nobody's.
  let ask = (
    sink: Sink,
    id: string,
    watch: Watch,
    read = reader(),
  ): Promise<void> => {
    watch.cancel?.()
    let asked = ++watch.asked
    let revision = opts.revision?.()
    let current = () =>
      held.get(sink)?.get(id) === watch && watch.asked == asked
    let answering = read(watch.line, watch.opts, watch.writer, watch.load)
    return answering.then((answer) => {
      if (!current()) return
      watch.load = undefined
      let next = opts.renew?.(answer)
      if (next !== undefined) {
        let read = () => ask(sink, id, watch)
        let now = clock.now()
        watch.cancel = opts.renewAt
          ? opts.renewAt(Math.max(now + 1, next), read)
          : clock.after(Math.min(2 ** 31 - 1, Math.max(1, next - now)), read)
      }
      let frame: Frame = Array.isArray(answer)
        ? { id, bundles: answer, reset: true }
        : { id, ...answer }
      let said = JSON.stringify(frame)
      if (said == watch.said && !opts.signals?.(watch.line)) return
      watch.said = said
      if (revision !== undefined) {
        frame.revision = revision
        frame.since = watch.revision
        watch.revision = revision
      }
      sink(frame)
    }, (error) => {
      if (!current()) return
      watch.said = undefined
      fault(error, 'reached subscription', opts.tags)
      opts.refused?.(error, watch.line)
      sink({ id, refused: refusal(error) })
    })
  }
  // Held, and asked unless `quiet`.
  let open = (
    sink: Sink,
    id: string,
    line: string,
    read?: ReadOpts,
    writer?: PeerWriter,
    quiet = false,
    batch?: Read,
    restored = false,
  ) => {
    let mine = held.get(sink) ?? new Map<string, Watch>()
    held.set(sink, mine)
    mine.get(id)?.cancel?.()
    let load = restored ? undefined : new Map()
    let watch: Watch = { line, asked: 0, opts: read, writer, load }
    mine.set(id, watch)
    if (!quiet) {
      let asked = ask(sink, id, watch, batch)
      if (opts.renewAt) return asked
    }
  }
  let joined = (work: Promise<void>[]) =>
    work.length ? Promise.all(work).then(() => {}) : undefined
  let unasked = function* () {
    for (let [sink, mine] of held) {
      for (let [id, watch] of mine) {
        if (!watch.asked) yield { sink, id, watch }
      }
    }
  }
  let resuming: Promise<void> | undefined
  let resume = () => {
    if (resuming) return resuming
    let batch = together()
    let turn = opts.yieldRecovery
    if (turn) {
      let watches = [...unasked()]
      if (!watches.length) return
      return resuming = (async () => {
        for (let { sink, id, watch } of watches) {
          await turn()
          if (!watch.asked && held.get(sink)?.get(id) === watch) {
            await ask(sink, id, watch, batch)
          }
        }
      })().finally(() => resuming = undefined)
    }
    let work: Promise<void>[] = []
    for (let { sink, id, watch } of unasked()) {
      let asked = ask(sink, id, watch, batch)
      if (opts.renewAt) work.push(asked)
    }
    return joined(work)
  }
  return {
    open: (sink, id, line, read, writer) => {
      // The subscription is registered before its read settles, so a later
      // unsubscribe can remove it from the socket attachment immediately.
      void open(sink, id, line, read, writer, false, opening())
    },
    restore: (openings, quiet) => {
      let batch = quiet ? undefined : together()
      let work: Promise<void>[] = []
      for (let { sink, id, query, opts: read, writer } of openings) {
        if (query === true) continue
        let asked = open(sink, id, query, read, writer, quiet, batch, true)
        if (asked) work.push(asked)
      }
      return joined(work)
    },
    resume,
    watching: () => [...held.values()].some((mine) => mine.size > 0),
    close: (sink, id) => {
      let mine = held.get(sink)
      mine?.get(id)?.cancel?.()
      mine?.delete(id)
      if (!mine?.size) held.delete(sink)
    },
    drop: (sink) => {
      for (let watch of held.get(sink)?.values() ?? []) watch.cancel?.()
      held.delete(sink)
    },
    hear: async (only) => {
      let batch = together()
      let chosen = [...held].flatMap(([sink, mine]) =>
        [...mine].flatMap(([id, watch]) =>
          !only || only(watch.line, watch.opts) ? [{ sink, id, watch }] : []
        )
      )
      let turn = opts.yieldRecovery
      if (!turn) {
        await Promise.all(
          chosen.map(({ sink, id, watch }) => ask(sink, id, watch, batch)),
        )
        return
      }
      // Asked all at once, every watch's read ran before a request waiting
      // on the host was let in: nineteen asks of a person's Updates held the
      // directory 1.2 s (bug 73244693).
      for (let { sink, id, watch } of chosen) {
        await turn()
        if (held.get(sink)?.get(id) === watch) await ask(sink, id, watch, batch)
      }
    },
  }
}

// How long after its first open a burst's reader serves later ones. A
// reader keeps what it read only while the graph stands as it was
// (`readBatch`), so this bounds what it holds, never what it answers.
let BURST = 1_000

// A turn of the host's event loop: what it answers goes out first.
let yielded = () => new Promise<void>((done) => setTimeout(done, 0))

/** A derived read that changes with committed inputs in a local graph: each
 * commit asks again the lines `affects` says it moves, after the write that
 * made it has answered. An entity the commit deleted reaches `affects` as it
 * stood before, beside its `$delete`, so a deletion is judged by what it took
 * away; one deleted by another (a cascade) reaches it bare.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * let vocab = loadVocab({ $defs: { book: { component: true } } })
 * let g = graph({ vocab, storage: ram(vocab) })
 * await g.apply([{ entity: { eid: 'a' }, book: {} }])
 * let seen: unknown[] = []
 * let subs = computed(g, {
 *   affects: (bundles) => (seen.push(...bundles), false),
 *   read: async () => [],
 * })
 * subs.open(() => {}, 'all', '.book')
 * await g.apply([{ entity: { eid: 'a' }, $delete: true }])
 * await new Promise((done) => setTimeout(done, 10))
 * assertEquals(seen, [{ entity: { eid: 'a' }, book: {}, $delete: true }])
 * ```
 */
export let computed = (
  graph: Graph,
  opts: Parameters<typeof reached>[0] & {
    affects: (bundles: Bundle[]) => Affected | Promise<Affected>
    hold?: (work: Promise<void>) => void
  },
): Reached => {
  let clock = opts.clock ?? system
  let revision = clock.now()
  let queries = reached({
    ...opts,
    clock,
    revision: () => revision = Math.max(revision + 1, clock.now()),
  })
  // The commits not yet asked about, and the asking under way. Commits that
  // land while the watches are asked again are asked about together once it
  // ends, so a burst of writes asks each line twice at most rather than once
  // a write, each ask reading it again whole (bug 73244693).
  let owed: Bundle[] = []
  let asking: Promise<void> | undefined
  // It yields before it looks, so it ends only after `asking` holds it: a
  // commit of no bundles, ended at once, left `asking` held for good and
  // every later commit owed, never asked about (bug d2f05876).
  let drain = async () => {
    try {
      do {
        await yielded()
        let bundles = owed.splice(0)
        try {
          let only = await opts.affects(bundles)
          if (only) {
            await queries.hear(typeof only == 'function' ? only : undefined)
          }
        } catch (e) {
          fault(e, 'computed subscription', opts.tags)
        }
      } while (owed.length)
    } finally {
      asking = undefined
    }
  }
  // What each transaction's deletions held, read before they were written. A
  // bare `$delete` says nothing of what it took, and a deleted row no line
  // draws (a spent wake's) is no reason to read every line again.
  let deleted = new WeakMap<object, Map<string, Bundle>>()
  let stood = (b: Bundle, was?: Map<string, Bundle>) => {
    let held = b.$delete ? was?.get(b.entity.eid) : undefined
    return held ? { ...held, ...b } : b
  }
  graph.use({
    name: '@yaks/api/computed',
    // Its one check reads, and holds nothing past the transaction.
    admission: () => true,
    hooks: {
      precondition: hook(['$delete'], (bundles, tx, _error, context) => {
        let at = context?.transaction
        let eids = bundles.filter((b) => b.$delete).map((b) => b.entity.eid)
        if (!at || !eids.length || !queries.watching()) return bundles
        return after(tx.get(eids), (rows) => {
          deleted.set(at, new Map(rows.map((b) => [b.entity.eid, b])))
          return bundles
        })
      }),
      // What a commit moved is asked again once the write that made it has
      // answered: the reads are the host's to run, and those run now would
      // hold the write's answer until every watcher's line was read.
      effect: (bundles, _tx, _error, context) => {
        if (queries.watching()) {
          let was = context?.transaction && deleted.get(context.transaction)
          owed.push(...was ? bundles.map((b) => stood(b, was)) : bundles)
          if (!asking) {
            asking = drain()
            opts.hold?.(asking)
          }
        }
        return bundles
      },
    },
  })
  return queries
}

type Affected = boolean | NonNullable<Parameters<Reached['hear']>[0]>

/**
 * One registry of two: the lines `borrows` names asked of `lent`, and every
 * other subscription (its own lines, the raw feed) and every relayed value
 * of `subs`, so a host's socket serves both as one ({@link Subs}). A watch
 * replaced by a line the other answers moves to it.
 *
 * ```ts
 * import { reached, beside } from '@yaks/api/reached'
 * import { subscriptions } from '@yaks/api'
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * import { equal, until } from '@yaks/testing'
 *
 * let vocab = loadVocab({ $defs: { book: { component: true, type: 'object' } } })
 * let own = subscriptions(graph({ vocab, storage: ram(vocab) }))
 * let lent = reached({
 *   read: () => Promise.resolve([{ entity: { eid: 'loan' }, loan: {} }]),
 * })
 * let both = beside(own, lent, (line) => line.includes('loan'))
 * let frames: unknown[] = []
 * both.open((f) => frames.push(f), 'loans', '.loan')
 * await until(() => frames.length == 1)
 * equal(lent.watching(), true)
 * ```
 */
export let beside = (
  subs: Subs,
  lent: Reached,
  borrows: (line: string) => boolean,
): Subs => {
  let theirs = (query: Ask): query is string => query !== true && borrows(query)
  // Which of a sink's watches the lent registry holds, so a close goes to
  // the one holding it and a replacement leaves the other.
  let away = new Map<Sink, Set<string>>()
  let lend = (sink: Sink, id: string, yes: boolean) => {
    let ids = away.get(sink) ?? new Set<string>()
    away.set(sink, ids)
    let was = ids.has(id)
    if (yes) ids.add(id)
    else ids.delete(id)
    return was
  }
  return {
    ...subs,
    open: (sink, id, query, opts, writer) => {
      let was = lend(sink, id, theirs(query))
      if (theirs(query)) {
        return after(
          was ? undefined : subs.close(sink, id),
          () => lent.open(sink, id, query, opts, writer),
        )
      }
      if (was) lent.close(sink, id)
      return subs.open(sink, id, query, opts, writer)
    },
    restore: (openings, deferStatic) => {
      for (let o of openings) lend(o.sink, o.id, theirs(o.query))
      return after(
        lent.restore(openings.filter((o) => theirs(o.query)), deferStatic),
        () =>
          subs.restore(openings.filter((o) => !theirs(o.query)), deferStatic),
      )
    },
    resume: () => after(lent.resume(), () => subs.resume?.()),
    close: (sink, id) => {
      if (lend(sink, id, false)) return lent.close(sink, id)
      return subs.close(sink, id)
    },
    drop: (sink) => {
      away.delete(sink)
      lent.drop(sink)
      return subs.drop(sink)
    },
  }
}

/** A frame a kept watch sends, before it is said under a subscription's id:
 * its `refused` is the error itself. */
export type Kept = Omit<Frame, 'id' | 'refused'> & { refused?: unknown }

/**
 * Subscriptions whose every line is a live watch another keeps, such as a
 * reach's (@yaks/reach `watch`): what it sends goes out under the
 * subscription's id, and closing the subscription stops it. It answers lines
 * only, so the raw feed is refused and relayed values go nowhere.
 *
 * ```ts
 * import { watched } from '@yaks/api/reached'
 * import { equal } from '@yaks/testing'
 *
 * let stopped = 0
 * let subs = watched({
 *   watch: (line, sink) => {
 *     sink({ bundles: [{ entity: { eid: line } }], reset: true })
 *     return () => stopped++
 *   },
 * })
 * let frames: unknown[] = []
 * let to = (f: unknown) => void frames.push(f)
 * subs.open(to, 'a', 'dune')
 * subs.drop(to)
 * equal(frames, [{ id: 'a', bundles: [{ entity: { eid: 'dune' } }], reset: true }])
 * equal(stopped, 1)
 * ```
 */
export let watched = (opts: {
  /** watch a line as `read` says who asks; returns what stops it */
  watch: (
    line: string,
    sink: (frame: Kept) => void,
    read?: ReadOpts,
  ) => () => void
  /** what a failure reported here is tagged with (./refuse.ts `fault`) */
  tags?: Tags
}): RecoverableListening => {
  let held = new Map<Sink, Map<string, () => void>>()
  let close = (sink: Sink, id: string) => {
    held.get(sink)?.get(id)?.()
    held.get(sink)?.delete(id)
  }
  let listener: RecoverableListening = {
    open: (sink, id, query, read) => {
      if (query === true) throw new Error('a watch answers lines, not a feed')
      close(sink, id)
      let mine = held.get(sink) ?? new Map<string, () => void>()
      held.set(sink, mine)
      let live = true
      let stop = opts.watch(query, (frame) => {
        if (!live) return
        if (!('refused' in frame)) return sink({ id, ...frame } as Frame)
        fault(frame.refused, 'watched subscription', opts.tags)
        sink({ id, refused: refusal(frame.refused) })
      }, read)
      mine.set(id, () => {
        live = false
        stop()
      })
    },
    close,
    drop: (sink) => {
      for (let id of [...held.get(sink)?.keys() ?? []]) close(sink, id)
      held.delete(sink)
    },
    relay: () => {},
    relaying: () => [],
    relayed: () => {},
    restore: (openings) => {
      for (let { sink, id, query, opts, writer } of openings) {
        listener.open(sink, id, query, opts, writer)
      }
    },
  }
  return listener
}
