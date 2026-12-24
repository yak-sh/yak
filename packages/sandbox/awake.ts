// The seconds a container is awake, counted where it runs. A command outlives
// the call that started it, so no caller's clock knows when the container
// stopped; the object holding it does.

/** Storage that outlives the object's instance. */
type State = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<unknown>
}
/** Who pays, and the millisecond its uncounted time began; null while asleep. */
type Tab = { payer: string; since: number | null }

export type AwakeMeter = {
  /** names who pays from now on; `running` is whether it is awake already */
  bill(payer: string, running: boolean): Promise<void>
  /** the container has started */
  started(): Promise<void>
  /** counts what has passed, once `every` milliseconds have */
  tick(every?: number): Promise<void>
  /** the container has stopped; telling it twice counts nothing more */
  stopped(): Promise<void>
}

let TAB = 'workbench:awake'
/** How often a container awake for long is counted. */
export let EVERY = 5 * 60_000

/**
 * Count a container's awake seconds to whoever pays for it. One nobody was
 * named for counts nothing. `count` is told each stretch once, so a stretch it
 * fails to take is its own to report.
 *
 * ```ts
 * import { awakeMeter } from '@yaks/sandbox/awake'
 * import { equal } from '@yaks/testing'
 *
 * let kept = new Map<string, unknown>(), now = 0
 * let counted: [string, number][] = []
 * let meter = awakeMeter(
 *   {
 *     get: <T>(k: string) => Promise.resolve(kept.get(k) as T | undefined),
 *     put: (k, v) => Promise.resolve(kept.set(k, v)),
 *   },
 *   (payer, seconds) => Promise.resolve(void counted.push([payer, seconds])),
 *   () => now,
 * )
 * await meter.bill('ada', false)
 * await meter.started()
 * now = 90_000
 * await meter.tick()
 * await meter.stopped()
 * await meter.stopped()
 * equal(counted, [['ada', 90]])
 * ```
 */
export let awakeMeter = (
  state: State,
  count: (payer: string, seconds: number) => Promise<void>,
  now: () => number = Date.now,
): AwakeMeter => {
  let tab: Tab | undefined
  let load = async () => {
    let kept = await state.get<Tab>(TAB)
    return tab ??= kept
  }
  // The tab moves before anything is awaited, so two calls at once never
  // count the same stretch.
  let settle = async (next: number | null) => {
    let was = tab!
    tab = { ...was, since: next }
    await state.put(TAB, tab)
    if (was.since == null) return
    let ms = now() - was.since
    if (ms > 0) await count(was.payer, Math.ceil(ms / 1000))
  }
  return {
    bill: async (payer, running) => {
      let was = await load()
      if (was?.payer == payer) return
      tab = { payer, since: running ? now() : null }
      await state.put(TAB, tab)
    },
    started: async () => {
      let was = await load()
      if (!was) return
      // A stop nobody heard left its time open; when it ended is not known.
      tab = { ...was, since: now() }
      await state.put(TAB, tab)
    },
    tick: async (every = EVERY) => {
      let was = await load()
      if (was?.since != null && now() - was.since >= every) await settle(now())
    },
    stopped: async () => {
      let was = await load()
      if (was?.since != null) await settle(null)
    },
  }
}
