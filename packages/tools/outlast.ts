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

/** How long a completed answer stays available by its handle. */
export let KEPT: number = 15 * 60_000

/** How a call ended: its answer, or the refusal it said. */
export type Ended =
  & { timing?: string }
  & (
    | { said: Bundle[] }
    | { refused: { code: string; text: string; summary?: string } }
  )

/** What a caller hears: how the call ended, when it was asked, and whether it
 * was asked by an earlier call that heard it still running; or that it is,
 * and what it is doing when the run has said. */
export type Heard =
  | Ended & { asked: string; late?: true }
  | { running: string; run?: string; doing?: string }

/** A run: given how to say what it is doing now, it ends. */
export type Run = (doing: (step: string) => void) => Promise<Ended>

/** The object's own storage, as much of it as this keeps. */
export type Keep = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
}

export type KeptRun =
  & { asked: string }
  & ({ ended: number; out: Ended } | { ended?: undefined; out?: undefined })

/** The durable record of each invocation for which a handle was issued. */
export type RunResults<T = KeptRun> = {
  get(run: string): Promise<T | undefined>
  put(run: string, record: T): Promise<void>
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
  put: async (id, record) => {
    let at = time.now()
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

export type Receipt = { started: string } | { heard: Heard }

export type Attempt = {
  before(): Promise<void>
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
  ask(key: string, work: (attempt: Attempt) => Promise<Heard>): Promise<Heard>
  effect(attempt: string): Promise<void>
} => {
  let pending = new Map<string, Promise<Heard>>()
  let effects = new Map<string, () => Promise<void>>()
  let run = async (
    key: string,
    work: (attempt: Attempt) => Promise<Heard>,
  ): Promise<Heard> => {
    let record = await results.get(key)
    if (record && 'heard' in record) return record.heard
    if (record) {
      let error = Error(
        'A tool run was interrupted after beginning work that may have changed state.',
      )
      report(error)
      let heard: Heard = {
        asked: record.started,
        refused: {
          code: 'unavailable',
          text: error.message + ' Check what changed before asking again.',
        },
      }
      await results.put(key, { heard })
      return heard
    }
    let started = new Date(now()).toISOString()
    let marked: Promise<void> | undefined
    let saved: Promise<void> | undefined
    let mark = () => results.put(key, { started })
    let before = () => marked ??= saved ? saved.catch(mark) : mark()
    let within: Attempt['within'] = async (work) => {
      let attempt = mint()
      effects.set(attempt, before)
      try {
        return await work(attempt)
      } finally {
        effects.delete(attempt)
      }
    }
    let heard = await work({ before, within })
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
    ask(key, work) {
      let id = derivedEid('outlast-receipt:' + key)
      let active = pending.get(id)
      if (active) return active
      active = run(id, work).finally(() => pending.delete(id))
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
type Job = {
  id?: string
  asked: string
  ended: Promise<Ended>
  pending?: Promise<void>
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

let timer: After = (ms, callback) => {
  let t = setTimeout(callback, ms)
  return () => clearTimeout(t)
}

/** Calls sharing an invocation key and lookup of a particular pending run. */
export type Calls = {
  (run: Run, wait?: number): Promise<Heard>
  read(asked: string, wait?: number, run?: string): Promise<Heard>
}

/** One key's calls share a run, each waiting up to `patience`. The run
 * answers with its result or refusal. */
export let outlasting = (keep: Keep, results: RunResults, {
  patience = PATIENCE,
  now = Date.now,
  after = timer,
  report = console.error,
}: {
  patience?: number
  now?: () => number
  after?: After
  report?: (error: unknown) => void
} = {}): Calls => {
  let job: Promise<Job> | null = null
  let taking = Promise.resolve()
  let legacy = (asked: string) => derivedEid('outlast:' + asked)
  let take = (run?: string) => {
    let next = taking.then(async () => {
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
        })
      }
      await keep.delete(UNREAD)
      if (record?.out && now() - record.ended < KEPT) {
        return { id, ...record, out: record.out }
      }
    })
    taking = next.then(() => {}, () => {})
    return next
  }
  let begin = async (run: Run): Promise<Job> => {
    let unread = await take()
    if (unread) {
      return {
        id: unread.id,
        asked: unread.asked,
        ended: Promise.resolve(unread.out),
        heard: false,
        late: true,
      }
    }
    let j: Job = {
      asked: new Date(now()).toISOString(),
      ended: Promise.resolve({ said: [] }),
      heard: false,
    }
    j.ended = run((step) => j.doing = step).then(async (out) => {
      if (j.pending) {
        await j.pending
        let id = j.id!
        try {
          await persist(
            () => results.put(id, { asked: j.asked, ended: now(), out }),
            report,
            { now, after },
          )
        } catch (error) {
          report(error)
          out = {
            refused: {
              code: 'unavailable',
              text: 'The tool finished, but its answer could not be stored.',
            },
          }
          await results.put(id, { asked: j.asked, ended: now(), out })
        }
      }
      return out
    })
    return j
  }
  // Only the convenience replay is one-shot. A handle always reads its own row.
  let settle = async (mine: Promise<Job>, j: Job) => {
    try {
      if (j.id && !j.heard && !j.late) {
        await keep.put(UNREAD, { run: j.id })
        if (j.heard) await keep.delete(UNREAD)
      }
    } finally {
      if (job == mine) job = null
    }
  }
  let hear = async (j: Job, wait: number): Promise<Heard> => {
    let cancel = () => {}
    try {
      let out = await Promise.race([
        j.ended,
        new Promise<null>((done) =>
          cancel = after(wait, () => {
            j.id ??= mint()
            j.pending ??= results.put(j.id, { asked: j.asked })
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
  let ask = async (run: Run, wait = patience) => {
    if (!job) {
      let mine: Promise<Job> = begin(run).then((j) => {
        j.ended.then(
          () => after(0, () => settle(mine, j).catch(report)),
          (error) => {
            if (job == mine) job = null
            report(error)
          },
        )
        return j
      }, (error) => {
        if (job == mine) job = null
        throw error
      })
      job = mine
    }
    return hear(await job, wait)
  }
  let read = async (
    asked: string,
    wait = patience,
    run?: string,
  ): Promise<Heard> => {
    let active = await job
    if (active && (run ? active.id == run : active.asked == asked)) {
      return hear(active, wait)
    }
    let id = run ?? legacy(asked)
    let unread = await take(id)
    let record = unread ?? await results.get(id)
    if (record?.out && now() - record.ended < KEPT) {
      return { ...record.out, asked, late: true }
    }
    if (record && !record.out) {
      let error = new Error(
        'The tool execution restarted before recording an answer.',
      )
      report(error)
      let out = { refused: { code: 'unavailable', text: error.message } }
      await results.put(id, { asked, ended: now(), out })
      return { ...out, asked }
    }
    return {
      asked,
      refused: {
        code: 'missing',
        text: 'This tool result is no longer pending.',
      },
    }
  }
  return Object.assign(ask, { read })
}
