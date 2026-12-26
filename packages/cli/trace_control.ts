import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
// Capture controls live beside the watched database, not inside it. Idle work
// consults memory only; an unreferenced timer refreshes it between operations.
import type { Command } from './run.ts'
import type { Config } from './config.ts'

export type TraceSelection = { requested: boolean; rate: number }
export type TraceSetting = {
  next?: number
  rate?: number
  process?: number
  /** keep the next finished minute of the process's main-thread stacks */
  profile?: boolean
}
export type TraceState = { next: number; rate: number; process?: number }
type Bucket = { next: number; rate?: number; profile?: boolean }
type State = { next: number; rate: number; processes: Record<string, Bucket> }
// OS advisory locks are process-wide on some platforms. Serialize handles
// inside this process as well as locking against other processes.
let pending = new Map<string, Promise<unknown>>()
let serial = <T>(path: string, run: () => Promise<T>): Promise<T> => {
  let before = pending.get(path) ?? Promise.resolve()
  let next = before.catch(() => {}).then(run)
  pending.set(path, next)
  void next.finally(() => {
    if (pending.get(path) == next) pending.delete(path)
  }).catch(() => {})
  return next
}
let empty = (): State => ({ next: 0, rate: 0, processes: {} })
let valid = (said: TraceSetting): void => {
  if (
    said.next != null && (!Number.isSafeInteger(said.next) || said.next < 0)
  ) {
    throw new Error('--next must be a nonnegative safe integer')
  }
  if (
    said.rate != null &&
    (!Number.isFinite(said.rate) || said.rate < 0 || said.rate > 1)
  ) {
    throw new Error('--rate must be between zero and one')
  }
  if (
    said.process != null &&
    (!Number.isSafeInteger(said.process) || said.process <= 0)
  ) {
    throw new Error('--process must be a positive process ID')
  }
  if (said.profile && said.process == null) {
    throw new Error('--profile needs --process')
  }
}
let decoded = (text: string): State => {
  let said = JSON.parse(text) as State
  valid(said)
  if (
    said.next == null || said.rate == null || !said.processes ||
    typeof said.processes != 'object'
  ) {
    throw new Error('invalid trace control')
  }
  for (let [pid, bucket] of Object.entries(said.processes)) {
    valid({ ...bucket, process: Number(pid) })
    if (bucket.next == null) throw new Error('invalid trace control')
  }
  return said
}

// `path` is the control file's, beside the database.
let profilePath = (path: string, pid: number) =>
  path.replace(/\.trace\.json$/, `.${pid}.cpuprofile`)

/** Shared capture budget for this database. A PID-specific budget takes
 * precedence over the global one; a PID rate overrides the global rate.
 * Opening never writes. Only arming or consuming an armed capture writes, and
 * an advisory lock serializes those changes across independent box processes.
 * Another process's arming is noticed within `every` ms. */
export let traceControl = (db: string, pid = system.pid, every = 250) => {
  let memory = db == ':memory:'
  let path = new URL(`${db}.trace.json`, `file://${system.cwd()}/`).pathname
  let directory = path.slice(0, path.lastIndexOf('/')) || '.'
  let state = empty()
  let closed = false
  let timer: ReturnType<typeof system.setInterval> | undefined
  let signature: string | undefined
  let changing = false, polling = false, revision = 0
  let read = async (): Promise<State> => {
    if (memory) return state
    try {
      return decoded(await disk.readTextFile(path))
    } catch (error) {
      if (error instanceof disk.errors.NotFound) return empty()
      throw error
    }
  }
  // Only a changed sidecar is decoded. Poll asynchronously so a slow name
  // lookup cannot hold the watched event loop. Do not queue polls behind slow
  // reads, or let a poll started before a local change replace that change.
  let fingerprint = async () => {
    try {
      let file = await disk.stat(path)
      return JSON.stringify([file.mtime?.getTime(), file.size, file.ino])
    } catch {
      return undefined
    }
  }
  let poll = async () => {
    if (closed || changing || polling) return
    polling = true
    let was = revision
    try {
      let next = await fingerprint()
      if (closed || was != revision || next === signature) return
      // Broken controls cannot break the work being watched or arm by accident.
      let fresh = await read().catch(empty)
      if (closed || was != revision) return
      signature = next
      state = fresh
    } finally {
      polling = false
    }
  }
  let ready = memory ? undefined : poll()
  if (!memory) {
    timer = system.setInterval(() => void poll(), every)
    system.unrefTimer(timer)
  }
  let rate = () => state.processes[String(pid)]?.rate ?? state.rate
  let armed = () =>
    (state.processes[String(pid)]?.next ?? 0) > 0 || state.next > 0
  let locked = async <T>(change: () => T): Promise<T> => {
    if (closed) throw new Error('trace control is closed')
    if (memory) return change()
    return await serial(path, async () => {
      if (closed) throw new Error('trace control is closed')
      await disk.mkdir(directory, { recursive: true })
      let file = await disk.open(`${path}.lock`, { create: true, write: true })
      try {
        await file.lock(true)
        if (closed) throw new Error('trace control is closed')
        changing = true
        revision++
        state = await read()
        if (closed) throw new Error('trace control is closed')
        let before = JSON.stringify(state)
        let result = change()
        let after = JSON.stringify(state)
        if (before == after) return result
        let temporary = `${path}.${crypto.randomUUID()}.tmp`
        try {
          await disk.writeTextFile(temporary, after + '\n', {
            mode: 0o600,
          })
          await disk.rename(temporary, path)
        } finally {
          await disk.remove(temporary).catch(() => {})
        }
        signature = await fingerprint()
        return result
      } finally {
        changing = false
        await file.unlock()
        file.close()
      }
    })
  }
  return {
    take: async (): Promise<TraceSelection> => {
      await ready
      if (closed || !armed()) {
        return { requested: false, rate: rate() }
      }
      return locked(() => {
        let targeted = state.processes[String(pid)]
        let bucket = targeted && targeted.next > 0 ? targeted : state
        let requested = bucket.next > 0
        if (requested) bucket.next--
        return { requested, rate: rate() }
      })
    },
    /** Write this process's sampled stacks beside the database, where they
     * were asked for: once for each arming. */
    profiled: async (profile: unknown): Promise<void> => {
      await ready
      if (closed || !state.processes[String(pid)]?.profile) return
      await locked(() => {
        delete state.processes[String(pid)]?.profile
      })
      await disk.writeTextFile(
        profilePath(path, pid),
        JSON.stringify(profile),
        { mode: 0o600 },
      )
    },
    set: (said: TraceSetting): Promise<TraceState> => {
      valid(said)
      return locked(() => {
        let bucket = said.process == null
          ? state
          : state.processes[String(said.process)] ??= { next: 0 }
        if (said.next != null) bucket.next = said.next
        if (said.rate != null) bucket.rate = said.rate
        if (said.profile != null) {
          state.processes[String(said.process)].profile = said.profile
        }
        return {
          next: bucket.next,
          rate: bucket.rate ?? state.rate,
          ...said.process != null ? { process: said.process } : {},
        }
      })
    },
    close: () => {
      closed = true
      if (timer != null) system.clearInterval(timer)
    },
  }
}

/** This command never opens the watched graph. Target the web server with
 * `yak trace --config FILE --process SERVER_PID --next N`. */
export let traceCommand = (config: Config): Command => ({
  name: 'trace',
  title: 'Arm box traces',
  description:
    'Capture the next N box operations or set their sampling rate. --process targets one server or worker PID; without it, all processes sharing this config consume one budget. Controls are written beside the database, without opening it.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      next: {
        type: 'integer',
        minimum: 0,
        description: 'the next N operations to capture',
      },
      rate: {
        type: 'number',
        minimum: 0,
        maximum: 1,
        description: 'ordinary sampling probability, default zero',
      },
      process: {
        type: 'integer',
        minimum: 1,
        description: 'capture only this server or worker PID',
      },
      profile: {
        type: 'boolean',
        description:
          "write the next finished minute of that PID's main-thread stacks to <db>.<pid>.cpuprofile",
      },
    },
  },
  run: async (args, context) => {
    if (!config.db || config.db == ':memory:') {
      throw new Error('trace needs a config naming a database file')
    }
    if (args.next == null && args.rate == null && !args.profile) {
      throw new Error('trace needs --next, --rate or --profile')
    }
    let control = traceControl(config.db)
    try {
      let result = await control.set(args as TraceSetting)
      context.out(JSON.stringify(result))
      return 0
    } finally {
      control.close()
    }
  },
})
