// The serving copy's fences over one store's writes: which copy the store
// keeps, the revision each write commits under, and what the copy has yet to
// confirm. The host lends the store's memory, transactions and clock.
import { type Ran } from '@yaks/durable-object/held'
import { type Clock, within } from '@yaks/fp'
import { type Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/mint'
import {
  RegionalAuthority,
  type RegionalJournal,
} from '@yaks/serving/regional-route'
import { type Settled } from '@yaks/sql'
import {
  appFence,
  directoryFence,
  type FencedGraph,
  type FenceScope,
  fenceScope,
} from '@yaks/store/fenced-graph'
import type { Vocab } from '@yaks/vocab'
import { caught, caughtAs, stopped } from '@yaks/workerd/defects'
import { elapsed } from '@yaks/workerd/hops'
import {
  appCopyOf,
  COPY,
  type FenceTurns,
  fenceTurns,
  FORMER,
  handover,
  LOWERED,
  RAISING,
  regionalOf,
  type ServingCopyDoor,
  Unfenced,
  WRITTEN,
} from './directory-copy.ts'
import {
  type Committed,
  DECIDES,
  fenceActivity,
  type FenceWaits,
  fenceWaits,
  raisedAt,
  unconfirmed,
} from './fence.ts'
import { SLOW } from './slow-requests.ts'

type Doing = Pick<Ran, 'entry'>

/** What a store lends its fences. */
export type StoreFencesHost = {
  /** what the store was opened as */
  kind: () => string
  read: (key: string) => string | null
  write: (key: string, value: string) => void
  /** drops what memory holds of a key, so the next read asks storage */
  drop: (key: string) => void
  bind: () => Parameters<typeof handover>[0]
  /** whether the store's storage is open */
  open: () => boolean
  /** runs a write in the store's transaction */
  tx: <T extends Settled>(body: () => T) => T
  /** runs a write, forgetting what memory held if it fails */
  forgetting: <T>(body: () => T) => T
  /** the work running now */
  doing: () => Doing | undefined
  now: () => number
  clock: () => Clock
  /** writes rows as the platform's own */
  trust: (rows: Bundle[]) => unknown
  /** keeps the object running until work ends */
  keep: (work: Promise<unknown>) => void
}

/** One store object's fences, made with it. */
export type StoreFences = {
  /** the fence each write under way commits under */
  scope: FenceScope
  turns: FenceTurns
  /** the directory's door to its serving copy */
  copy: () => ServingCopyDoor | undefined
  /** an app store's door to its copy, once it has opened one */
  appCopy: () => ServingCopyDoor | undefined
  /** whether the app's copy was forgotten and takes no more */
  closed: () => boolean
  reopen: () => void
  /** forgets everything the app's copy holds */
  forget: (store?: string) => Promise<void>
  /** a synchronous write that does not enter through the graph's `apply` */
  mutate: <T extends Settled>(name: string, write: () => T) => T | Promise<T>
  leases: () => RegionalJournal | undefined
  regional: () => RegionalAuthority
  fenced: <T>(
    copy: ServingCopyDoor,
    write: (revision: number) => T | Promise<T>,
    name: string,
    standing?: boolean,
  ) => Promise<T>
  /** keeps a committed fence, in the commit's own transaction */
  kept: (revision: number, words: string[]) => void
  released: (revision: number) => void
  /** the revision the store holds committed */
  committed: () => number
  mend: (copy: ServingCopyDoor) => Promise<void>
  /** whether the directory's copy holds a revision, the committed one where
   * none is named, waited for longer where it answers a write */
  confirmed: (
    revision: string | null,
    wrote?: boolean,
  ) => boolean | Promise<boolean>
  /** what a piece of work waited on fences */
  waits: (doing: object) => FenceWaits | undefined
  /** the fence the store's graph commits its writes under */
  fencing: (vocab: Vocab) => FencedGraph
}

export let storeFences = (host: StoreFencesHost): StoreFences => {
  let directory = () => host.kind() == 'directory'
  let scope = fenceScope()
  let waited = new WeakMap<object, FenceWaits>()
  let held = new Map<number, () => void>()
  // When the copy was asked for each fence a write holds.
  let raised = new Map<number, number>()
  let closed = false

  // This object's write turns and the fences they hold: the isolate can
  // outlive the object, and a turn the reset one held must not hold this one
  // (./directory-copy.ts `fenceTurns`).
  let turns = fenceTurns({
    // Only the directory keeps one: an app store's copy has none to read.
    read: () => {
      try {
        return Number(host.read('directory-confirmed') ?? 0)
      } catch {
        // Unread, the copy is asked again, as before it was kept.
        return undefined
      }
    },
    write: (revision) => {
      try {
        if (!directory()) return
        let before = Number(host.read('directory-confirmed') ?? 0)
        host.write('directory-confirmed', String(revision))
        outlasted(before, revision)
      } catch (error) {
        // Unkept, the next incarnation asks the copy, as before it was kept.
        if (!stopped(error)) {
          caught(error, { request: 'keep confirmed directory revision' })
        }
      }
    },
  })

  // Read past a rolled-back write's memory of it.
  let committed = () => {
    let key = directory() ? 'directory-revision' : 'app-copy-revision'
    host.drop(key)
    return Number(host.read(key) ?? 0)
  }

  // Read past a rolled-back write's memory of it, as `committed` is.
  let unproven = (): Committed[] => {
    host.drop('directory-fences')
    return JSON.parse(host.read('directory-fences') ?? '[]')
  }

  // The fences just confirmed that stood past RAISING, each kept as a row, so
  // a withdrawal can be held against the time its fence was unconfirmed
  // (T-8720). The row raises no fence of its own, and is written outside the
  // write whose effects may have lowered this one.
  let outlasted = (before: number, revision: number) => {
    let now = host.now(), iso = (ms: number) => new Date(ms).toISOString()
    let rows = unproven().filter((f) =>
      f.revision > before && f.revision <= revision && now - f.raised > RAISING
    ).map((f) => ({
      entity: { eid: mint() },
      serving_fence: {
        revision: f.revision,
        words: f.words.join(', '),
        raised: iso(f.raised),
        committed: iso(f.committed),
        confirmed: iso(now),
      },
    }))
    if (!rows.length) return
    host.keep(
      scope.batch.run(
        undefined as unknown as number,
        async () => void await host.trust(rows),
      ).catch((e) => caught(e, { request: 'keep slow serving fence' })),
    )
  }

  // Handed over from the copy it fenced before: a directory that has committed
  // under a fence and holds no mark of which copy fenced it under the former
  // one.
  let copy = () =>
    handover(
      host.bind(),
      () =>
        host.read('serving-copy') ??
          (host.read('directory-revision') ? FORMER : null),
      () => host.write('serving-copy', COPY),
    )

  let appCopy = (): ServingCopyDoor | undefined => {
    let copies = host.bind().SERVING_COPY
    if (!copies || host.read('app-copy-revision') == null) return
    let store = host.read('name')
    if (!store || host.kind() != 'app') return
    return appCopyOf(copies, store)
  }

  let forget = async (store?: string) => {
    let copy = store && host.kind() == 'app'
      ? appCopyOf(host.bind().SERVING_COPY, store)
      : !store
      ? appCopy()
      : undefined
    if (!copy) return
    closed = true
    try {
      await copy.begin(host.open() && !store ? committed() : undefined)
    } catch (error) {
      closed = false
      throw error
    }
  }

  let leases = (): RegionalJournal | undefined => {
    let body = host.read('regional-route-leases')
    return body ? JSON.parse(body) as RegionalJournal : undefined
  }

  let authority: RegionalAuthority | undefined
  let regional = () =>
    authority ??= new RegionalAuthority({
      read: leases,
      write: (journal) =>
        host.write('regional-route-leases', JSON.stringify(journal)),
      committed,
      door: (region) => {
        let door = regionalOf(host.bind().SERVING_COPY, region)
        if (!door) throw new Error(`Regional route door missing in ${region}`)
        return door
      },
      clock: host.clock(),
      failed: (error, region, timeout) => {
        let tags = { request: 'regional route invalidation', region }
        if (!timeout) return caught(error, tags)
        let { epoch, calledAt, until } = timeout
        let timing = {
          epoch: String(epoch),
          lease_until_ms: String(until),
          rpc_called_at_ms: calledAt?.toString(),
        }
        let occurrence = caughtAs(error, { ...tags, ...timing })
        // Name the tracker row in Workers Logs so its trace can be found
        // even when this write ran without an incoming request's ray.
        console.warn(
          'yak regional route invalidation timeout',
          JSON.stringify({
            occurrence,
            region,
            ...timing,
          }),
        )
      },
    })

  let fenced = <T>(
    copy: ServingCopyDoor,
    write: (revision: number) => T | Promise<T>,
    name: string,
    standing = false,
  ): Promise<T> => {
    let doing = host.doing()
    let activity = fenceActivity(doing?.entry ?? 'store work', name, host.now)
    let waits = doing && waited.get(doing)
    if (doing && !waits) waited.set(doing, waits = fenceWaits(host.now))
    waits?.mine(activity)
    if (!directory()) {
      return turns.fenced(copy, write, committed, host.clock(), {
        activity,
        waits,
      })
    }
    // The regional copies are fenced beside the write's turn, not in it: a
    // trip to each region holding a lease, across an ocean, which every write
    // queued behind this one would wait on too. The hold taken first keeps
    // any lease from being granted until this write commits, so the fence it
    // starts, or joins, covers every lease it must.
    let release = regional().hold()
    let everywhere = elapsed('regional_fence_wait', () => regional().fence())
    everywhere.catch(() => {})
    let at: number | undefined
    let leave = () => {
      if (at === undefined) return
      held.delete(at)
      raised.delete(at)
    }
    return turns.fenced(
      copy,
      async (revision) => {
        leave()
        at = revision
        raised.set(revision, raisedAt(activity))
        held.set(revision, release)
        activity.step('regional fence', revision)
        await everywhere
        activity.step('write', revision)
        return await write(revision)
      },
      committed,
      host.clock(),
      { activity, waits, standing },
    ).finally(() => {
      leave()
      release()
    })
  }

  let mutate = <T extends Settled>(
    name: string,
    write: () => T,
  ): T | Promise<T> => {
    let copy = appCopy()
    if (!copy || scope.batch.getStore() != null) return write()
    return fenced(copy, (at) => {
      let result = scope.batch.run(
        at,
        () =>
          host.forgetting(() =>
            host.tx(() => {
              if (at <= committed()) throw new Unfenced('App write')
              host.write('app-copy-revision', String(at))
              return write()
            })
          ),
      )
      turns.released(at)
      turns.committed(at)
      return result
    }, name)
  }

  // One mend at a time: the reads that ask for one while it runs join it. A
  // fenced deploy's blob reads each refill the copy and each asks for a mend,
  // and 31 of them sent 31 `revision` and `settle` calls to the copy at once,
  // which kept every one waiting 670-750 ms (T-4201). `turns.mend` never
  // throws.
  let mending: Promise<void> | null = null
  let mend = (copy: ServingCopyDoor): Promise<void> => {
    if (closed) return Promise.resolve()
    if (mending) return mending
    let work = turns.mend(copy, committed)
    if (directory()) {
      // A request may leave without its RPC returning. The next request can
      // send a repair of its own after that wait lapses.
      work = within(work, LOWERED, host.clock()).then(() => {})
    }
    return mending = work.finally(() => mending = null)
  }

  let made: StoreFences = {
    scope,
    turns,
    copy,
    appCopy,
    closed: () => closed,
    reopen: () => void (closed = false),
    forget,
    mutate,
    leases,
    regional,
    fenced,
    // Kept in the commit's own transaction, so a directory that stops before
    // the copy confirms the fence still knows when it was raised.
    kept: (revision, words) => {
      let now = host.now()
      host.write(
        'directory-fences',
        JSON.stringify(unconfirmed(
          unproven(),
          {
            revision,
            words,
            raised: raised.get(revision) ?? now,
            committed: now,
          },
          Number(host.read('directory-confirmed') ?? 0),
        )),
      )
    },
    released: (revision) => {
      held.get(revision)?.()
      held.delete(revision)
      turns.released(revision)
    },
    committed,
    mend,
    confirmed: (revision, wrote = false) => {
      let door = copy()
      if (!door) return true
      let at = revision == null ? committed() : Number(revision)
      // The stages of this confirm, in ms from its start (./directory-copy.ts).
      // A confirm that took SLOW or more says them in the Workers log.
      let stages: Record<string, number> = {}
      return Promise.resolve(
        turns.confirmed(
          at,
          () => mend(door),
          host.clock(),
          (name, ms) => void (stages[name] = ms),
          wrote ? WRITTEN : RAISING,
        ),
      ).then((ok) => {
        if (Math.max(0, ...Object.values(stages)) >= SLOW) {
          console.log(
            'yak directory confirm slow',
            JSON.stringify({ revision: at, ok, ...stages }),
          )
        }
        return ok
      })
    },
    waits: (doing) => waited.get(doing),
    fencing: (vocab) =>
      directory()
        ? directoryFence(vocab, {
          scope,
          decides: DECIDES,
          copy,
          fenced,
          committed: () => Number(host.read('directory-revision') ?? 0),
          // The transaction commits synchronously from here, so the write
          // holds its fence no longer, though its effects may run on for a
          // while.
          commit: (revision, words) => {
            host.write('directory-revision', String(revision))
            made.kept(revision, words)
            made.released(revision)
          },
        })
        : appFence(vocab, {
          scope,
          copy: appCopy,
          fenced,
          committed,
          commit: (revision) => {
            host.write('app-copy-revision', String(revision))
            turns.released(revision)
          },
        }),
  }
  return made
}
