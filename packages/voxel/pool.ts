// A page's pool of workers, and the worker's side of it. The page asks, and
// each ask goes to the worker with the fewest waiting; what it `set`s reaches
// every worker, those started later too. A worker that fails takes the pool
// with it: every ask still waiting fails, the failure is reported once, and the
// next ask starts a fresh pool, so a caller falls back and carries on.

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
  }: PoolOpts = {},
): Pool<A, R> => {
  type Hand = { w: Worker; load: number; leave?: (() => void) | void }
  type Waiting = { done: (r: R) => void; fail: (e: unknown) => void }
  let hands: Hand[] = []
  let values = new Map<string, unknown>()
  let asks = new Map<number, Waiting>()
  let count = 0
  let sender = (w: Worker): Send => (set, value, transfer = []) =>
    w.postMessage({ set, value }, transfer)
  let broke = (e: unknown) => {
    for (let { fail } of asks.values()) {
      fail(new Error(`${name}: its pool stopped`, { cause: e }))
    }
    asks.clear()
    for (let h of hands) {
      h.leave?.()
      h.w.terminate()
    }
    hands = []
    report(e)
  }
  let start = () => {
    let h: Hand = { w: spawn(), load: 0 }
    hands.push(h)
    h.w.onmessage = ({ data }) => {
      h.load--
      let a = asks.get(data.n)
      asks.delete(data.n)
      a?.done(data.answer)
    }
    h.w.onerror = (e) => {
      e.preventDefault()
      broke(new Error(`${name}: ${e.message || 'the worker did not start'}`))
    }
    h.leave = join?.(sender(h.w))
    for (let [set, value] of values) sender(h.w)(set, value)
  }
  return {
    size,
    ask: (ask) =>
      new Promise((done, fail) => {
        try {
          while (hands.length < size) start()
          let h = hands.reduce((best, h) => h.load < best.load ? h : best)
          let n = count++
          h.w.postMessage({ n, ask })
          asks.set(n, { done, fail })
          h.load++
        } catch (e) {
          broke(e)
          fail(e)
        }
      }),
    set: (set, value) => {
      values.set(set, value)
      for (let h of hands) sender(h.w)(set, value)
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
 * answer each ask. A throw reaches the page as the worker's failure. */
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
    let got = does.work(data.ask)
    if (got instanceof Promise) got.then(send).catch(reportError)
    else send(got)
  })
