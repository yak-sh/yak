/**
 * A space's object: @yaks/durable-object's one class given the Operator's
 * store, composed from the space's config, with the pages on its sockets and
 * the works its alarm runs. A host lends what only its deploy knows: the
 * directory, how its modules load, its models and its channels
 * ({@link SpaceHost}).
 *
 * @module
 */
import type { Acted, Acting } from '@yaks/dashboard/updates-act'
import { queryMemory } from '@yaks/durable-object'
import { SLICE, tick } from '@yaks/durable-object/alarm'
import type { Bookmarked } from '@yaks/durable-object/bookmarks'
import { stopped } from '@yaks/durable-object/ceiling'
import { measuring, phases } from '@yaks/durable-object/measured'
import type {
  Durable,
  Opened,
  Spec,
  State as ObjectState,
} from '@yaks/durable-object/object'
import type { Clock } from '@yaks/fp'
import { type Level, writes } from '@yaks/member'
import type { Space } from '@yaks/platform/directory-types'
import { managePath } from '@yaks/platform/routes'
import { caught } from '@yaks/workerd/defects'
import { elapsed, hop } from '@yaks/workerd/hops'
import { onceRead, type Restartable } from '@yaks/workerd/worker-version'
import { alarmKept } from './operator-alarm.ts'
import type { Opened as Opening, Stores, Vectors } from './operator-durable.ts'
import type { ChannelPictures, Named, OperatorFrames } from './operator-host.ts'
import { alarmed, incarnation, standing } from './operator-incarnation.ts'
import { type Live, type LiveHost, living } from './operator-live-door.ts'
import { objectDoor } from './operator-object-door.ts'
import { type Pages, pages, type PagesHost } from './operator-pages.ts'
import {
  type Came,
  personDoor,
  type PersonLent,
  type Stored,
} from './operator-person-door.ts'
import type { ChatApps } from './operator-replies.ts'
import { emptied } from './operator-reset.ts'
import type { Operator } from './operator-runtime.ts'
import type { ReadSettings } from './operator-settings.ts'
import { slices } from './operator-slice.ts'
import type { OperatorStore } from './operator-store.ts'
import type { Part, Turn } from './operator-timing.ts'
import type { Lent as Upkeep } from './operator-upkeep.ts'
import type { Asker, Lent as Doors } from './routes.ts'

/** The slice of a `DurableObjectState` a space's object needs: what every
 * object does, its end, and the one way to empty it. Dropping the tables
 * leaves metadata behind; an object whose storage is empty ceases to exist. */
export type State = ObjectState & Restartable & {
  storage: ObjectState['storage'] & { deleteAll(): Promise<void> }
}

/** What opening a store loads of its host's, once it is needed. */
export type SpaceParts = {
  stores: Pick<Stores, 'compose' | 'plan'>
  /** what the store's `/operator/*` routes reach beyond its rows */
  doors: (
    store: OperatorStore,
    work: () => Promise<Operator>,
    armed: Doors['armed'],
    own: Partial<Doors>,
  ) => Doors
  channels: ChannelPictures
}

/** What the Operator at work tells the object it runs in. */
export type SpaceLive = Live & { timed: Durable['timed'] }

/** What a deploy lends each space's object. */
export type SpaceHost = {
  version?: string
  clock?: Clock
  parts: () => Promise<SpaceParts>
  /** the senders, bells and workers a store is lent, by its space's name */
  lends: (space?: string) => NonNullable<Opening[2]>
  vectors: (
    o: Pick<Vectors, 'arm' | 'hold'> & {
      space: () => OperatorStore
      /** the space is known and an embedder can be lent */
      ready: () => void
    },
  ) => Vectors
  /** readies what the Operator's work needs, such as provider keys */
  ready: () => Promise<unknown>
  operating: (
    store: OperatorStore,
    live: SpaceLive,
    space?: string,
  ) => Promise<Operator>
  give: (operator: Operator) => Promise<Awaited<ReturnType<Upkeep['give']>>>
  /** the phone calls waiting on a session's words */
  calls: (store: OperatorStore) => ReturnType<LiveHost['calls']>
  assets: PersonLent['assets']
  threaded: PersonLent['threaded']
  // The directory.
  at: Upkeep['at']
  /** the space as the directory's copy may answer it */
  stands: (space: string) => Promise<Space | null | undefined>
  seat: PersonLent['seat']
  named: Named
  /** whether a person holds one app's content in the space */
  contentAccess: (
    space: string,
    app: string,
    person: string,
  ) => Promise<boolean>
  present: PagesHost['present']
  /** tells the directory when the space's alarm is due */
  tellAlarm: (space: string, at: string | null) => Promise<boolean>
  // What its pages draw.
  mentions: PersonLent['mentions']
  update: (
    store: OperatorStore,
    held: Asker,
    acting: Acting,
  ) => Promise<Acted>
  sentSources?: OperatorStore['sentSources']
  numberSince?: OperatorStore['numberSince']
  logos: NonNullable<OperatorStore['logos']>
  chatApps: (space: Space) => ReturnType<ChatApps>
  settings: (
    store: OperatorStore,
    space: string,
  ) => Promise<ReadSettings | undefined>
  /** what the store's own passes read beside the directory */
  upkeep: () => Omit<Upkeep, 'at' | 'give' | 'bookmark'>
  record: (turn: Turn, ...parts: Part[]) => void
}

// What `make` makes, held by the caller, unless the object was stopped making
// it: then `forget` drops it, so the first call after the window makes it
// again. Any other failure stands.
let unstopped = <T>(forget: () => void, make: () => Promise<T>): Promise<T> => {
  let made = make()
  made.catch((e) => stopped(e) && forget())
  return made
}

/** The spec of a space's object, given what its deploy lends. */
export let spaceObject = (host: SpaceHost) => (object: Durable): Spec => {
  let ctx = object.ctx as State, name = ctx.id?.name
  let hold = (work: Promise<unknown>) => ctx.waitUntil?.(work)
  let arm = (at: number) => object.clock.arm(at)
  let parts = async () => {
    let [own, compose, owing, api, watches, tasks, upkeep] = await Promise.all([
      host.parts(),
      import('@yaks/durable-object/compose'),
      import('./operator-owing.ts'),
      import('./operator-api.ts'),
      import('./operator-watches.ts'),
      import('./operator-tasks.ts'),
      import('./operator-upkeep.ts'),
    ])
    return { own, compose, owing, api, watches, tasks, upkeep }
  }

  // What this incarnation made: its store, once the object is open; what the
  // pages watching are told; and the Operator, whose code (its model, its
  // tools, its harness) is loaded for what it runs, never for a read.
  let stored: Stored | undefined
  let frames: OperatorFrames | undefined
  let operator: Promise<Operator> | undefined
  let opening = false
  let arming: Promise<void> | undefined
  let revivals = 0
  // When each request its store's routes answer came, for what it cost.
  let arrivals = new WeakMap<Request, Came & { awake: number }>()

  let open = async (): Promise<Stored> => {
    await object.open()
    return stored!
  }
  // The space this object is: its own name, or what its store says.
  let space = async (): Promise<string | undefined> => {
    if (name) return name
    let { spaceOf } = await import('./operator-root.ts')
    return await spaceOf((await open()).store)
  }
  // Whether the space stands (./operator-incarnation.ts).
  let stands = () =>
    standing({
      name,
      // An older alarm can arrive without the object's name.
      kept: space,
      at: host.stands,
      arm,
      report: (error) => caught(error, { request: 'operator admission' }),
    })

  // The alarm's works and each frame a page's socket sends, named when they
  // held the object (bug 39d70e26).
  let measured = measuring(() => object.ceiling)
  // When the Operator's work stops starting runs.
  let sliced = slices({
    ready: () => work(),
    arm,
    hold,
    report: (e) => caught(e, { request: 'operator effects' }),
  })
  // What this incarnation takes up from the one before it, and the answers it
  // is giving meanwhile.
  let life = incarnation({
    stands,
    hold,
    report: (e, during) => caught(e, { request: `operator ${during}` }),
  })
  // What the object's large reads hold together, through body delivery: a
  // conversation, which can retain transcript rows, helper histories and its
  // rendered reply at once, and the admin's queries, whose answer has no
  // bound of its own. An unbounded one read whole was more than the isolate
  // could hold, and it was reset with every request it served.
  let reads = queryMemory(() => ctx.storage, onceRead, {
    admitting: (wait) => elapsed('admission_wait', wait),
  })
  let alarm = alarmKept({
    kv: () => ctx.storage.kv,
    // Never opens the store only to say when its alarm is due.
    space: async () => name ?? (opening ? await space() : undefined),
    tell: host.tellAlarm,
    hold,
    report: (error) => caught(error, { request: 'tell alarm', space: name }),
  })

  // The level `person`'s seat in the space gives them now, an
  // administrator's read as an owner's: null for none.
  let level = async (
    eid: string,
    person: string,
    administrative: boolean,
  ): Promise<Level | null> => {
    let access = await host.seat(eid, person, administrative)
    if (!access.space) return null
    return administrative ? 'owner' : access.role ?? null
  }

  // What taking in the words of `turn` cost.
  let took: PersonLent['took'] = (turn, space, { arrived, cold, awake }) =>
    host.record({ turn, space }, {
      phase: 'wake store',
      at: arrived,
      ms: awake - arrived,
      name: cold ? 'cold' : 'warm',
    }, {
      phase: 'store intake',
      at: awake,
      ms: Date.now() - awake,
    })

  // The pages on its sockets, and the browsers people lend the Operator
  // through them. A socket outlives the seat it was opened with, so each
  // stands by the seat as it is now.
  let paged: Pages = pages({
    sockets: () => ctx.getWebSockets(),
    space,
    stands: async (held) =>
      writes(await level(held.space, held.person, !!held.administrative)),
    present: host.present,
    working: () => !!operator,
    warm: async (person) => (await work()).warm(person),
    run: (named, run) =>
      measured(
        'yak operator socket work',
        named,
        () => object.timed(named, run),
      ),
    hold,
    report: (e) => caught(e, { request: 'operator warm' }),
    clock: host.clock,
  })

  // What a step tells this object, and the browsers it asks: the Operator's
  // here, and a worker's over the door.
  let live = (store: OperatorStore): Live =>
    living({
      frames: frames!,
      browsers: paged.browsers,
      calls: () => host.calls(store),
      // A frame is drawn behind its step, outside the drain's own meter
      // (bug 39d70e26).
      draw: (session, draw) =>
        measured(
          'yak operator socket work',
          `frame ${session}`,
          () => object.timed('frame', draw),
        ),
      replied: (turn, session, frame) =>
        host.record({ turn, session, space: name }, {
          phase: 'first reply frame',
          key: `reply frame|${session}|${frame.at}`,
          ...frame,
        }),
      report: (e, to) => caught(e, { request: `operator ${to}` }),
    })

  let work = async (): Promise<Operator> => {
    await host.ready()
    return operator ??= unstopped(
      () => operator = undefined,
      async () => {
        let { store } = await open()
        return host.operating(
          store,
          { timed: object.timed, ...live(store) },
          name,
        )
      },
    )
  }

  let give = async () => host.give(await work())
  let kept = (): Upkeep => ({
    ...host.upkeep(),
    at: host.at,
    give,
    bookmark: () => (ctx.storage as Bookmarked).getCurrentBookmark!(),
  })

  let people = personDoor({
    open,
    press: work,
    kernel: { work, give },
    armed: () => arming,
    seat: host.seat,
    reads,
    threaded: host.threaded,
    draw: async (read, held, args, threaded, paint) => {
      let [{ conversationRead }, { channels }] = await Promise.all([
        import('./operator-host.ts'),
        host.parts(),
      ])
      return conversationRead(read, held, args, threaded, paint, channels)
    },
    assets: host.assets,
    update: host.update,
    mentions: host.mentions,
    took,
  })

  let door = objectDoor({
    ctx: () => ctx,
    notes: () => object.notes,
    space: () => name,
    opened: () => opening,
    open,
    warm: async () => void await (await parts()).own.stores.plan(),
    live,
    people,
    reads,
    life: () => life,
    stands,
    armed: () => arming,
    clock: () => object.clock,
    ringing: () => object.ringing,
    alarm: () => alarm,
    stop: () => object.ceiling.refusal(false),
    // Half of each window, so the rest is left to the people in the space.
    pace: () => object.ceiling.under(0.5),
    revived: () => void revivals++,
    // The space was deleted: what its Operator keeps lives in this object's
    // SQLite and nowhere else. Emptied again, an empty object stays so, since
    // a delete that died halfway is finished by asking again. Its sockets are
    // left: a page still holding one is refused at its next request. What was
    // opened knew the file before, so it goes too, for a stand-in that cannot
    // restart; the runtime's incarnation ends once this has answered.
    wipe: async () => {
      life.forget()
      await emptied(ctx.storage)
      operator = stored = frames = undefined
      opening = false
      object.reopen()
    },
    came: (request, came) => void arrivals.set(request, came),
    version: () => host.version,
  })

  // What the store holds once its graph is bound: its routes' doors, its
  // pages and what its commits stir.
  let furnish = async (
    store: OperatorStore,
    { own, owing, api, watches, tasks, upkeep }: Awaited<
      ReturnType<typeof parts>
    >,
  ): Promise<Stored> => {
    store.logos = host.logos
    store.sentSources = host.sentSources
    store.numberSince = host.numberSince
    owing.owing(store.fx, work)
    store.lend(own.doors(store, work, () => arming, {
      took: (request, turn, space) => {
        let came = arrivals.get(request)
        if (came) took(turn, space, came)
      },
    }))
    await upkeep.opening(store)
    // A commit here wakes those waiting on this store's commits, and stirs
    // the subscriptions over it, one stir at a time: one under way already
    // looks after the commit.
    let stirring = false
    store.g.use(watches.ownCommits((changes) => {
      let due = tasks.tasksChanged(store, changes)
      if (due) hold(arm(due))
      people.stirred()
      if (stirring) return
      stirring = true
      hold(
        import('./operator-schedules.ts')
          .then(({ heard }) => heard(store, true))
          .then((at) => at == null ? undefined : arm(at))
          .catch((e) => caught(e, { request: 'operator subscriptions' }))
          .finally(() => stirring = false),
      )
    }))
    let [{ spaceOf }, { paintWith }, { operatorFrames }] = await Promise.all([
      import('./operator-root.ts'),
      import('./operator-render.ts'),
      import('./operator-host.ts'),
    ])
    let here = async () => {
      let eid = name ?? await spaceOf(store)
      return eid ? await host.at(eid) : null
    }
    store.chatApps = async () => {
      let space = await here()
      return space ? await host.chatApps(space) : new Map()
    }
    // Its conversations as their pages watch them, drawn with the Operator's
    // name and where a conversation opens.
    frames = operatorFrames(
      store,
      host.named,
      async () => {
        let space = await here()
        return space
          ? {
            called: space.operator,
            slug: space.slug,
            opens: managePath('operator', space.slug),
            threaded: host.threaded(space.eid),
          }
          : {}
      },
      paintWith(host.assets),
      own.channels,
    )
    // Its pages' reads and writes through @yaks/api, whose sockets the
    // runtime kept while the object was away are watching again.
    let door = api.operatorApi(store, ctx, {
      talks: frames.talks,
      settings: (eid) => host.settings(store, eid),
      clock: host.clock,
      hold,
      arm,
      seat: async (person, administrative, app) => {
        let space = await spaceOf(store)
        if (!space) return null
        if (app) {
          return await host.contentAccess(space, app, person) ? 'editor' : null
        }
        return level(space, person, administrative)
      },
      report: (e) => caught(e, { request: 'operator socket' }),
    })
    door.wake()?.catch((e) => caught(e, { request: 'operator socket' }))
    return { store, named: host.named, door }
  }

  let works = (
    store: OperatorStore,
    door: Stored['door'],
    upkeep: typeof import('./operator-upkeep.ts').upkeep,
  ): Opened['works'] => ({
    // The alarm drains owed work in this slice. A wake's extra arm is for the
    // caller that starts work outside an alarm.
    owed: () => {
      life.forget()
      return null
    },
    // The runs its workers have not come for, rung for again.
    workers: () => store.fx.ring(),
    sockets: () => door.renew(),
    ...upkeep(store, kept()),
    // The vectors its recall ranks by meaning, drained behind the object's
    // own work (@yaks/embedding `sleeper`).
    vectors: () => {
      store.vectors?.run()
      return store.vectors?.retry() ?? null
    },
    drain: async (until) => {
      let [{ drain }, { watching }] = await Promise.all([
        import('./operator-drain.ts'),
        work(),
      ])
      // The rows each phase read, summed by name over the drain: a drain
      // whose own rows were 394k logged no phase past HEAVY (bug 39d70e26),
      // so many light passes (a child's report each) add up somewhere this
      // names.
      let read = phases()
      try {
        return await drain(
          store,
          sliced.open(until),
          watching,
          (phase, run) =>
            measured(
              'yak operator drain phase',
              phase,
              () => object.timed(`drain ${phase}`, async () => await run()),
              (rows) => read.add(phase, rows),
            ),
          (run) => sliced.beside(store, run),
        )
      } finally {
        read.end('yak operator drain phases')
      }
    },
  })

  let report = (e: unknown, entry: string) =>
    caught(e, { request: `operator ${entry}` })

  let compose = async (): Promise<Opened> => {
    let starting = Date.now()
    let loaded = await elapsed('operator_modules_wait', parts)
    let store!: OperatorStore
    let drive = () => sliced.drive(store)
    let { config, load, composing, made } = loaded.own.stores.compose(
      ctx.storage,
      {
        version: host.version,
        // A run given up on names the store that holds its row and target.
        // A wake can have no space in its request tags, and single-owner
        // claims don't record a lease owner.
        report: (e, { handler, event, tags }) =>
          caught(e, {
            ...tags,
            ...name ? { space: name } : {},
            request: 'operator effects',
            handler,
            effect_run: tags ? event?.entity.eid : undefined,
          }),
        // A running Operator takes new words beside its step. When a cold
        // write starts the Operator, the caller wakes it after receiving the
        // receipt. Keep a durable alarm in case that caller disappears.
        nudge: () => {
          arming = life.nudge({ working: !!operator, drive, arm, slice: SLICE })
        },
        keep: hold,
      },
      { space: name, ...host.lends(name) },
      host.vectors({
        space: () => store,
        arm,
        hold,
        ready: () => store.vectors?.run(),
      }),
    )
    let binding = Date.now()
    let spec = loaded.compose.composed(config, load, {
      ...composing,
      report,
      door: async (bound, _object, rows) => {
        store = made(bound, rows)
        hop('operator_open_wait', Date.now() - binding)
        stored = await furnish(store, loaded)
        // An incarnation takes up what the one before it left: a step a
        // deploy reset under its reply runs again at once, on the wake its
        // first request's caller sends once it has the answer, rather than
        // whenever the person next says something. Worked, not only armed: an
        // alarm the reset cut off can hold the next one back for minutes.
        life.owe(() => {
          arming = arm(Date.now())
          drive()
        })
        hop('operator_boot_wait', Date.now() - starting)
        let { door } = stored
        return {
          admit: paged.admit,
          live: () => door,
          frame: paged.frame,
          closed: paged.closed,
          works: works(store, door, loaded.upkeep.upkeep),
        }
      },
    })
    return await spec.open!(object)
  }

  return {
    kind: 'space',
    noting: { clock: host.clock },
    front: door.fetch,
    open: async () => {
      opening = true
      try {
        return await compose()
      } catch (e) {
        opening = false
        throw e
      }
    },
    report,
    // What each frame a page's socket sends read, by its kind.
    around: (entry, run) =>
      entry.startsWith('ws ')
        ? measured('yak operator socket work', entry, run)
        : run(),
    // The alarm answers once its slice is under way, held by the object: one
    // still open when its object is reset holds back every alarm after it
    // until Cloudflare gives up on it, fourteen minutes for Jeff's (T-145428).
    alarm: {
      gate: (ring) =>
        alarmed({
          revivals: () => revivals,
          stands,
          ring,
          clear: () => object.clock.clear(),
        }),
      changed: alarm.changed,
      keep: ctx.waitUntil && ((work) => ctx.waitUntil!(work)),
      // A person's tool call waited seconds behind the alarm's works run back
      // to back (bug c02ee7b4), so the Operator yields between them. A clock
      // that passes pauses at once, as a test kernel's does, passes these too.
      pause: () => host.clock?.pause?.(0) ?? tick(),
      // Which work held the object (bug c02ee7b4): by what it awaited, and by
      // the rows it read. The clock moves only on I/O, so a work that only
      // computed over the object's own SQLite measures 0 ms here, and its
      // rows are what name it.
      around: (named, run) => measured('yak operator alarm work', named, run),
    },
  }
}
