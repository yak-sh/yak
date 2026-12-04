/** A single, replayable job: run by a caller that waits for it, and by its
 * object's alarm, which takes it up after an interruption. @module */
import { type Clock, resolvers, system, waitFor } from '@yaks/fp'
import type { Kv } from './ceiling.ts'

type Pending<I> = { input: I; attempts: number; next: number; reason?: string }
type Finished<O> = { answer: O; expires: number }
type State<I, O> = Pending<I> | Finished<O>
type Job<I, O> = {
  ask(input: I, wait: number): Promise<O | null>
  work(): Promise<number | null>
}

export let job = <I, O extends object>(
  keys: Kv,
  key: string,
  arm: (at: number) => Promise<void>,
  run: (input: I) => Promise<O>,
  failed: (input: I, reason: string, error?: unknown) => O,
  retry: (error: unknown) => number | undefined,
  { time = system, attempts = 3, keep }: {
    time?: Clock
    attempts?: number
    keep: number
  },
): Job<I, O> => {
  let current = keys.get(key) as State<I, O> | undefined
  let save = (state: State<I, O>) => {
    keys.put(key, state)
    current = state
  }
  let finish = (answer: O) => {
    let expires = time.now() + keep
    save({ answer, expires })
    return expires
  }

  let attempt = async () => {
    let state = current
    if (!state) return null
    if ('answer' in state) {
      if (state.expires > time.now()) return state.expires
      if (keys.delete) keys.delete(key)
      else keys.put(key, null)
      current = undefined
      return null
    }
    let { input, next, reason } = state
    if (next > time.now()) return next
    if (state.attempts >= attempts) {
      return finish(failed(input, reason ?? 'The job was interrupted.'))
    }
    // Save the attempt before effects. A replacement alarm can start again
    // after an interruption, and repeated interruptions exhaust the budget.
    let trying = { ...state, attempts: state.attempts + 1, next: time.now() }
    save(trying)
    let answer: O
    try {
      answer = await run(input)
    } catch (error) {
      let reason = error instanceof Error ? error.message : String(error)
      let delay = retry(error)
      if (delay != null && trying.attempts < attempts) {
        let next = time.now() + delay * 2 ** (trying.attempts - 1)
        save({ ...trying, next, reason })
        return next
      }
      answer = failed(input, reason, error)
    }
    return finish(answer)
  }

  // One run at a time in this instance: the alarm ringing while a waiting
  // caller runs the job joins that run rather than starting a second.
  let running: Promise<number | null> | undefined
  let work = () =>
    running ??= attempt().finally(() => {
      running = undefined
    })

  let result = () => current && 'answer' in current ? current.answer : undefined

  let ask = async (input: I, wait: number): Promise<O | null> => {
    if (!current) {
      // Arm before recording. Once the alarm write answers, no other await
      // separates the check from the write of the job it will pick up.
      await arm(time.now())
      if (!current) save({ input, attempts: 0, next: time.now() })
    }
    if (!wait) return result() ?? null
    // A caller that waits runs what is due itself, rather than waiting for
    // the alarm to ring: the alarm stays armed, to take the job up if this
    // instance is cut off, and to run a retry once its delay has passed.
    let until = time.now() + wait
    let { promise: lapsed, resolve } = resolvers<void>()
    let cancel = time.after(wait, resolve)
    await Promise.race([work(), lapsed]).finally(cancel)
    let left = Math.max(0, until - time.now())
    return result() ?? await waitFor(result, left, { clock: time, beat: 250 })
  }

  return { ask, work }
}
