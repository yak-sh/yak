import type { Kept } from '@yaks/api/reached'
import type { Clock } from '@yaks/durable-object/alarm'
import type { Keys } from '@yaks/durable-object/keys'
import {
  type Activity,
  ACTIVITY_AGE,
  activityRow,
  type ActivityStep,
  boundedActivity,
  recentActivity,
  type Viewer,
} from './connected-activity.ts'

let KEY = 'connected activity'
type Saved = Activity[] | false
type Sink = (frame: Kept) => void

/** The activity held by one person's Wire. A completion can land without
 * its start, and a late start cannot replace it. Only completions go to disk. */
export let activityWire = (
  keys: Pick<Keys, 'get' | 'put' | 'delete'>,
  clock: Pick<Clock, 'arm'>,
  now = Date.now,
) => {
  let saved: Saved | undefined
  let running = new Map<string, Activity>()
  let viewers = new Map<string, Viewer>()
  let shown = new Map<string, ActivityStep>()
  let listeners = new Set<Sink>()
  let tail = Promise.resolve<unknown>(undefined)
  let serial = <T>(work: () => Promise<T>): Promise<T> => {
    let next = tail.then(work)
    tail = next.catch(() => {})
    return next
  }
  let read = async () => saved ??= await keys.get<Saved>(KEY) ?? []
  let keep = async (rows: Saved) => {
    if (Array.isArray(rows) && !rows.length) await keys.delete(KEY)
    else await keys.put(KEY, rows)
    saved = rows
  }
  let active = (rows: Activity[], at: number) => {
    let steps = recentActivity([...rows, ...running.values()], at)
    let kept = new Set(steps.map((step) => step.id))
    for (let id of running.keys()) if (!kept.has(id)) running.delete(id)
    for (let id of viewers.keys()) if (!kept.has(id)) viewers.delete(id)
    return steps
  }
  let publish = (rows: Activity[], at: number) => {
    let steps = active(rows, at)
    if (!listeners.size) return
    let next = new Map(steps.map((step) => {
      let viewer = viewers.get(step.id)
      let was = shown.get(step.id)
      let current = was && was.viewer === viewer &&
          was.ended === step.ended && was.at === step.at
        ? was
        : { ...step, ...viewer ? { viewer } : {} }
      return [current.id, current]
    }))
    let bundles = [...next.values()]
      .filter((step) => shown.get(step.id) !== step).map(activityRow)
    let gone = [...shown.keys()].filter((id) => !next.has(id))
    shown = next
    if (!bundles.length && !gone.length) return
    for (let sink of listeners) sink({ bundles, gone })
  }
  let expiry = (rows: Activity[]) =>
    rows.length ? Math.min(...rows.map(({ at }) => at)) + ACTIVITY_AGE : null
  let arm = async (rows: Activity[]) => {
    let at = expiry(rows)
    if (at != null) await clock.arm(at)
  }

  return {
    start: (step: Activity) =>
      serial(async () => {
        let rows = await read()
        if (!rows || rows.some(({ id }) => id == step.id)) return
        running.set(step.id, boundedActivity(step))
        publish(rows, now())
      }),
    finish: (step: Activity) =>
      serial(async () => {
        let rows = await read()
        let at = now()
        if (!rows || step.at + ACTIVITY_AGE <= at) return
        if (
          rows.some((was) => was.id == step.id && was.ended! >= step.ended!)
        ) return
        let next = recentActivity([
          boundedActivity(step),
          ...rows.filter(({ id }) => id != step.id),
        ], at)
        await arm(next)
        await keep(next)
        running.delete(step.id)
        publish(next, at)
      }),
    /** A viewer is attached by the browser service to its initiating call. */
    viewer: (id: string, viewer?: Viewer) =>
      serial(async () => {
        let rows = await read()
        if (!rows || !active(rows, now()).some((step) => step.id == id)) return
        if (viewer) viewers.set(id, viewer)
        else viewers.delete(id)
        publish(rows, now())
      }),
    expire: () =>
      serial(async () => {
        let rows = await read()
        if (!rows) return null
        let at = now()
        let next = recentActivity(rows, at)
        if (rows.length !== next.length) await keep(next)
        publish(next, at)
        return expiry(next)
      }),
    snapshot: () =>
      serial(async () => {
        let rows = await read()
        return active(rows || [], now()).map((step) => ({
          ...step,
          viewer: viewers.get(step.id),
        }))
      }),
    watch: (sink: Sink) => {
      let closed = false
      serial(async () => {
        let rows = await read()
        if (closed) return
        publish(rows || [], now())
        if (!listeners.size) {
          shown = new Map(
            active(rows || [], now()).map((step) => [
              step.id,
              { ...step, viewer: viewers.get(step.id) },
            ]),
          )
        }
        listeners.add(sink)
        sink({ bundles: [...shown.values()].map(activityRow), reset: true })
      }).catch((refused) => {
        if (!closed) sink({ refused })
      })
      return () => {
        closed = true
        listeners.delete(sink)
        if (!listeners.size) shown.clear()
      }
    },
    erase: () =>
      serial(async () => {
        // A call authenticated before erasure may reply after it, even if the
        // Wire slept in the meantime. Keep the erasure mark without call data.
        await keep(false)
        running.clear()
        viewers.clear()
        publish([], now())
      }),
  }
}
