// What broke that the person's agent has not heard yet (D-32318 §Errors,
// T-32362): the open `exception` and `error` entities across a space's app
// tracker, one line each, and the mark that they were served. Published ids
// from before the tracker still translate through their original app stores. The comms bus
// in this graph stamps `notified` on each line it delivers (client.ts
// notices()); this does the same, so an item rides one reply and then only
// `app_errors` shows it again. Open means not `archived`: only the agent
// explicitly archiving it ({@link archive}) ends it.
// Reads and marks go through the store's own doors with the caller vouched,
// never SQL; the apps of a space come from the directory part. The same
// rows are the `app_errors` answer, one line each.
import { previewTags, repair, shownVersion } from './app-recovery.ts'
import { broke, type Hit, trackedHit } from '@yaks/tracker/app-hit'
import {
  type Failure,
  mirrorFault,
  noted as capture,
  type ReportAt,
} from '@yaks/tracker/app-report'
import { breaks, names } from '@yaks/tracker/unseen'
import {
  archive as archiveHits,
  offered,
  openIn as open,
} from '@yaks/tracker/app-errors'
import { newsBlock } from './platform-news.ts'
import type { Line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { addressId } from '@yaks/id'
import type { App, Space } from './directory-types.ts'
import type { Who } from './caller.ts'
import type { Door } from '@yaks/durable-object/door'
import type { Directory } from './directory-client.ts'
import type { Host } from './host.ts'
import { vouched } from './caller.ts'
import { KERNEL, metaOf } from './meta.ts'
import { divided, gauged, level } from './standing.ts'
import { unmeasured } from './budget.ts'
import { monthOf } from './meter.ts'
import { holding } from './space-held.ts'
import { caught } from '@yaks/workerd/defects'
import { Pending } from '@yaks/api/log'
import { faultOf, queue } from '@yaks/tracker/report'
import { errorsAt, errorsIn, type Send, type Tracking } from './app-errors.ts'

/** The bindings an app's breaks are reported and read through. */
export type Watched = Host & Tracking & {
  ERRORS?: Parameters<typeof queue>[0]
  WORKER_NAME?: string
  CF_VERSION_METADATA?: { id: string }
  ENVIRONMENT?: string
  CLOCK?: Parameters<typeof open>[5]
}

type Letter = Parameters<Parameters<typeof repair>[4]>[2]

/** What a host lends: its directory, its stores and who is looking. */
export type UnseenHost<E extends Watched> = {
  directory: (env: E) => Directory
  /** the directory read with nothing kept from a moment ago */
  budgets: (env: E) => Directory
  store: (env: E, space: Space, app: App) => Door
  stamp: (env: E, body: { entities: Bundle[] }) => Promise<unknown>
  /** the person signed in to this space on a request */
  viewer: (
    env: E,
    space: Space,
    request: Request,
  ) => Promise<string | null | undefined>
  /** note that an app's code reported an error */
  errored: (env: E, app: App) => void
  /** hand a break to the space's Operator, as the person */
  send: (
    env: E,
    space: Space,
    person: string,
    letter: Letter,
  ) => Promise<unknown>
}

/** An app's breaks as one host reports, reads and says them. */
export type Unseen<E extends Watched> = {
  serving: (env: E, space: Space, app: App) => Promise<number | null>
  platformFault: (env: E, space: Space, who: Who, word: string) => Promise<
    | {
      occurrence: string
      fault: string
      at?: string
      commit: string | null
    }
    | undefined
  >
  noted: (
    failure: Failure,
    at: Omit<ReportAt, 'space' | 'app'> & { env: E; space: Space; app: App },
  ) => Promise<void>
  repairs: (env: E, scope: string, rows: Bundle[]) => Promise<void>
  openIn: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    all?: boolean,
    send?: Send,
    late?: () => void,
  ) => Promise<Hit[]>
  trackedIn: (
    env: E,
    space: Space,
    who: Who,
    all?: boolean,
    send?: Send,
  ) => Promise<Map<string, Hit[]>>
  countedIn: (
    env: E,
    space: Space,
    who: Who,
    send?: Send,
  ) => Promise<Map<string, number>>
  foresee: (env: E, space: Space, who: Who, send?: Send) => void
  serve: (
    env: E,
    space: Space,
    who: Who,
    app?: App,
    all?: boolean,
    read?: Unseen<E>['trackedIn'],
    apps?: (env: E, space: Space) => Promise<App[]>,
    send?: Send,
    late?: () => void,
  ) => ReturnType<typeof offered>
  archive: (
    env: E,
    space: Space,
    app: App,
    who: Who,
    selection: { seen?: string[]; fixed?: string[] },
  ) => Promise<number>
  news: (env: E, space: Space, how?: string) => Promise<string>
  ceiling: (env: E, space: Space, roster?: Promise<App[]>) => Promise<string>
}

export let unseen = <E extends Watched>(host: UnseenHost<E>): Unseen<E> => {
  let dirOf = host.directory

  // The version the app is serving, read through the directory's fresh app
  // roster. The App the request was routed with is the fallback: a directory
  // that cannot answer must not swallow the break.
  let serving = async (env: E, space: Space, app: App) => {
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
  let ownedBy = async (env: E, space: Space): Promise<string | undefined> => {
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
  let viewing = async (env: E, space: Space, request?: Request) => {
    if (!request) return undefined
    try {
      return await host.viewer(env, space, request) ?? undefined
    } catch (why) {
      caught(why, { request: 'read who saw a break' })
      return undefined
    }
  }

  /** The occurrence in a space's tracker a word names (its handle as its line
   * says it, or its eid), and the fault its platform copy ({@link
   * seenByPlatform}) groups by there: what a report about the same failure
   * files under to join that bug. Undefined where the word names nothing. */
  let platformFault = async (
    env: E,
    space: Space,
    who: Who,
    word: string,
  ): Promise<
    {
      occurrence: string
      fault: string
      at?: string
      commit: string | null
    } | undefined
  > => {
    // A tracked occurrence answers only to its eid or its handle ({@link
    // names}), both the start of its eid, so the tracker is asked for those
    // eids alone.
    let hex = addressId(word).replace(/^#/, '').replaceAll('-', '')
    if (!/^[0-9a-f]{6,64}$/i.test(hex)) return undefined
    let rows = await errorsIn(env, space, who).starting(hex)
    let row = rows.find((r) => names(word, trackedHit(r)))
    if (!row) return undefined
    let { tags = {}, at, commit } = row.error as {
      tags?: Record<string, string>
      at?: string
      commit?: string
    }
    let { message } = broke(trackedHit(row))
    let app = (row.during as { app?: string } | undefined)?.app
    return {
      occurrence: row.entity.eid,
      fault: mirrorFault(message ?? '', tags, app) ?? faultOf(row),
      at,
      commit: commit ?? null,
    }
  }

  /** Bind app failure reporting to the tracker queue and the caller's space. */
  let noted = async (
    failure: Failure,
    { env, space, app, ...at }: Omit<ReportAt, 'space' | 'app'> & {
      env: E
      space: Space
      app: App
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
    )
  }

  let appsOf = (env: E, space: Space) => dirOf(env).apps(space)
  let liveOf = (env: E, space: Space) => dirOf(env).live(space)

  // One app's store in the graph's own wire, with this caller vouched: what a
  // mark is written through, and what an open item is read out of.
  let graphAt = (env: E, space: Space, app: App, who: Who, send?: Send) => {
    let held: Door | undefined
    let store = () => held ??= host.store(env, space, app)
    return {
      query: (asked: Line) =>
        metaOf(store(), { ...vouched(who), 'x-yak-observe': '1' }).query(asked),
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
            ? metaOf(store()).apply(
              legacy.map((h) => ({
                entity: { eid: h.entity.eid },
                [mark]: {},
              })),
              { ...vouched(who), ...KERNEL },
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
    space: Space,
    app: App,
    who: Who,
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
    space: Space,
    who: Who,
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
   * reads of each occurrence (app-errors.ts), so a space whose apps broke a
   * thousand times answers as fast as one whose broke once. */
  let countedIn = async (
    env: E,
    space: Space,
    who: Who,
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
   * request wrote to the space's tracker in between (app-errors.ts, hops.ts
   * `recall`). A failure here is serve's to meet when it asks. */
  let foresee = (env: E, space: Space, who: Who, send?: Send) =>
    void trackedIn(env, space, who, false, send).catch(() => {})

  let serve = async (
    env: E,
    space: Space,
    who: Who,
    app?: App,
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
    space: Space,
    app: App,
    who: Who,
    selection: { seen?: string[]; fixed?: string[] },
  ): Promise<number> =>
    archiveHits(
      await openIn(env, space, app, who, true),
      graphAt(env, space, app, who),
      selection,
    )

  // What yaks.app changed that bears on the space's apps, said once
  // (@yaks/platform/platform-news): the words wait on the space's row until a
  // connected agent's write here carries them, which takes them off. The read is
  // the space row the call already holds; only a space with news writes.
  let news = async (env: E, space: Space, how?: string) => {
    if (!space.news) return ''
    await host.stamp(env, {
      entities: [{ entity: { eid: space.eid }, platform_news: null }],
    })
    return newsBlock(space.news, how)
  }

  // Where the space stands against its ceilings, said once (T-32758), in the
  // line app_list says for the space (@yaks/platform/standing `gauged`). It rides
  // this channel because it is the same kind of news as a break — something the
  // agent has to know and nobody said — and it wears the same mark: `notified`,
  // here on the space itself, cleared by the hourly sweep when the standing moves
  // (usage.ts). So the agent hears a line when it is news, and not on every reply
  // after. Nothing is said while a space is under 80% of every ceiling. Near a
  // stored one, it also says what each app holds of it (@yaks/platform/space-held), since what to
  // delete is the agent's next question. An app in the trash counts against no
  // app ceiling (tools.ts `app_new`), but its data and files count until it is
  // erased. The space's apps out of the trash are read unless the caller has
  // them (agent.ts `answered`), and not at all once it has been told; those in
  // it only when what each app holds is said.
  let ceiling = async (
    env: E,
    space: Space,
    roster?: Promise<App[]>,
  ) => {
    if (space.told) return ''
    let live = await (roster ?? liveOf(env, space))
    let alive = live.filter((a) => !a.trashed).length
    let now = new Date()
    if (level(space, alive, now) == 'ok') return ''
    let apps = await appsOf(env, space)
    let dir = host.budgets(env)
    let [paying, unsure] = await Promise.all([
      dir.withBudget(space),
      unmeasured((q) => dir.read(q), monthOf(now), 'space', [space.eid]),
    ])
    await host.stamp(env, {
      entities: [{ entity: { eid: space.eid }, notified: {} }],
    })
    return [
      `\n\n## ceiling\n${space.slug}: ${
        gauged(paying, alive, now, env, undefined, unsure.get(space.eid))
      }`,
      ...divided(space, alive, holding(space, apps), now),
    ].join('\n')
  }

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
    news,
    ceiling,
  }
}
