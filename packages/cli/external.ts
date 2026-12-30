import { fault } from '@yaks/api/refuse'
import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
import { command as launchCommand } from '@yaks/process/command'
// `serve` owns HTTP, not duties. Fill uncovered duty roles with an independent
// invocation of this checkout's CLI; singleton services still take the host's
// leases, and effects remain a pool. A fallback worker drains when its requesting web host ends.

import type { Bundle, Graph, News } from '@yaks/graph'
import {
  EXIT,
  gone,
  PROCESS,
  type Store,
  store as machine,
} from '@yaks/process'
import { resolve } from 'node:path'
import { launching } from './release.ts'
import { FLAGS } from './runtime.ts'

/** The commits other hosts made, handed over as they arrive (@yaks/host). */
export type Feed = (each: (news: News) => void) => () => void

/** Which duty roles no live process serves, kept rather than read again.
 *
 * Every unexited process, read whole, scans the whole process history, and the
 * feed hands a web a process row for every `yak` command run beside it, so
 * reading them all on each change and every second held the web's one thread
 * for hundreds of milliseconds at a time. They are read once. After that the
 * rows the feed hears say which processes took up or gave up a duty role, and
 * a look asks only whether the pids of the ones known still live; when the
 * feed missed some, they are read once more. A read takes long enough for the
 * feed to speak meanwhile, and may have looked before what it says, so what it
 * hears during a read is folded into what the read found. A store with no
 * feed says nothing of what changed, so each look reads it whole. The feed can
 * also fall behind, held up by news it cannot read, so a look that is about to
 * be acted on asks for a `fresh` read. */
export let coverage = (
  processes: Store,
  roles: readonly string[],
  over: (eid: string) => Promise<boolean> = (eid) => gone(processes, eid),
  fed = true,
) => {
  let wanted = new Set(roles)
  // The duty roles a process row says it serves, or undefined when the row
  // does not say (a patch that leaves its roles as they were).
  let serves = (row: Bundle): string[] | undefined => {
    let process = row[PROCESS]
    if (process === null) return []
    if (!process || typeof process != 'object' || !('roles' in process)) return
    let said = process.roles
    return Array.isArray(said) ? said.filter((role) => wanted.has(role)) : []
  }
  let known: Map<string, string[]> | undefined
  // What the feed said of each process while a read was under way, in order.
  let during: [string, string[]][] | undefined
  let fold = (into: Map<string, string[]>, eid: string, duties: string[]) => {
    if (duties.length) into.set(eid, duties)
    else into.delete(eid)
  }
  let read = async (): Promise<Map<string, string[]>> => {
    let said: [string, string[]][] = during = []
    let found = new Map(
      (await processes.running()).flatMap((row) => {
        let duties = serves(row) ?? []
        return duties.length ? [[row.entity.eid, duties] as const] : []
      }),
    )
    // Missed news while reading leaves the read's moment unknown: read again.
    if (during !== said) return read()
    during = undefined
    for (let [eid, duties] of said) fold(found, eid, duties)
    return found
  }
  return {
    /** Fold what other hosts committed; true when coverage may have moved. */
    hear: ({ applied, missed }: News): boolean => {
      if (missed) known = during = undefined
      let moved = missed
      for (let row of applied.flat()) {
        let eid = row.entity.eid
        let ended = row.$delete || row.tombstone || row[EXIT]
        let duties = ended ? [] : serves(row)
        if (!duties) continue
        moved ||= duties.length > 0 || !!known?.has(eid) || !!during
        during?.push([eid, duties])
        if (known) fold(known, eid, duties)
      }
      return moved
    },
    /** The roles asked for that no live, unexited process serves. */
    missing: async (fresh = false): Promise<string[]> => {
      if (!wanted.size) return []
      if (!known || !fed || fresh) known = await read()
      let needed = new Set(roles)
      for (let [eid, duties] of [...known]) {
        if (!duties.some((role) => needed.has(role))) continue
        if (await over(eid)) known.delete(eid)
        else duties.forEach((role) => needed.delete(role))
        if (!needed.size) break
      }
      return roles.filter((role) => needed.has(role))
    },
  }
}

export type Monitor = {
  /** The initial inspection and recovery attempt, not the monitor's lifetime. */
  checked: Promise<void>
  /** Stop observations and unfinished launches; successful workers watch the starter. */
  close: () => Promise<void>
}

type Report = (error: unknown, role?: string) => void | Promise<void>
type After = (ms: number, run: () => void | Promise<void>) => () => void

/** How long a duty role lost after start-up has to be taken up again before
 * it is a failure. A worker its supervisor restarts in place declares its
 * roles again within seconds. */
export let GRACE = 30_000

/** Continuous coverage, with one inspection/launch at a time. Notifications
 * inspect immediately; polling also catches vanished pids without exit rows.
 * What the first inspection finds uncovered is start-up: started at once and
 * never reported. A role lost after that is reported and started only once it
 * has stayed unserved for `grace`, since a stand-in started sooner races the
 * restarting worker for its service leases and keeps them, on this web's
 * code, for as long as this web runs. It is looked for once more, `fresh`,
 * before either. Launch failures retry at most once per interval, even during
 * a change storm. */
export let monitor = (options: {
  uncovered: (fresh?: boolean) => Promise<string[]>
  start: (roles: string[], signal: AbortSignal) => Promise<void>
  report: Report
  subscribe?: (changed: () => void) => () => void
  signal?: AbortSignal
  interval?: number
  grace?: number
  after?: After
  now?: () => number
}): Monitor => {
  let interval = options.interval ?? 1000
  if (!Number.isFinite(interval) || interval <= 0) {
    throw new RangeError('Duty coverage interval must be positive and finite')
  }
  let grace = options.grace ?? GRACE
  if (!Number.isFinite(grace) || grace < 0) {
    throw new RangeError('Duty coverage grace must be finite, not negative')
  }
  let after: After = options.after ?? ((ms, run) => {
    let timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  })
  let now = options.now ?? Date.now
  let stop = new AbortController()
  let off = () => {}
  let cancel = () => {}
  let busy: Promise<void> | undefined
  let dirty = false
  // Each uncovered role: since when, and whether its loss was reported.
  let lost: Map<string, { since: number; said: boolean }> | undefined
  let retry = 0
  // A telemetry outage must not prevent restoring coverage or retrying it.
  let report = (error: unknown, role?: string) => {
    try {
      // Invoke before launch, but never wait for tracker delivery: the tracker
      // may itself need the duty we are restoring. The host owns its flush.
      void Promise.resolve(options.report(error, role)).catch(() => {})
    } catch { /* the host owns telemetry delivery */ }
  }
  let check = async () => {
    try {
      let needed = await options.uncovered()
      if (stop.signal.aborted) return
      // What the first inspection finds is start-up: due at once, and no
      // loss to report. A role lost later is due once it outlasts the grace.
      let at = now()
      let before = lost
      let found = (role: string) =>
        before?.get(role) ??
          (before
            ? { since: at, said: false }
            : { since: -Infinity, said: true })
      let losses = lost = new Map(needed.map((role) => [role, found(role)]))
      let due = needed.filter((role) => at - losses.get(role)!.since >= grace)
      if (
        before && due.length &&
        (at >= retry || due.some((role) => !losses.get(role)!.said))
      ) {
        let still = new Set(await options.uncovered(true))
        if (stop.signal.aborted) return
        for (let role of needed) if (!still.has(role)) losses.delete(role)
        due = due.filter((role) => still.has(role))
      }
      for (let role of due) {
        let loss = losses.get(role)!
        if (loss.said) continue
        loss.said = true
        report(new Error(`No live process serves duty role "${role}"`), role)
      }
      if (!due.length || stop.signal.aborted || now() < retry) return
      // Set before launching: its own process writes can notify us too.
      retry = now() + interval
      try {
        await options.start(due, stop.signal)
      } catch (error) {
        retry = now() + interval
        if (!stop.signal.aborted) {
          for (let role of due) report(error, role)
        }
      }
    } catch (error) {
      if (!stop.signal.aborted) report(error)
    }
  }
  let request = (): Promise<void> => {
    if (stop.signal.aborted) return Promise.resolve()
    dirty = true
    if (busy) return busy
    cancel()
    busy = (async () => {
      // Yield before inspecting so `busy` is assigned even for sync seams.
      await Promise.resolve()
      while (dirty && !stop.signal.aborted) {
        dirty = false
        await check()
      }
    })().finally(() => {
      busy = undefined
      if (!stop.signal.aborted) cancel = after(interval, request)
    })
    return busy
  }
  let close = async () => {
    if (!stop.signal.aborted) {
      stop.abort()
      cancel()
      off()
      options.signal?.removeEventListener('abort', abort)
    }
    await busy
  }
  let abort = () => void close()
  if (options.signal?.aborted) stop.abort()
  else {
    options.signal?.addEventListener('abort', abort, { once: true })
    off = options.subscribe?.(() => void request()) ?? off
  }
  return { checked: request(), close }
}

type Child = {
  pid: number
  status: Promise<{ code: number }>
  unref: () => void
  kill: (signal: 'SIGTERM') => void
  /** The end of what the worker wrote to stderr, once it closes. */
  told?: Promise<string>
}

/** The last `limit` characters `stream` carries, once it ends. */
export let tail = async (
  stream: ReadableStream<Uint8Array>,
  limit = 4000,
): Promise<string> => {
  let text = ''
  let decoder = new TextDecoder()
  for await (let chunk of stream) {
    text = (text + decoder.decode(chunk, { stream: true })).slice(-limit)
  }
  return (text + decoder.decode()).trim()
}

// What the worker said before it exited, waiting at most a second for its
// stderr to close: a process it started may still hold it open.
let telling = async (child: Child): Promise<string> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  let late = new Promise<string>((done) => timer = setTimeout(done, 1000, ''))
  try {
    return await Promise.race([child.told ?? '', late])
  } finally {
    clearTimeout(timer)
  }
}

/** Readiness is written only after the worker has assembled its duty host.
 * Death and timeout are errors, not a web server silently leaving work owed.
 * Only failed launches are stopped; this is not the managed process launcher. */
export let ready = async (
  child: Child,
  read: () => Promise<string | undefined>,
  timeout = 120000,
  pause: () => Promise<void> = () =>
    new Promise((done) => setTimeout(done, 50)),
  now: () => number = Date.now,
  signal?: AbortSignal,
): Promise<void> => {
  let ended: number | undefined
  child.unref()
  child.status.then((status) => ended = status.code, () => ended = -1)
  let deadline = now() + timeout
  let abort = () => {}
  let cancelled = new Promise<never>((_done, reject) => {
    abort = () => reject(signal?.reason ?? new Error('Duty launch cancelled'))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
  try {
    while (true) {
      let said = await Promise.race([read(), cancelled])
      signal?.throwIfAborted()
      if (ended != null) {
        let told = await telling(child)
        throw new Error(
          `Duty worker exited before readiness (code ${ended})` +
            (told ? `:\n${told}` : ''),
        )
      }
      if (said?.trim() == String(child.pid)) return
      if (now() >= deadline) {
        throw new Error(`Duty worker did not become ready within ${timeout}ms`)
      }
      await Promise.race([pause(), cancelled])
    }
  } catch (error) {
    if (ended == null) {
      try {
        child.kill('SIGTERM')
      } catch (failure) {
        if (!(failure instanceof disk.errors.NotFound)) throw failure
      }
    }
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
  }
}

// Each worker's open stdin, held for as long as the worker runs.
let tethers = new Set<WritableStream<Uint8Array>>()

let start = async (
  path: string,
  roles: string[],
  signal: AbortSignal,
): Promise<void> => {
  let dir = await disk.makeTempDir({ prefix: 'yak-work-' })
  let file = `${dir}/ready`
  // The worker keeps its code record beside its ready file for as long as it
  // runs (./code.ts), so the dir goes once the worker has ended.
  let clear = () =>
    disk.remove(dir, { recursive: true }).catch((error) =>
      fault(error, `removing ${dir}`)
    )
  let launched = false
  try {
    // A detached child keeps the worker outside web shutdown's process group,
    // on macOS too, which ships no setsid(1). Its stdin is the tether: this
    // web holds the pipe and never writes it, so the worker sees it close when
    // the web ends, however it ends. Never call `yak` from PATH: it may name
    // another checkout.
    signal.throwIfAborted()
    // Role names may start with @ (a package service). The CLI expands @file
    // values, so pass the list through a file rather than as a literal path.
    let selected = `${dir}/roles`
    await disk.writeTextFile(selected, roles.join(','))
    let child = launchCommand(system.execPath(), {
      args: [
        'run',
        ...FLAGS,
        '--config',
        await launching(() => Promise.resolve(dir)),
        // The `yak` this command runs, beside its config: a command from a
        // checkout runs its snapshot's (./runtime.ts `launch`).
        new URL('./yak.ts', import.meta.url).href,
        '--config',
        resolve(path),
        'work',
        '--tethered',
        '--roles',
        `@${selected}`,
        '--ready',
        file,
      ],
      stdin: 'piped',
      stdout: 'null',
      // Read to its end, so a worker that dies says why; it never fills.
      stderr: 'piped',
      detached: true,
    }).spawn()
    launched = true
    child.status.then(clear, clear)
    let told = tail(child.stderr).catch((error) =>
      `stderr unreadable: ${error}`
    )
    tethers.add(child.stdin)
    let untie = () => void tethers.delete(child.stdin)
    child.status.then(untie, untie)
    await ready(
      {
        pid: child.pid,
        status: child.status,
        unref: () => child.unref(),
        kill: (signal) => child.kill(signal),
        told,
      },
      async () => {
        try {
          return await disk.readTextFile(file)
        } catch (error) {
          if (error instanceof disk.errors.NotFound) return undefined
          throw error
        }
      },
      undefined,
      undefined,
      undefined,
      signal,
    )
  } catch (error) {
    if (!launched) await clear()
    throw error
  }
}

/** Ensure duties outside this web host, without importing their facets here.
 * The host's feed observes independent workers; polling covers dead pids and
 * stores without a feed. A web with no inline duties still owns this monitor. */
export let external = (
  graph: Pick<Graph, 'read' | 'apply' | 'get'>,
  path: string,
  roles: readonly string[],
  options: { report: Report; signal: AbortSignal; feed?: Feed },
): Monitor => {
  if (!roles.length) {
    return { checked: Promise.resolve(), close: () => Promise.resolve() }
  }
  let { feed, ...rest } = options
  let covered = coverage(machine(graph), roles, undefined, !!feed)
  return monitor({
    ...rest,
    subscribe: feed &&
      ((changed) => feed((news) => void (covered.hear(news) && changed()))),
    uncovered: covered.missing,
    start: (roles, signal) => start(path, roles, signal),
  })
}
