/** A single, replayable job: run by a caller that waits for it, and by its
 * object's alarm, which takes it up after an interruption or, for one asked
 * to start later, once that time comes. @module */
import { type Clock, deadline, resolvers, system, waitFor } from '@yaks/fp'
import type { Kv } from './ceiling.ts'

type Pending<I> = { input: I; attempts: number; next: number; reason?: string }
type Finished<O> = { answer: O; expires: number }
type State<I, O> = Pending<I> | Finished<O>
type Job<I, O> = {
  /** Record the job, unless one stands, and wait up to `wait` for its
   * answer, running it in this call. One nobody waits on starts in the
   * alarm, `after` from now. */
  ask(input: I, wait: number, after?: number): Promise<O | null>
  work(): Promise<number | null>
}

type Options<O> = {
  time?: Clock
  attempts?: number
  keep: number
  /** The most milliseconds one run may take. A run still going then ends as
   * a failure with its own reason, before the runtime resets the object (an
   * alarm has 15 minutes) and every caller hears only an internal error. */
  limit?: number
  /** An answer true only when it was made, such as one saying its input has
   * moved on: the callers already asking hear it, and the next ask runs the
   * job again. */
  passing?: (answer: O) => boolean
}

/** Named {@link Job}s: each asked for by its name, worked by one alarm. */
export type Jobs<I, O> = {
  ask(name: string, input: I, wait: number, after?: number): Promise<O | null>
  work(): Promise<number | null>
}

export let job = <I, O extends object>(
  keys: Kv,
  key: string,
  arm: (at: number) => Promise<void>,
  run: (input: I) => Promise<O>,
  failed: (input: I, reason: string, error?: unknown) => O,
  retry: (error: unknown) => number | undefined,
  { time = system, attempts = 3, keep, limit, passing }: Options<O>,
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

  // A caller waiting on the job starts it at once; only a retry's delay
  // holds it back.
  let attempt = async (waited: boolean) => {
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
    if (next > time.now() && !(waited && !state.attempts)) return next
    if (state.attempts >= attempts) {
      return finish(failed(input, reason ?? 'The job was interrupted.'))
    }
    // Save the attempt before effects. A replacement alarm can start again
    // after an interruption, and repeated interruptions exhaust the budget.
    let trying = { ...state, attempts: state.attempts + 1, next: time.now() }
    save(trying)
    let answer: O
    try {
      let ran = await deadline<O | null>(
        run(input),
        { wait: limit, clock: time },
        null,
        key,
      )
      if (!ran) throw new Error(`The job did not finish in ${limit} ms.`)
      answer = ran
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
  let going = (waited: boolean) =>
    running ??= attempt(waited).finally(() => {
      running = undefined
    })
  let work = () => going(false)
  // A waiting caller that finds the alarm's look at a job not yet due lets
  // that look end, then runs the job itself.
  let started = async () => {
    await running
    return going(true)
  }

  let result = () => current && 'answer' in current ? current.answer : undefined

  // No job to answer with: none recorded, or its answer has passed.
  let spent = () =>
    !current || 'answer' in current && !!passing?.(current.answer)

  let ask = async (input: I, wait: number, after = 0): Promise<O | null> => {
    if (spent()) {
      // Arm before recording. Once the alarm write answers, no other await
      // separates the check from the write of the job it will pick up.
      let at = time.now() + after
      await arm(at)
      if (spent()) save({ input, attempts: 0, next: at })
    }
    if (!wait) return result() ?? null
    // A caller that waits runs what is due itself, rather than waiting for
    // the alarm to ring: the alarm stays armed, to take the job up if this
    // instance is cut off, and to run a retry once its delay has passed.
    let until = time.now() + wait
    let { promise: lapsed, resolve } = resolvers<void>()
    let cancel = time.after(wait, resolve)
    await Promise.race([started(), lapsed]).finally(cancel)
    let left = Math.max(0, until - time.now())
    return result() ?? await waitFor(result, left, { clock: time, beat: 250 })
  }

  return { ask, work }
}

/** Many {@link job}s in one object, each by its name, kept under `key` and a
 * list of the names it holds there, so one alarm works them all. An object
 * holding the jobs of many inputs is made once, where an object per input is
 * made for each, keeping its first caller waiting. A job whose answer has
 * expired leaves the list. */
export let jobs = <I, O extends object>(
  keys: Kv,
  key: string,
  arm: (at: number) => Promise<void>,
  run: (input: I) => Promise<O>,
  failed: (input: I, reason: string, error?: unknown) => O,
  retry: (error: unknown) => number | undefined,
  options: Options<O>,
): Jobs<I, O> => {
  let held = new Map<string, Job<I, O>>()
  let at = (name: string) => `${key}:${name}`
  let names = () => (keys.get(key) as string[] | undefined) ?? []
  let one = (name: string) => {
    let j = held.get(name)
    if (!j) {
      j = job(keys, at(name), arm, run, failed, retry, options)
      held.set(name, j)
    }
    return j
  }
  let ask = (name: string, input: I, wait: number, after?: number) => {
    if (!names().includes(name)) keys.put(key, [...names(), name])
    return one(name).ask(input, wait, after)
  }
  let work = async (): Promise<number | null> => {
    let next = await Promise.all(
      names().map(async (name) => [name, await one(name).work()] as const),
    )
    let done = new Set(
      next.filter(([name, due]) => due == null && !keys.get(at(name)))
        .map(([name]) => name),
    )
    for (let name of done) held.delete(name)
    if (done.size) keys.put(key, names().filter((n) => !done.has(n)))
    let due = next.flatMap(([, due]) => due == null ? [] : [due])
    return due.length ? Math.min(...due) : null
  }
  return { ask, work }
}
