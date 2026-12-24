// A page sends each ask to its least-busy worker and replays its latest set
// values to replacements. A lost worker fails only its own asks.
import { type Clock, system } from '@yaks/fp'

/** How many workers a page runs at once: a core each, less the page's own, up
 * to `most`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals([spare(1), spare(3), spare(16)], [1, 2, 4])
 * ```
 */
export let spare = (
  cores: number = navigator.hardwareConcurrency,
  most = 4,
): number => Math.max(1, Math.min(most, (cores || 2) - 1))

/** Send a worker a named value, handing over what `transfer` lists. */
export type Send = (
  name: string,
  value: unknown,
  transfer?: Transferable[],
) => void

export type PoolOpts = {
  /** what the workers are called in a failure */
  name?: string
  /** how many workers: `spare()` unless given */
  size?: number
  /** give each new worker what is its own, such as a port; what it answers is
   * called when the worker goes */
  join?: (send: Send) => (() => void) | void
  report?: (error: unknown) => void
  /** Retire an unresponsive worker after this many milliseconds. */
  timeout?: number
  clock?: Clock
}

export type Pool<A, R> = {
  size: number
  ask: (ask: A) => Promise<R>
  /** hand every worker a value by name, the latest for each name kept for
   * workers started later */
  set: (name: string, value: unknown) => void
}

/** A pool of the workers `spawn` starts, none until the first ask. */
export let pool = <A, R>(
  spawn: () => Worker,
  {
    name = 'worker',
    size = spare(),
    join,
    report = reportError,
    timeout,
    clock = system,
  }: PoolOpts = {},
): Pool<A, R> => {
  type Waiting = {
    done: (r: R) => void
    fail: (e: unknown) => void
    cancel?: () => void
  }
  type Hand = { w: Worker; asks: Map<number, Waiting>; leave?: () => void }
  let hands: Hand[] = []
  let values = new Map<string, unknown>()
  let count = 0
  let sender = (w: Worker): Send => (set, value, transfer = []) =>
    w.postMessage({ set, value }, transfer)
  let broke = (h: Hand, error: unknown) => {
    if (!hands.includes(h)) return
    hands = hands.filter((other) => other != h)
    h.w.onmessage = h.w.onerror = h.w.onmessageerror = null
    for (let { fail, cancel } of h.asks.values()) {
      cancel?.()
      fail(error)
    }
    h.asks.clear()
    try {
      h.leave?.()
    } catch (error) {
      report(error)
    } finally {
      h.w.terminate()
    }
    report(error)
  }
  let start = () => {
    let h: Hand = { w: spawn(), asks: new Map() }
    hands.push(h)
    h.w.onmessage = ({ data }) => {
      let a = h.asks.get(data?.n)
      if (!a) return
      h.asks.delete(data.n)
      a.cancel?.()
      if ('error' in data) {
        let error = new Error(`${name}: ${data.error}`)
        a.fail(error)
        report(error)
      } else a.done(data.answer)
    }
    h.w.onerror = (e) => {
      e.preventDefault()
      broke(h, new Error(`${name}: ${e.message || 'the worker did not start'}`))
    }
    h.w.onmessageerror = () =>
      broke(h, new Error(`${name}: a worker reply could not be read`))
    try {
      h.leave = join?.(sender(h.w)) || undefined
      for (let [set, value] of values) sender(h.w)(set, value)
    } catch (error) {
      broke(h, error)
    }
  }
  return {
    size,
    ask: (ask) =>
      new Promise((done, fail) => {
        try {
          let missing = size - hands.length
          for (let i = 0; i < missing; i++) start()
        } catch (error) {
          report(error)
        }
        if (!hands.length) {
          return fail(new Error(`${name}: no worker available`))
        }
        let h = hands.reduce((best, h) =>
          h.asks.size < best.asks.size ? h : best
        )
        let n = count++
        let a: Waiting = { done, fail }
        h.asks.set(n, a)
        if (timeout !== undefined) {
          a.cancel = clock.after(timeout, () =>
            broke(
              h,
              new Error(`${name}: a worker did not answer in ${timeout} ms`),
            ))
        }
        try {
          h.w.postMessage({ n, ask })
        } catch (error) {
          h.asks.delete(n)
          a.cancel?.()
          fail(error)
          report(error)
        }
      }),
    set: (set, value) => {
      values.set(set, value)
      for (let h of hands) {
        try {
          sender(h.w)(set, value)
        } catch (error) {
          broke(h, error)
        }
      }
    },
  }
}

/** What a worker answers an ask with, and what of it is handed over rather
 * than copied. */
export type Reply<R> = [answer: R, transfer?: Transferable[]]

/** The thread a worker answers on. */
export type Scope = {
  addEventListener: (
    type: 'message',
    on: (e: MessageEvent) => void,
  ) => void
  postMessage: (data: unknown, options: { transfer: Transferable[] }) => void
}

/** The worker's side of a pool: take each value the page sets, by name, and
 * answer each ask. A work failure rejects that ask on the page. */
export let answer = <A, R>(
  does: {
    // deno-lint-ignore no-explicit-any
    set?: Record<string, (value: any) => void>
    work: (ask: A) => Reply<R> | Promise<Reply<R>>
  },
  scope: Scope = globalThis as unknown as Scope,
): void =>
  scope.addEventListener('message', ({ data }) => {
    if ('set' in data) return does.set?.[data.set]?.(data.value)
    let send = ([answer, transfer = []]: Reply<R>) =>
      scope.postMessage({ n: data.n, answer }, { transfer })
    let failed = (error: unknown) =>
      scope.postMessage({
        n: data.n,
        error: error instanceof Error
          ? error.stack ?? error.message
          : String(error),
      }, { transfer: [] })
    try {
      let got = does.work(data.ask)
      if (got instanceof Promise) {
        got.then(send).catch(failed).catch(reportError)
      } else send(got)
    } catch (error) {
      failed(error)
    }
  })
