// A store's schedule: its wakes fire from its own alarm, which is armed for
// the next instant its rows owe. Nothing beats over all stores, so one that
// holds no schedule sleeps. The host lends its graph, its one alarm, its
// workers' bell and its start.
import { earliest } from '@yaks/durable-object/alarm'
import { wakeRefusals } from '@yaks/durable-object/wake-refusals'
import type { ApplyOpts, Bundle, Graph } from '@yaks/graph'
import { soonest, tick, type Ticked } from '@yaks/wake'
import { type Alarm, armed } from '@yaks/wake/cloudflare'
import { apart } from '@yaks/workerd/hops'
import { alarmRecovery } from './alarm-recovery.ts'

type At = number | null

/** What a store lends its schedule. */
export type StoreScheduleHost = {
  now: () => number
  /** how long a refused occurrence waits, in ms */
  retry: number
  yielded: () => Promise<void>
  graph: () => Graph
  read: Graph['read']
  /** the kernel's own write: a firing is the server's, not a person's */
  write: (bundles: Bundle[], opts?: ApplyOpts) => Promise<Bundle[]>
  storage: () => Alarm
  /** set the object's alarm, keeping one already set sooner */
  set: (at: number) => Promise<unknown>
  /** whether the alarm is running now */
  ringing: () => boolean
  dormant: () => boolean
  /** whether a dormant store was let in for its mover */
  moving: () => boolean
  /** whether its full start has begun */
  starting: () => boolean
  /** ring the workers; answers when their next run is due */
  ring: () => Promise<At>
  /** the next instant owed by anything but its wakes and workers */
  owes: (now: number) => Promise<At>
  /** the directory's record of this alarm */
  telling: {
    arms: (at: number) => Promise<void>
    says: (held: () => Promise<At>) => Promise<void>
  }
  /** whether the directory lists this store */
  known: () => boolean
  /** whether arming it is told: an open app store's is */
  tells: () => boolean
  awake: () => boolean | Promise<boolean>
  /** ms until a stopped store's window ends */
  stopped: () => number | null | undefined
  start: (request?: Request) => Promise<void>
  /** whether the store holds a graph yet */
  slotted: () => boolean
  /** the answer of a store whose start was refused */
  refused: () => Response | undefined
  /** join the store's work; answers how to leave it */
  enter: () => Promise<() => void>
  profiled: (run: () => Promise<Ticked>) => Promise<Ticked>
  broke: (what: string, error: unknown) => Promise<void>
  keep: (work: Promise<void>) => void
  report: (error: unknown, request: string) => void
}

export type StoreSchedule = {
  /** point the alarm at an instant, in ms since the epoch */
  arm: (at: At | undefined, reason?: string) => Promise<void>
  /** the same, for the instant a row names */
  armAt: (at: unknown) => void | Promise<void>
  /** the graph as the clock reads and writes it */
  firing: Pick<Graph, 'read' | 'apply'>
  recovery: ReturnType<typeof alarmRecovery>
  /** fire what is due, and answer when the next wake is */
  wakes: () => Promise<At>
  /** fire the wakes due at `now`, then arm for the next instant owed */
  tick: (now: number) => Promise<Ticked>
  /** answer the directory's hourly check */
  check: (request: Request) => Promise<Response>
}

export let storeSchedule = (host: StoreScheduleHost): StoreSchedule => {
  // Each refused wake's streak, reported once it lasts.
  let refusals = wakeRefusals()

  let tell = (at: number) => {
    if (!host.tells()) return
    // The alarm is set by now: storage failing here is this work's to report,
    // never the arming's.
    host.keep(
      apart(async () => {
        if (host.known()) await host.telling.arms(at)
      }).catch((error) => host.report(error, 'tell alarm')),
    )
  }

  // A dormant store arms nothing but the mover it was let in for: the
  // directory wakes it.
  let arm: StoreSchedule['arm'] = async (at, reason = 'wake') => {
    if (
      (host.dormant() && !(host.moving() && reason == 'mover')) ||
      at == null || !Number.isFinite(at)
    ) return
    await host.set(at)
    tell(at)
  }

  let firing: StoreSchedule['firing'] = {
    read: (q, o) => host.read(q, o),
    apply: (b, o) => host.write(b as Bundle[], o),
  }

  let work = async (now: number): Promise<At> =>
    earliest(await soonest(host.graph(), now), await host.ring())

  // What a tick arms after it has fired, and what a new incarnation arms again
  // when the runtime lost the alarm. It is read from recorded rows, never
  // derived again on an incarnation.
  let owed = async (now: number, known?: At): Promise<At> =>
    earliest(
      known === undefined ? await work(now) : known,
      await host.owes(now),
    )

  let recovery = alarmRecovery({
    graph: host.graph,
    now: host.now,
    yield: host.yielded,
    armed: (now) => armed(host.storage(), now),
    ringing: host.ringing,
    dormant: host.dormant,
    starting: host.starting,
    work,
    owed,
    arm,
    apart,
    keep: host.keep,
    report: host.report,
  })

  // A refused occurrence stays due, and nothing else will touch its row, so
  // the store comes back for it. Its reason goes to the store's break log.
  let fire = async (now: number): Promise<Ticked> => {
    let fired = await tick(firing, now)
    for (let { entity } of fired.fired) refusals.fired(entity.eid)
    for (let { wake, error } of fired.refused) {
      let eid = wake.entity.eid
      let failure = refusals.refused(eid, error, now)
      if (failure != null) await host.broke(`wake ${eid}`, failure)
    }
    return fired
  }
  let again = (fired: Ticked, now: number) =>
    fired.refused.length ? now + host.retry : null

  let within = async <T>(run: () => Promise<T>): Promise<T> => {
    let leave = await host.enter()
    try {
      return await run()
    } finally {
      leave()
    }
  }

  return {
    arm,
    armAt: (at) => typeof at == 'string' ? arm(Date.parse(at)) : undefined,
    firing,
    recovery,
    wakes: async () => {
      let now = host.now()
      let fired = await fire(now)
      return earliest(await soonest(host.graph(), now), again(fired, now))
    },
    tick: async (now) => {
      if (!await host.awake()) return { fired: [], refused: [] }
      // A stopped store's wakes fire once its window ends, from the alarm.
      let wait = host.stopped()
      if (wait) {
        await arm(host.now() + wait, 'stopped')
        return { fired: [], refused: [] }
      }
      await host.start()
      return host.profiled(() =>
        within(async () => {
          let fired = await fire(now)
          await arm(earliest(await owed(now), again(fired, now)))
          return fired
        })
      )
    },
    // A store that holds an alarm answers without starting; one that holds
    // none starts, which recovers a lost one.
    check: async (request) => {
      let held = async () =>
        host.ringing() ? host.now() : await armed(host.storage(), host.now())
      if (await held() == null || !host.slotted()) {
        await host.start(request)
        let refused = host.refused()
        if (refused) return refused
        await within(recovery.full)
      }
      if (host.known()) await host.telling.says(held)
      return new Response(null, { status: 204 })
    },
  }
}
