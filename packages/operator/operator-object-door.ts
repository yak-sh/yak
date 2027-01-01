/**
 * Every request a space's Operator's object is sent: the kernel's own (what
 * its store is asked, its workers' runs, its alarm, its end and its restore),
 * the routes of its plugins, and what people ask through its store's `/api`.
 * The kernel vouches for who asks, as it vouches for a store request: the
 * object is never reached from the internet.
 *
 * @module
 */
import { refuse } from '@yaks/api/refuse'
import { CHECK_ALARM } from '@yaks/directory/store-alarm'
import type { queryMemory, State } from '@yaks/durable-object'
import type { Alarms, Clock } from '@yaks/durable-object/alarm'
import {
  type Bookmarked,
  bookmarks,
  RESTORING,
} from '@yaks/durable-object/bookmarks'
import type { Notes } from '@yaks/durable-object/notes'
import { COPY, copying } from '@yaks/durable-object/copy-door'
import { type DurableStorage, freely } from '@yaks/durable-object/sql'
import { WAKE, WARM } from '@yaks/store/door'
import { caught, refusing, stopped } from '@yaks/workerd/defects'
import { reported, type Tally, tallying } from '@yaks/workerd/hops'
import { headed } from '@yaks/workerd/upgrade'
import {
  onceRead,
  restart,
  type Restartable,
} from '@yaks/workerd/worker-version'
import { type AlarmKept, checkOperatorAlarm } from './operator-alarm.ts'
import { GRAPH } from './operator-graph.ts'
import { type Incarnation, OWED } from './operator-incarnation.ts'
import { kernelDoor } from './operator-kernel-door.ts'
import type { Live } from './operator-live-door.ts'
import type { Came, PersonDoor, Stored } from './operator-person-door.ts'
import { wipedAnswer } from './operator-reset.ts'
import { kernelOnly, SPACE } from './operator-seat.ts'
import type { OperatorStore } from './operator-store.ts'
import { CLAIM, workerAsked, workerDoor } from './operator-worker-door.ts'

/** What an object lends its door. What the object makes as it is first needed
 * is asked for, never held. */
export type ObjectLent = {
  ctx: () => Restartable & Pick<State, 'id'> & {
    storage: DurableStorage & Alarms
  }
  /** the bookmarks the object noted of itself */
  notes?: () => Notes | undefined
  /** the space the object is, where the runtime names it */
  space: () => string | undefined
  /** whether its store is open, or being opened */
  opened: () => boolean
  open: () => Promise<Stored>
  /** loads what opening a store needs, opening none */
  warm: () => Promise<void>
  /** what the object holds live, for a step run outside it */
  live: (store: OperatorStore) => Live
  people: PersonDoor
  /** bounds what the object's large reads hold in memory together */
  reads: ReturnType<typeof queryMemory>
  life: () => Incarnation
  /** whether the space stands (./operator-incarnation.ts `standing`) */
  stands: () => Promise<boolean | undefined>
  /** the alarm a write armed */
  armed: () => Promise<void> | undefined
  clock: () => Pick<Clock, 'arm' | 'renew'>
  /** whether the alarm is being handled now */
  ringing: () => boolean
  alarm: () => AlarmKept
  /** why the object takes no work now, where it is stopped */
  stop: () => unknown
  /** how long rows copied in should wait before more of them, in ms */
  pace: () => number
  /** the space was restored: an alarm under way leaves the object awake */
  revived: () => void
  /** empties the object */
  wipe: () => Promise<void>
  /** hears when a request to its store's routes came */
  came: (request: Request, came: Came & { awake: number }) => void
  /** the version the object runs */
  version: () => string | undefined
}

// The doors of the store's @yaks/api (./operator-api.ts), outside
// `/operator/`: an object on code from before them reads none of them as an
// Operator request it would run.
let API = /^\/api\/(apply|query|vocab|ws|waiting\/ws)$/

let no = (status: number, message: string) =>
  Response.json({ error: 'Refused', message }, { status })

// The space a request names, kept by its store: what the store owes before
// anyone talks with its Operator is paid for from it (./operator-root.ts).
let spaced = async (request: Request, { store }: Stored) => {
  let named = request.headers.get(SPACE)
  if (!named) return
  let { spacedAt } = await import('./operator-root.ts')
  spacedAt(store, named)
}

type Asked = { request: Request; lent: ObjectLent; came: Came }
type Answer = (asked: Asked) => Response | Promise<Response>

// What the space's workers claim its runs through, and read its rows whole
// by. A space in the trash starts nothing.
let workers: Answer = async ({ request, lent }) => {
  let { pathname } = new URL(request.url)
  try {
    if (pathname == CLAIM && !await lent.stands()) return Response.json([])
    let opened = await lent.open(), { store } = opened
    if (pathname != '/apply') {
      return await workerDoor(store, request, lent.live(store)) ??
        no(404, 'no route')
    }
    await spaced(request, opened)
    let applied = await workerDoor(store, request)
    // Its alarm is kept before the write is answered.
    await lent.armed()
    return applied ?? no(404, 'no route')
  } catch (error) {
    if (stopped(error)) throw error
    return refuse(error, request)
  }
}

let checked: Answer = ({ request, lent }) => {
  let { rings, expected } = lent.alarm()
  return checkOperatorAlarm(request, {
    storage: lent.ctx().storage,
    ringing: lent.ringing,
    stands: lent.stands,
    open: async () => (await lent.open()).store,
    clock: lent.clock(),
    rings,
    expected,
    report: (error, { alarm, work }) =>
      caught(error, {
        request: 'lost alarm',
        space: lent.space(),
        object: lent.ctx().id?.toString().slice(0, 12),
        prior_alarm: alarm == null ? 'unset' : new Date(alarm).toISOString(),
        owed_work: work,
      }),
  })
}

let woken: Answer = ({ lent }) => {
  // A stopped object answers its wake with how long to wait, as any read
  // there would, before the 204 claims the work.
  let stop = lent.stop()
  if (stop) throw stop
  // The store opens behind the answer, so a slow backfill or directory read
  // holds no 204 (T-11101).
  return lent.life().wake(lent.open)
}

let revived: Answer = async ({ lent }) => {
  lent.revived()
  let clock = lent.clock()
  // A restore puts back an alarm nothing scheduled.
  await clock.renew()
  await clock.arm(Date.now())
  return new Response(null, { status: 204 })
}

// Where the Operator's storage is, and putting it back there: store_restore
// with `operator`.
let restored: Answer = ({ request, lent }) => {
  let store = `operator ${request.headers.get(SPACE) ?? ''}`
  return bookmarks(
    lent.ctx().storage as Bookmarked,
    request,
    (e) => caught(e, { request: 'restore', store }),
    undefined,
    lent.notes?.(),
  )
}

// What the kernel asks of the object itself, by path; one named with its
// method answers no other.
let KERNELS: Record<string, Answer> = {
  [`POST ${CHECK_ALARM}`]: checked,
  [WAKE]: woken,
  '/revive': revived,
  // Nobody's but the kernel's, and no person's at all: the space is being
  // deleted, and there may be no membership left to read.
  '/wipe': ({ lent }) => wipedAnswer(lent.ctx(), lent.wipe),
  '/restore': restored,
  // The restart that wakes a restored object at its bookmark: this request is
  // failed by it, and the caller reads that as done.
  'POST /restart': ({ lent }) => {
    restart(lent.ctx(), RESTORING)
    return Response.json({ ok: true })
  },
  // The platform's admin's: a read of the file as it stands, made by no
  // Operator, counted and never stopped.
  [COPY]: async ({ request, lent }) =>
    copying(freely(lent.ctx().storage), await request.json()),
}

// What the store's plugins answer its kernel by routes of their own
// (./routes.ts says who is asking).
let routed: Answer = async ({ request, lent, came }) => {
  let opened = await lent.open()
  await spaced(request, opened)
  lent.came(request, { ...came, awake: Date.now() })
  return await opened.store.handler!(request)
}

let peopled: Answer = async ({ request, lent, came }) => {
  try {
    if (request.headers.get(SPACE)) await spaced(request, await lent.open())
    return await lent.people.answer(request, came)
  } catch (e) {
    if (stopped(e)) throw e
    return no(
      refusing(e, { request: 'operator' }),
      e instanceof Error ? e.message : String(e),
    )
  }
}

let answer = async (asked: Asked): Promise<Response> => {
  let { request, lent } = asked
  let { pathname } = new URL(request.url)
  let kernels = await kernelDoor(request, {
    open: lent.open,
    armed: lent.armed,
    arm: (at) => lent.clock().arm(at),
    reads: lent.reads,
    version: lent.version(),
    pace: lent.pace,
  })
  if (kernels) return kernels
  if (workerAsked(request)) return workers(asked)
  let own = KERNELS[`${request.method} ${pathname}`] ?? KERNELS[pathname]
  if (own) return own(asked)
  if (/^\/(result|operator)\//.test(pathname)) return routed(asked)
  if (API.test(pathname)) return peopled(asked)
  return no(404, 'no route')
}

/** The object's door. An answer carries what its work cost the caller's
 * Server-Timing, the round trips and waits behind it, and whether the object
 * still owes work. */
export let objectDoor = (
  lent: ObjectLent,
): { fetch: (request: Request) => Promise<Response> } => ({
  fetch: async (request) => {
    let came = { arrived: Date.now(), cold: !lent.opened() }
    let shut = kernelOnly(request, [COPY, GRAPH])
    if (shut) return shut
    let { pathname } = new URL(request.url)
    // A warm start has no answer to protect from the Operator's work.
    if (pathname == WARM) {
      await lent.warm()
      return new Response(null, { status: 204 })
    }
    let tally: Tally = new Map()
    let life = lent.life(), leave = life.enter(pathname == WAKE)
    let answered: Response
    try {
      answered = await tallying(tally, () => answer({ request, lent, came }))
    } catch (e) {
      // An object past the rows it may read or write (@yaks/durable-object
      // `bounded`) answers how long to wait, at whichever door met it.
      if (!stopped(e)) {
        leave()
        throw e
      }
      answered = refuse(e)
    }
    let headers = new Headers(answered.headers)
    for (let [name, value] of Object.entries(reported(tally))) {
      headers.set(name, value)
    }
    if (life.owes()) headers.set(OWED, '1')
    // Under way until its caller has read it (`onceRead`).
    return onceRead(headed(answered, headers), leave)
  },
})
