// A store whose alarm is lost, found by the time it said it would ring.
//
// A store sleeps by its object's one alarm, and an alarm can be lost: the
// runtime gives up on one that keeps failing. Nothing inside a store nobody
// opens can notice. So each store tells the directory when its alarm is next
// due (`alarmTelling`, taken by `takeAlarm` as `store_alarm{at}`), and an
// hourly sweep (./effects.ts `check_alarms`) asks each store whose time has
// passed to look (`checkStores`). A store tells only a time sooner than the
// one it last told, and one already past stands until the sweep asks, so a
// busy store tells about once an hour and an idle one is never asked.
import type { Bundle } from '@yaks/graph'
import type { Children } from '@yaks/host/children'
import { type Built, line } from '@yaks/query'
import { DIRECTORY } from '@yaks/platform/names'
import { storeOf } from '@yaks/store/door'
import { KERNEL } from '@yaks/store/store-waking'

/** The directory store's path for when a store's alarm is due. */
export let ALARM_AT = '/alarm-at'
/** A store's path for the sweep's question: is your alarm still set? */
export let CHECK_ALARM = '/alarm/check'

/** How far past its time an alarm is before its store is asked. */
export let GRACE: number = 5 * 60_000
// A time told longer ago than this is told again: the sweep comes hourly, so
// one still standing was put back by a restore of the store.
let STALE = 3 * 60 * 60_000
// The most stores one sweep asks, and how many at once.
let MOST = 500
let TOGETHER = 4

let iso = (at: number | null) => at == null ? null : new Date(at).toISOString()

/** What a store tells its directory through. */
export type Telling = {
  /** the time it last told, kept beside its graph; empty for none */
  mark: { get: () => string | null; put: (at: string) => void }
  /** tell the directory: false where the app's row names another store */
  tell: (at: string | null) => Promise<boolean>
  now: () => number
}

/** The store's half. */
export let alarmTelling = ({ mark, tell, now }: Telling): {
  /** the alarm was armed for `at`: told if it is sooner than what was told */
  arms: (at: number) => Promise<void>
  /** tell what the alarm holds now, sooner or not */
  says: (held: () => Promise<number | null>) => Promise<void>
} => {
  let serial: Promise<unknown> = Promise.resolve()
  let foreign = false, asking = Infinity
  let told = () => {
    let at = Date.parse(mark.get() ?? '')
    return at > now() - STALE ? at : Infinity
  }
  // One at a time, each reading the alarm in its own turn. The mark is
  // emptied first, so an alarm armed meanwhile is told after this one.
  let says = (held: () => Promise<number | null>) => {
    let next = serial.then(async () => {
      if (mark.get()) mark.put('')
      let at = iso(await held())
      if (await tell(at)) mark.put(at ?? '')
      else foreign = true
    })
    serial = next.catch(() => {})
    return next
  }
  return {
    says,
    arms: async (at) => {
      if (foreign || at >= Math.min(told(), asking)) return
      asking = at
      try {
        await says(() => Promise.resolve(at))
      } finally {
        asking = Infinity
      }
    },
  }
}

/** Tell the directory when an app store or the space’s Operator rings. */
export let tellAlarm = (
  children: Children,
  eid: string,
  store: string,
  at: string | null,
): Promise<boolean> =>
  storeOf(children, DIRECTORY).consume(
    ALARM_AT,
    async (res) => {
      // A directory still on older code has no such route: a failure, never
      // the answer that the app names another store.
      if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
      let { taken, operator } = await res.json() as {
        taken: boolean
        operator?: true
      }
      if (eid == store && !operator) {
        throw new Error(
          'the directory does not take Operator alarm reports yet',
        )
      }
      return taken
    },
    { method: 'POST', body: JSON.stringify({ eid, store, at }) },
    KERNEL,
  )

let no = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status })

/** The directory's half. Only the store an app's row names speaks for it; an
 * Operator is named by its space's eid. The
 * host lets only its kernel reach this. */
export let takeAlarm = async (
  request: Request,
  { read, write }: {
    read: (query: Built) => Bundle[] | Promise<Bundle[]>
    write: (bundles: Bundle[]) => unknown
  },
): Promise<Response> => {
  let { eid, store, at } = await request.json() as Record<string, unknown>
  if (
    typeof eid != 'string' || !/^[a-zA-Z0-9_-]+$/.test(eid) ||
    typeof store != 'string' ||
    at !== null && (typeof at != 'string' || isNaN(Date.parse(at)))
  ) {
    return no(
      400,
      'Refused',
      'an app or space id, its store and a time, or null, are required',
    )
  }
  let [row] = await read(line`.entity.eid=${eid} ?app ?space ?store_alarm`)
  if (
    !row ||
    (row.space ? eid : (row.app as { store?: string } | undefined)?.store) !=
      store
  ) {
    return Response.json({
      taken: false,
      ...eid == store ? { operator: true } : {},
    })
  }
  let kept = row.store_alarm as { at?: string | null } | undefined
  if (!kept || (kept.at ?? null) !== at) {
    await write([{ entity: { eid }, store_alarm: { at } }])
  }
  return Response.json({ taken: true, ...row.space ? { operator: true } : {} })
}

/** Ask each store whose alarm is past its time to look. One that lost it arms
 * it again and reports the loss itself, and each tells the directory when it
 * now rings. One that can't answer is asked again by the next sweep. */
export let checkStores = async (
  { children, read, now, report }: {
    children: Children
    read: (query: Built) => Bundle[] | Promise<Bundle[]>
    now: number
    report: (error: unknown, store: string) => void
  },
): Promise<number> => {
  let before = new Date(now - GRACE).toISOString()
  let rows = await read(
    line`.store_alarm.at<=${before}&.app&!trashed&.app.space.space&!app.space.trashed&.order=store_alarm.at&.limit=${MOST}&.fields=app.store`,
  )
  let spaces = await read(
    line`.store_alarm.at<=${before}&.space&!trashed&.order=store_alarm.at&.limit=${MOST}&.fields=entity.eid`,
  )
  let stores = [
    ...rows.flatMap(({ app }) => {
      let name = (app as { store?: string } | undefined)?.store
      return name ? [{ kind: 'app', name }] : []
    }),
    ...spaces.map(({ entity }) => ({ kind: 'space', name: entity.eid })),
  ]
  let ask = async (store: typeof stores[number]) => {
    try {
      let res = await storeOf(children, store)(
        CHECK_ALARM,
        { method: 'POST' },
        KERNEL,
      )
      let said = await res.text()
      // Trashed since the read, stopped at its ceiling, or refusing to
      // start, which it reports itself.
      if (!res.ok && ![404, 429, 503].includes(res.status)) {
        throw new Error(`a store's alarm check answered ${res.status} ${said}`)
      }
    } catch (error) {
      report(error, store.name)
    }
  }
  for (let i = 0; i < stores.length; i += TOGETHER) {
    await Promise.all(stores.slice(i, i + TOGETHER).map(ask))
  }
  return stores.length
}
