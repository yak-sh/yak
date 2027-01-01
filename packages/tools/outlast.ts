/** Join an in-flight tool call and keep its answer for later pickup.
 * @module
 */
import { type Bundle, derivedEid, type Graph, mint, Stale } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { persist } from './persist.ts'
import { type Clock, system } from '@yaks/fp'

/** How long a tool call waits for its answer before saying it is still
 * running: well inside the minute a client gives a call, so a caller hears
 * the answer in the call it made, and only a run longer than this needs a
 * second call. */
export let PATIENCE: number = 40_000

/** The stage a tool reports for the time it idled because its caller asked
 * it to, such as an app_preview's `wait`s or a result_wait's wait on the run
 * it picks up: part of the call's time, and none of its latency, so its
 * budget does not count it. */
export let WAITED: string = 'waited'

/** How long an answer nobody heard is handed to the next call asking the same,
 * in place of running it again. */
export let KEPT: number = 15 * 60_000

/** How long a handle finds its run and then its answer: an agent that stopped
 * with a handle may be started again hours later. */
export let HELD: number = 24 * 60 * 60_000

/** How a call ended: its answer, or the refusal it said. */
export type Ended =
  & { timing?: string; context?: unknown }
  & (
    | { said: Bundle[] }
    | { failed: string }
    | { refused: { code: string; text: string; summary?: string } }
  )

/** What a caller hears: how the call ended, when it was asked, and whether it
 * was asked by an earlier call that heard it still running; or that it is,
 * and what it is doing when the run has said. */
export type Heard =
  | Ended & { asked: string; late?: true }
  | { running: string; run?: string; doing?: string }

/** A run: given how to say what it is doing now, it ends. */
export type Run = (
  doing: (step: string) => void,
  before: () => Promise<void>,
) => Promise<Ended>

/** The object's own storage, as much of it as this keeps. */
export type Keep = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
}

export type KeptRun<Replay = never> =
  & { asked: string }
  & (
    | { ended: number; out: Ended }
    | { ended?: undefined; out?: undefined; replay?: Replay; changed?: true }
  )

/** The durable record of each invocation for which a handle was issued. */
export type RunResults<T = KeptRun> = {
  get(run: string): Promise<T | undefined>
  /** Kept for `keep` ms, {@link KEPT} unless said. */
  put(run: string, record: T, keep?: number): Promise<void>
}

/** Store issued handles in the graph owned by the invocation host. */
export let runResults = <T = KeptRun>(
  g: Graph,
  arm: (at: number) => Promise<void>,
  time: Clock = system,
): RunResults<T> & { sweep(): Promise<number | null> } => ({
  get: async (id) => {
    let [row] = await g.get([id], ['result'])
    return (row?.result as { value: T } | undefined)?.value
  },
  put: async (id, record, keep = KEPT) => {
    // The sweep takes a row KEPT after its date, so a longer keep is dated on.
    let at = time.now() + keep - KEPT
    await arm(at + KEPT)
    await g.apply([{
      entity: { eid: id },
      result: { value: record },
      updated: { at: new Date(at).toISOString() },
    }], { trusted: true, stamp: false })
  },
  sweep: async () => {
    let rows = await g.read(
      '.updated.at .fields=updated.at .order=updated.at .limit=100',
    )
    let now = time.now()
    let at = (row: Bundle) => (row.updated as { at: string }).at
    let next = (row: Bundle) => Date.parse(at(row)) + KEPT
    let expired = rows.filter((row) => next(row) <= now)
    if (expired.length) {
      try {
        await g.book(expired.map((row) => ({
          entity: row.entity,
          $was: { updated: { at: token(at(row)) } },
          $delete: true,
        })))
      } catch (error) {
        if (!(error instanceof Stale)) throw error
        return now
      }
    }
    return rows[expired.length]
      ? next(rows[expired.length])
      : rows.length == 100
      ? now
      : null
  },
})

type Handle = { asked: string; run: string }

export type Receipt = { started: string; handle?: Handle } | { heard: Heard }

export type Attempt = {
  before(handle?: Handle): Promise<void>
  within<T>(work: (attempt: string) => Promise<T>): Promise<T>
}

/** A resend shares the original attempt or its stored reply. An attempt
 * can start over after an interruption until it has recorded that it may
 * change state. The reservation and reply expire with other tool results. */
export let receipting = (
  results: RunResults<Receipt>,
  report: (error: unknown) => void,
  now = Date.now,
): {
  ask(
    key: string,
    work: (attempt: Attempt) => Promise<Heard>,
    recover?: (handle: Handle) => Promise<Heard | undefined>,
  ): Promise<Heard>
  effect(attempt: string): Promise<void>
  within<T>(
    before: () => Promise<void>,
    work: (attempt: string) => Promise<T>,
  ): Promise<T>
} => {
  let pending = new Map<string, Promise<Heard>>()
  let effects = new Map<string, () => Promise<void>>()
  let within = async <T>(
    before: () => Promise<void>,
    work: (attempt: string) => Promise<T>,
  ): Promise<T> => {
    let attempt = mint()
    effects.set(attempt, before)
    try {
      return await work(attempt)
    } finally {
      effects.delete(attempt)
    }
  }
  let run = async (
    key: string,
    work: (attempt: Attempt) => Promise<Heard>,
    recover?: (handle: Handle) => Promise<Heard | undefined>,
  ): Promise<Heard> => {
    let record = await results.get(key)
    if (record && 'heard' in record) return record.heard
    if (record) {
      let recovered = record.handle && await recover?.(record.handle)
      if (recovered) {
        await results.put(key, { heard: recovered })
        return recovered
      }
      let error = Error(
        'A tool run was interrupted after beginning work that may have changed state.',
      )
      report(error)
      let heard: Heard = {
        asked: record.started,
        failed: error.message + ' Check what changed before asking again.',
      }
      await results.put(key, { heard })
      return heard
    }
    let started = new Date(now()).toISOString()
    let marked: Promise<void> | undefined
    let saved: Promise<void> | undefined
    let before = (handle?: Handle) => {
      let mark = () =>
        results.put(key, { started, ...handle ? { handle } : {} })
      return marked ??= saved ? saved.catch(mark) : mark()
    }
    let heard = await work({ before, within: (work) => within(before, work) })
    saved = Promise.resolve(marked).then(() => results.put(key, { heard }))
    try {
      await saved
    } catch (error) {
      // A reply too large for storage can still reach the original caller.
      // If it doesn't, the start record still protects an effectful run.
      report(error)
    }
    return heard
  }
  return {
    within,
    ask(key, work, recover) {
      let id = derivedEid('outlast-receipt:' + key)
      let active = pending.get(id)
      if (active) return active
      active = run(id, work, recover).finally(() => pending.delete(id))
      pending.set(id, active)
      return active
    },
    async effect(attempt) {
      let before = effects.get(attempt)
      if (!before) throw Error('The tool attempt is no longer running.')
      await before()
    },
  }
}

type Unread = { run: string } | { asked: string; ended: number; out: Ended }
type Job<Replay> = {
  id?: string
  asked: string
  ended: Promise<Ended>
  pending?: Promise<void>
  replay?: Replay
  changed?: true
  issued?: true
  heard: boolean
  late?: true
  doing?: string
}

let UNREAD = 'unread'

/** Run `callback` in `ms`, answering how to cancel it. */
export type After = (
  ms: number,
  callback: () => void | Promise<void>,
) => () => void

type Resume<Replay> = (replay: Replay, changed: boolean) => Run | undefined

let timer: After = (ms, callback) => {
  let t = setTimeout(callback, ms)
  return () => clearTimeout(t)
}

/** Calls sharing an invocation key and lookup of a particular pending run. */
export type Calls<Replay = never> = {
  (
    run: Run,
    wait?: number,
    replay?: Replay,
    link?: (handle: Handle) => Promise<void>,
  ): Promise<Heard>
  read(
    asked: string,
    wait?: number,
    run?: string,
    resume?: Resume<Replay>,
  ): Promise<Heard>
  recover(
    handle: Handle,
    wait?: number,
    resume?: Resume<Replay>,
  ): Promise<Heard | undefined>
  /** Nothing running and no run's handle held: forgetting these calls loses
   * nothing their storage does not keep. */
  idle(): boolean
}

/** One key's calls share a run, each waiting up to `patience`. The run
 * answers with its result or refusal. */
export let outlasting = <Replay = never>(
  keep: Keep,
  results: RunResults<KeptRun<Replay>>,
  {
    patience = PATIENCE,
    now = Date.now,
    after = timer,
    report = console.error,
  }: {
    patience?: number
    now?: () => number
    after?: After
    report?: (error: unknown) => void
  } = {},
): Calls<Replay> => {
  let job: Promise<Job<Replay>> | null = null
  let handles = new Map<string, Job<Replay>>()
  let taking = Promise.resolve()
  let serial = <T>(work: () => Promise<T>) => {
    let next = taking.then(work)
    taking = next.then(() => {}, () => {})
    return next
  }
  let legacy = (asked: string) => derivedEid('outlast:' + asked)
  let take = async (run?: string) => {
    let unread = await keep.get<Unread>(UNREAD)
    if (!unread) return
    let id = 'run' in unread ? unread.run : legacy(unread.asked)
    if (run && run != id) return
    let record = 'run' in unread ? await results.get(id) : unread
    if ('out' in unread && now() - unread.ended < KEPT) {
      await results.put(id, {
        asked: unread.asked,
        ended: unread.ended,
        out: unread.out,
      }, HELD)
    }
    await keep.delete(UNREAD)
    if (record?.out && now() - record.ended < KEPT) {
      return { id, ...record, out: record.out }
    }
  }
  let reserve = (j: Job<Replay>): Promise<void> =>
    results.put(j.id!, {
      asked: j.asked,
      ...j.replay === undefined ? {} : { replay: j.replay },
      ...j.changed ? { changed: true } : {},
    }, HELD)
  let hold = (j: Job<Replay>) => {
    if (j.id) return
    j.id = mint()
    handles.set(j.id, j)
    j.pending = reserve(j)
  }
  let linkRun = async (
    j: Job<Replay>,
    link: (handle: Handle) => Promise<void>,
  ) => {
    hold(j)
    await j.pending
    await link({ asked: j.asked, run: j.id! })
  }
  let start = (
    run: Run,
    replay?: Replay,
    resumed?: { id: string; asked: string; changed: boolean },
    link?: (handle: Handle) => Promise<void>,
  ): Job<Replay> => {
    let j: Job<Replay> = {
      asked: resumed?.asked ?? new Date(now()).toISOString(),
      ended: Promise.resolve({ said: [] }),
      heard: false,
      replay,
      ...resumed?.changed ? { changed: true } : {},
    }
    if (resumed) {
      j.id = resumed.id
      j.pending = Promise.resolve()
      j.doing = 'recovering after a restart'
      handles.set(resumed.id, j)
    }
    let before = async () => {
      if (j.replay !== undefined && !j.changed) {
        j.changed = true
        if (j.pending) j.pending = j.pending.then(() => reserve(j))
      }
      if (link) await linkRun(j, link)
      else await j.pending
    }
    j.ended = Promise.resolve().then(async () => {
      if (link && replay === undefined) await before()
      return run((step) => j.doing = step, before)
    })
      .then(async (out) => {
        if (j.pending) {
          await j.pending
          let id = j.id!
          try {
            await persist(
              () =>
                results.put(id, { asked: j.asked, ended: now(), out }, HELD),
              report,
              { now, after },
            )
          } catch (error) {
            report(error)
            if (!j.issued) return out
            out = {
              failed: 'The tool finished, but its answer could not be stored.',
            }
            await results.put(id, { asked: j.asked, ended: now(), out }, HELD)
          }
        }
        return out
      })
    return j
  }
  let begin = async (
    run: Run,
    replay?: Replay,
    link?: (handle: Handle) => Promise<void>,
  ): Promise<Job<Replay>> => {
    let unread = await serial(() => take())
    if (!unread) return start(run, replay, undefined, link)
    return {
      id: unread.id,
      asked: unread.asked,
      ended: Promise.resolve(unread.out),
      heard: false,
      late: true,
    }
  }
  // Only the convenience replay is one-shot. A handle always reads its own row.
  let settle = async (
    mine: Promise<Job<Replay>> | null,
    j: Job<Replay>,
    ended: boolean,
  ) => {
    try {
      if (ended && mine && j.id && !j.heard && !j.late) {
        await keep.put(UNREAD, { run: j.id })
        if (j.heard) await keep.delete(UNREAD)
      }
    } finally {
      if (j.id && handles.get(j.id) == j) handles.delete(j.id)
      if (job == mine) job = null
    }
  }
  let track = (mine: Promise<Job<Replay>> | null, j: Job<Replay>) => {
    let close = (ended: boolean) =>
      serial(() => settle(mine, j, ended)).catch(report)
    j.ended.then(
      () => after(0, () => close(true)),
      (error) => {
        void close(false)
        report(error)
      },
    )
    return j
  }
  let hear = async (j: Job<Replay>, wait: number): Promise<Heard> => {
    let cancel = () => {}
    try {
      let out = await Promise.race([
        j.ended,
        new Promise<null>((done) =>
          cancel = after(wait, () => {
            j.issued = true
            hold(j)
            done(null)
          })
        ),
      ])
      if (out) {
        j.heard = true
        return {
          ...out,
          asked: j.asked,
          ...j.late ? { late: true as const } : {},
        }
      }
      await j.pending
      return {
        running: j.asked,
        run: j.id,
        ...j.doing ? { doing: j.doing } : {},
      }
    } finally {
      cancel()
    }
  }
  let ask = async (
    run: Run,
    wait = patience,
    replay?: Replay,
    link?: (handle: Handle) => Promise<void>,
  ) => {
    if (!job) {
      let mine: Promise<Job<Replay>> = begin(run, replay, link).then(
        (j) => track(mine, j),
        (error) => {
          if (job == mine) job = null
          throw error
        },
      )
      job = mine
    }
    let j = await job
    if (link && replay === undefined) await linkRun(j, link)
    let heard = await hear(j, wait)
    if (link && 'running' in heard) await linkRun(j, link)
    return heard
  }
  let pickup = async (
    asked: string,
    id: string,
    resume?: Resume<Replay>,
    receipt = false,
  ): Promise<Job<Replay> | Heard | undefined> => {
    let active = handles.get(id)
    if (active) return active
    let unread = await take(id)
    let record = unread ?? await results.get(id)
    if (record?.out && now() - record.ended < HELD) {
      return { ...record.out, asked, late: true }
    }
    if (record && !record.out) {
      let replay = 'replay' in record ? record.replay : undefined
      let changed = !!('changed' in record && record.changed)
      let resumed = replay === undefined ? undefined : resume?.(replay, changed)
      if (resumed) {
        return track(
          null,
          start(resumed, replay, {
            id,
            asked: record.asked,
            changed,
          }),
        )
      }
      if (receipt) return
      let error = new Error(
        'The tool execution restarted before recording an answer.',
      )
      report(error)
      let out = {
        failed: error.message + ' Check what changed before asking again.',
      }
      await results.put(id, { asked, ended: now(), out }, HELD)
      return { ...out, asked }
    }
    if (receipt) return
    return {
      asked,
      refused: {
        code: 'missing',
        text: 'This tool result is no longer pending.',
      },
    }
  }
  let read: Calls<Replay>['read'] = async (
    asked,
    wait = patience,
    run,
    resume,
  ) => {
    let active = run ? handles.get(run) : await job
    if (active && (run || active.asked == asked)) return hear(active, wait)
    let picked = await serial(() => pickup(asked, run ?? legacy(asked), resume))
    return 'heard' in picked! ? hear(picked, wait) : picked!
  }
  let recover: Calls<Replay>['recover'] = async (
    handle,
    wait = patience,
    resume,
  ) => {
    let picked = await serial(() =>
      pickup(handle.asked, handle.run, resume, true)
    )
    if (!picked) return
    if ('heard' in picked) return hear(picked, wait)
    if ('running' in picked) return picked
    let { late: _, ...heard } = picked
    return heard
  }
  let idle = () => !job && handles.size == 0
  return Object.assign(ask, { read, recover, idle })
}
