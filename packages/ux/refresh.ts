/**
 * A list's refresh that keeps trying: a read that fails is reported, so the
 * tracker hears each one (M-37965), and tried again after a pause that
 * doubles from a second to a minute, until one is read or `signal` ends it.
 * Nobody is told a refresh failed or asked to reload: what they see stands
 * until a read replaces it. A refresh asked for while one waits to try again
 * runs at once.
 *
 * @module
 */

/** How long it waits before each try after a failure, in ms: the last one
 * from then on. */
export let PAUSES = [1000, 2000, 4000, 8000, 15000, 30000, 60000]

/** What it is told: what ends it, where a failure is reported, and the
 * clock it waits by (`after` runs `fn` in `ms` and answers what cancels it). */
export type Refreshing = {
  signal?: AbortSignal
  report?: (error: Error) => void
  after?: (ms: number, fn: () => void) => () => void
}

let timer = (ms: number, fn: () => void) => {
  let at = setTimeout(fn, ms)
  return () => clearTimeout(at)
}

/** A refresh of `read`, which keeps trying until it reads. */
export let refreshing = (
  read: () => Promise<unknown>,
  {
    signal,
    report = (error) => globalThis.reportError?.(error),
    after = timer,
  }: Refreshing = {},
): () => void => {
  let tries = 0
  let waiting = () => {}
  let refresh = () => {
    waiting()
    waiting = () => {}
    if (signal?.aborted) return
    read().then(() => void (tries = 0), (error) => {
      if (signal?.aborted) return
      report(error instanceof Error ? error : new Error(String(error)))
      waiting = after(PAUSES[Math.min(tries++, PAUSES.length - 1)], refresh)
    })
  }
  signal?.addEventListener('abort', () => waiting(), { once: true })
  return refresh
}
