/**
 * When an Operator's object stops starting runs. While a run is going, a write
 * starts more only within the slice already open, so a chain of runs doesn't
 * go on inside one event; the alarm it arms opens the next.
 *
 * @module
 */
import { RETRY, SLICE } from '@yaks/durable-object/alarm'
import type { OperatorStore } from './operator-store.ts'

type Work = Pick<OperatorStore, 'g' | 'fx'>

/** What an object lends its slices. */
export type SliceHost = {
  /** makes the Operator, whose code the runs need */
  ready: () => Promise<unknown>
  arm: (at: number) => unknown
  /** keeps the object up for work nothing waits on */
  hold: (work: Promise<unknown>) => void
  report: (error: unknown) => void
  now?: () => number
}

/** One object's slices. */
export type Slices = {
  /** the alarm works until `until` */
  open: (until: number) => number
  /** starts what is owed, in the slice open now or a new one while no run is
   * going */
  drive: (store: Work) => void
  /** A run left going beside the object's other work. Once it ends, what it
   * left ready starts within the slice, and the alarm takes up the rest: what
   * waits past it, and once none is going, what a finished step leaves to
   * tell. */
  beside: (store: Work, run: Promise<unknown>) => void
}

export let slices = (
  { ready, arm, hold, report, now = Date.now }: SliceHost,
): Slices => {
  let end = 0
  let work = ({ g, fx }: Work, until: number) =>
    fx.work(g, undefined, { until, hold: (run) => beside({ g, fx }, run) })
  let beside: Slices['beside'] = (store, run) => {
    let { g, fx } = store
    hold(
      (async () => {
        await run
        if (now() < end) await work(store, end)
        let at = now()
        let next = fx.running().length ? await fx.next(g, at) : at
        if (next != null) await arm(next)
      })().catch(async (e) => {
        report(e)
        await arm(now() + RETRY)
      }).catch(report),
    )
  }
  return {
    open: (until) => end = until,
    drive: (store) => {
      if (!store.fx.running().length && now() >= end) end = now() + SLICE
      if (now() >= end) return
      let until = end
      hold(ready().then(() => work(store, until)).catch(report))
    },
    beside,
  }
}
