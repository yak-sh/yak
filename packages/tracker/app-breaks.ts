// What broke that the person's agent has not heard yet (D-32318 §Errors,
// T-32362): the open `exception` and `error` entities across a space's app
// tracker, one line each, and the mark that they were served. Published ids
// from before the tracker still translate through their original app stores. The
// comms bus in this graph stamps `notified` on each line it delivers (client.ts
// notices()); this does the same, so an item rides one reply and then only
// `app_errors` shows it again. Open means not `archived`: only the agent
// explicitly archiving it ({@link archive}) ends it.
// Reads and marks go through the store's own doors with the caller vouched,
// never SQL; the apps of a space come from the directory part. The same
// rows are the `app_errors` answer, one line each.
import { previewTags, repair, shownVersion } from './app-recovery.ts'
import { broke, type Hit, said, trackedHit, where } from './app-hit.ts'
import {
  type Failure,
  mirrorFault,
  noted as capture,
  type ReportAt,
} from './app-report.ts'
import { breaks, names, type Seen } from './unseen.ts'
import {
  archive as archiveHits,
  offered,
  openIn as open,
  storedIn,
} from './app-errors.ts'
import type { Line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { addressId } from '@yaks/id'
import type { Door } from '@yaks/durable-object/door'
import { Pending } from '@yaks/api/log'
import { faultKey } from './fault.ts'
import { faultOf, queue } from './report.ts'
import type { Send, SpaceTracker, Tracking } from './space-tracker.ts'

/** A space as its breaks are read: a host's own carries more. */
export type Space = { eid: string; slug: string; trashed?: unknown }

/** An app as its breaks are read and reported. */
export type App = {
  eid: string
  slug: string
  version: number | null
  trashed?: unknown
  /** what a preview link showed: a draft, or a release by version */
  shows?: { draft: string } | { version: number | null }
}

/** Whom a read or a mark is made for. */
type Who = { person: string | null }

/** What is read of the host's directory. */
export type Breaking<S extends Space, A extends App> = {
  app: (space: S, slug: string) => Promise<A | null>
  members: (space: S) => Promise<string[]>
  tested: (person: string) => Promise<boolean>
  appAt: (eid: string) => Promise<{ space: S; app: A } | null>
  owners: (space: S) => Promise<string[]>
  live: (space: S) => Promise<A[]>
}

/** A store as a graph, asked and written with a caller's headers. */
export type Stored = {
  query: (asked: Line) => Promise<Bundle[]>
  apply: (
    bundles: Bundle[],
    headers?: Record<string, string>,
  ) => Promise<Bundle[]>
}

/** The bindings an app's breaks are reported and read through. */
export type Watched = Tracking & {
  ERRORS?: Parameters<typeof queue>[0]
  WORKER_NAME?: string
  CF_VERSION_METADATA?: { id: string }
  ENVIRONMENT?: string
  CLOCK?: Parameters<typeof open>[5]
}

type Letter = Parameters<Parameters<typeof repair>[4]>[2]

/** What a host lends: its directory, its stores, its caller's headers and who
 * is looking. */
export type BreaksHost<
  E extends Watched,
  S extends Space,
  A extends App,
  W extends Who,
> = {
  directory: (env: E) => Breaking<S, A>
  store: (env: E, space: S, app: A) => Door
  /** that store as a graph, asked with these headers (@yaks/store/meta) */
  meta: (store: Door, headers?: Record<string, string>) => Stored
  /** the headers an app's store is handed for this caller */
  vouched: (who: W) => Record<string, string>
  /** the headers of the platform writing its own stamps */
  kernel: Record<string, string>
  /** the space's tracker (./space-tracker.ts) */
  tracker: Pick<SpaceTracker, 'errorsIn' | 'errorsAt'>
  /** report a failure that is answered anyway (@yaks/workerd/defects) */
  caught: (error: unknown, tags: Record<string, string>) => void
  stamp: (env: E, body: { entities: Bundle[] }) => Promise<unknown>
  /** the person signed in to this space on a request */
  viewer: (
    env: E,
    space: S,
    request: Request,
  ) => Promise<string | null | undefined>
  /** note that an app's code reported an error */
  errored: (env: E, app: A) => void
  /** hand a break to the space's Operator, as the person */
  send: (
    env: E,
    space: S,
    person: string,
    letter: Letter,
  ) => Promise<unknown>
  /** open an app's finished repair task again */
  reopen: (env: E, space: S, app: A) => Promise<unknown>
}

/** A listed failure a report is about, and the fault it files under. */
export type Named = {
  /** its occurrence in the space's tracker, where that holds it */
  occurrence?: string
  /** its row in the app's own store, where that holds it instead */
  stored?: string
  fault: string
  at?: string
  commit: string | null
}

/** An app's breaks as one host reports, reads and says them. */
export type Breaks<
  E extends Watched,
  S extends Space,
  A extends App,
  W extends Who,
> = {
  serving: (env: E, space: S, app: A) => Promise<number | null>
  platformFault: (
    env: E,
    space: S,
    who: W,
    word: string,
    app?: string,
  ) => Promise<Named | undefined>
  noted: (
    failure: Failure,
    at: Omit<ReportAt, 'space' | 'app'> & { env: E; space: S; app: A },
  ) => Promise<void>
  repairs: (env: E, scope: string, rows: Bundle[]) => Promise<void>
  openIn: (
    env: E,
    space: S,
    app: A,
    who: W,
    all?: boolean,
    send?: Send,
    late?: () => void,
  ) => Promise<Hit[]>
  trackedIn: (
    env: E,
    space: S,
    who: W,
    all?: boolean,
    send?: Send,
  ) => Promise<Map<string, Hit[]>>
  countedIn: (
    env: E,
    space: S,
    who: W,
    send?: Send,
  ) => Promise<Map<string, number>>
  foresee: (env: E, space: S, who: W, send?: Send) => void
  serve: (
    env: E,
    space: S,
    who: W,
    app?: A,
    all?: boolean,
    read?: Breaks<E, S, A, W>['trackedIn'],
    apps?: (env: E, space: S) => Promise<A[]>,
    send?: Send,
    late?: () => void,
  ) => Promise<Seen<A>[]>
  archive: (
    env: E,
    space: S,
    app: A,
    who: W,
    selection: { seen?: string[]; fixed?: string[] },
  ) => Promise<number>
}

export let appBreaks = <
  E extends Watched,
  S extends Space,
  A extends App,
  W extends Who,
>(host: BreaksHost<E, S, A, W>): Breaks<E, S, A, W> => {
  let { directory: dirOf, caught, vouched } = host
  let { errorsAt, errorsIn } = host.tracker

  // The version the app is serving, read through the directory's fresh app
  // roster. The App the request was routed with is the fallback: a directory
  // that cannot answer must not swallow the break.
  let serving = async (env: E, space: S, app: A) => {
    try {
      let now = await dirOf(env)
        .app(space, app.slug)
      return now?.version ?? app.version
    } catch (e) {
      caught(e, { request: 'serving version', app: app.slug })
      return app.version
    }
  }

  // Whose a space is, as a failure's `account` tag: `test` when every member is
  // nobody's (@yaks/platform/bots `testIs`), a test account or an agent's check's
  // newcomer, so the owner's letter says a probe broke, not a person's app. Asked once a space per ten minutes in an isolate; a lookup
  // that fails leaves the tag off rather than guessing.
  let owners = new Map<string, { until: number; account: string }>()
  let ownedBy = async (env: E, space: S): Promise<string | undefined> => {
    let held = owners.get(space.eid)
    if (held && held.until > Date.now()) return held.account
    try {
      let dir = dirOf(env)
      let members = await dir.members(space)
      let tests = await Promise.all(members.map((p) => dir.tested(p)))
      let account = members.length && tests.every(Boolean) ? 'test' : 'person'
      if (owners.size > 1000) owners.clear()
      owners.set(space.eid, { until: Date.now() + 600_000, account })
      return account
    } catch (why) {
      caught(why, { request: 'read whose a space is' })
      return undefined
    }
  }

  // Who was looking when an app broke: the person a signed-in session for this
  // space names, read from the cookie alone. A visitor who is not signed in, or
  // a request with no browser behind it, names nobody.
  let viewing = async (env: E, space: S, request?: Request) => {
    if (!request) return undefined
    try {
      return await host.viewer(env, space, request) ?? undefined
    } catch (why) {
      caught(why, { request: 'read who saw a break' })
      return undefined
    }
  }

  /** The failure a word names (its handle as its `app_errors` line says it, or
   * its eid), and the fault a report about it files under. One in the space's
   * tracker answers the fault its platform copy ({@link seenByPlatform}) groups
   * by, so the report joins that bug. `app_errors` also lists what the app's
   * own store keeps ({@link storedIn}), so where the tracker has no such
   * occurrence the store of `app`, a slug, is asked. Undefined where the word
   * names nothing. */
  let platformFault = async (
    env: E,
    space: S,
    who: W,
    word: string,
    app?: string,
  ): Promise<Named | undefined> => {
    // A tracked occurrence answers only to its eid or its handle ({@link
    // names}), both the start of its eid, so the tracker is asked for those
    // eids alone.
    let hex = addressId(word).replace(/^#/, '').replaceAll('-', '')
    if (!/^[0-9a-f]{6,64}$/i.test(hex)) return undefined
    let rows = await errorsIn(env, space, who).starting(hex)
    let row = rows.find((r) => names(word, trackedHit(r)))
    if (!row) return await storedFault(env, space, who, word, app)
    let { tags = {}, at, commit } = row.error as {
      tags?: Record<string, string>
      at?: string
      commit?: string
    }
    let { message } = broke(trackedHit(row))
    let broken = (row.during as { app?: string } | undefined)?.app
    return {
      occurrence: row.entity.eid,
      fault: mirrorFault(message ?? '', tags, broken) ?? faultOf(row),
      at,
      commit: commit ?? null,
    }
  }

  let storedFault = async (
    env: E,
    space: S,
    who: W,
    word: string,
    slug?: string,
  ): Promise<Named | undefined> => {
    let app = slug ? await dirOf(env).app(space, slug) : null
    if (!app || app.trashed || space.trashed) return undefined
    let hit = (await storedIn(graphAt(env, space, app, who), true))
      .find((h) => names(word, h))
    return hit && {
      stored: hit.entity.eid,
      fault: faultKey('', said(hit) || where(hit)),
      at: broke(hit).at,
      commit: null,
    }
  }

  /** Bind app failure reporting to the tracker queue and the caller's space. */
  let noted = async (
    failure: Failure,
    { env, space, app, ...at }: Omit<ReportAt, 'space' | 'app'> & {
      env: E
      space: S
      app: A
    },
  ): Promise<void> => {
    let account = await ownedBy(env, space)
    if (!env.ERRORS) throw Error('tracker intake is unavailable')
    let viewer = await viewing(env, space, at.request)
    await capture(failure, {
      ...at,
      space,
      app,
      worker: env.WORKER_NAME,
      release: env.CF_VERSION_METADATA?.id,
      environment: env.ENVIRONMENT,
      preview: previewTags(app.shows),
      previewVersion: shownVersion(app.shows),
      account,
      viewer,
      deliver: queue(env.ERRORS),
    })
    host.errored(env, app)
  }

  // The tracker's queue calls back after intake, when app_errors can read the
  // occurrence. Delivery failures propagate to the queue's retry handler.
  let repairs = async (env: E, scope: string, rows: Bundle[]) => {
    await repair(
      scope,
      rows,
      dirOf(env),
      async (space) => await ownedBy(env, space) == 'test',
      (space, person, letter) => host.send(env, space, person, letter),
      (space, app) => host.reopen(env, space, app),
    )
  }

  let liveOf = (env: E, space: S) => dirOf(env).live(space)

  // One app's store in the graph's own wire, with this caller vouched: what a
  // mark is written through, and what an open item is read out of.
  let graphAt = (env: E, space: S, app: A, who: W, send?: Send) => {
    let held: Door | undefined
    let store = () => held ??= host.store(env, space, app)
    return {
      query: (asked: Line) =>
        host.meta(store(), { ...vouched(who), 'x-yak-observe': '1' }).query(
          asked,
        ),
      // How many the stores say they marked. A store past the rows it may
      // write keeps the stamp to apply when it recovers (@yaks/api/log
      // `Pending`): nothing is marked yet, and what was asked still answers.
      mark: async (
        hits: Hit[],
        mark: 'notified' | 'archived',
        fixed?: Set<string>,
      ) => {
        let legacy = hits.filter((h) => !h.tracked)
        let tracked = hits.filter((h) => h.tracked)
        let counts = await Promise.all([
          legacy.length
            ? host.meta(store()).apply(
              legacy.map((h) => ({
                entity: { eid: h.entity.eid },
                [mark]: {},
              })),
              { ...vouched(who), ...host.kernel },
            ).then((rows) => rows.length, (e) => {
              if (e instanceof Pending) return 0
              throw e
            })
            : 0,
          tracked.length
            ? errorsAt(env, space, app, who, send).mark(
              tracked as unknown as Bundle[],
              mark,
              fixed,
            )
            : 0,
        ])
        return counts[0] + counts[1]
      },
    }
  }

  let openIn = (
    env: E,
    space: S,
    app: A,
    who: W,
    all = false,
    send?: Send,
    late?: () => void,
  ): Promise<Hit[]> =>
    open(
      graphAt(env, space, app, who, send),
      space,
      app,
      () => errorsAt(env, space, app, who, send).read(all),
      all,
      env.CLOCK,
      late,
    )

  /** Every app's open occurrences in a space, by app eid, from one read of the
   * space's tracker. A listing or a reply that spans the space reads this and
   * no app's store: an app nobody uses stays asleep, and its month's requests
   * are its visitors' alone (T-123502). The rows an app's own store keeps
   * (pre-tracker breaks, its transcripts' errors) are read where one app is
   * named: `app_errors` or an archive. */
  let trackedIn = async (
    env: E,
    space: S,
    who: W,
    all = false,
    send?: Send,
  ) => {
    let by = new Map<string, Hit[]>()
    if (space.trashed) return by
    for (let row of await errorsIn(env, space, who, send).read(all)) {
      let app = String((row.during as { app?: unknown }).app)
      by.set(app, [...by.get(app) ?? [], trackedHit(row)])
    }
    return by
  }

  /** How many breaks each app in a space has open, by app eid: what `app_list`
   * says beside each app. It asks the space's tracker once, for what a line
   * reads of each occurrence (./space-tracker.ts), so a space whose apps broke a
   * thousand times answers as fast as one whose broke once. */
  let countedIn = async (
    env: E,
    space: S,
    who: W,
    send?: Send,
  ) =>
    new Map(
      [...await trackedIn(env, space, who, true, send)]
        .map(([app, hits]) => [app, breaks(hits)]),
    )

  // Serve, then mark: what is open, and `notified` on each item that had
  // none, so the next reply is quiet about them. The mark is the platform's own
  // stamp, so it rides the kernel's door — a viewer who may read an app's breaks
  // is not thereby a writer of it.
  //
  // `all` is the difference between the two callers: `app_errors` asks for the
  // whole open list and gets it, while the rider asks for what is news and gets
  // the fresh ones only. A stale break is still stamped here — it was offered
  // and passed over, and offering it again on the next reply would be the same
  // noise a reply later.
  //
  // Named, one app is read whole ({@link openIn}). Unnamed is the rider, which
  // rides every write in the space: it reads the space's tracker once
  // ({@link trackedIn}) and wakes no app's store. An app's own rows are never
  // news to it: they are breaks from before the tracker, long since offered, or
  // its transcripts' errors, which name no version ({@link past}).
  /** Begin reading what {@link serve} will tell about this space, while a write
   * there goes on: serve asks again and is handed this reading, unless the
   * request wrote to the space's tracker in between (./space-tracker.ts, hops.ts
   * `recall`). A failure here is serve's to meet when it asks. */
  let foresee = (env: E, space: S, who: W, send?: Send) =>
    void trackedIn(env, space, who, false, send).catch(() => {})

  let serve = async (
    env: E,
    space: S,
    who: W,
    app?: A,
    all = false,
    read = trackedIn,
    apps = liveOf,
    send?: Send,
    late?: () => void,
  ) => {
    if (app) {
      return offered(
        graphAt(env, space, app, who, send),
        app,
        await openIn(env, space, app, who, all, send, late),
        all,
      )
    }
    let open = await read(env, space, who, all, send)
    if (!open.size) return []
    let each = await Promise.all(
      (await apps(env, space)).filter((a) => !a.trashed && open.has(a.eid))
        .map((a) =>
          offered(graphAt(env, space, a, who, send), a, open.get(a.eid)!, all)
        ),
    )
    return each.flat()
  }

  let archive = async (
    env: E,
    space: S,
    app: A,
    who: W,
    selection: { seen?: string[]; fixed?: string[] },
  ): Promise<number> =>
    archiveHits(
      await openIn(env, space, app, who, true),
      graphAt(env, space, app, who),
      selection,
    )

  return {
    serving,
    platformFault,
    noted,
    repairs,
    openIn,
    trackedIn,
    countedIn,
    foresee,
    serve,
    archive,
  }
}
