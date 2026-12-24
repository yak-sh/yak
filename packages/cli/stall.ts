import * as system from '@yaks/process/system'
import * as disk from '@yaks/file/io'
// How long a thread was held, and whether the box held it. Linux keeps, for
// each thread, the time it ran on a CPU and the time it waited, runnable, for
// one (/proc/<thread>/schedstat). A span's own time is its wall clock less
// that wait: what it would have taken on an idle box. A busy box stretches
// every thread's wall clock by its wait and by nothing else, so a span judged
// by its own time reports what the code did, never how busy the box was.

/** What a thread has spent since it started, in ms: on a CPU, and waiting
 * for one; the turns it took on a CPU, each after a wait of its own, so a long
 * wait over many turns is a thread that blocked often, not one held off a CPU;
 * and the bytes it had storage read for it (page cache hits left out), where
 * the platform says. */
export type Spent = {
  cpu: number
  wait: number
  turns?: number
  read?: number
}

let readBytes = (thread: string): number | undefined => {
  try {
    let text = disk.readTextFileSync(`/proc/${thread}/io`)
    let bytes = Number(/^read_bytes: (\d+)$/m.exec(text)?.[1])
    return Number.isFinite(bytes) ? bytes : undefined
  } catch {
    return undefined
  }
}

/** What `thread` (a path under /proc: `thread-self`, or `<pid>/task/<tid>`)
 * has spent; undefined where the platform does not say. */
export let spent = (thread: string): Spent | undefined => {
  try {
    let [cpu, wait, turns] = disk.readTextFileSync(`/proc/${thread}/schedstat`)
      .split(' ').map(Number)
    if (!Number.isFinite(wait)) return undefined
    let read = readBytes(thread)
    return {
      cpu: cpu / 1e6,
      wait: wait / 1e6,
      ...Number.isFinite(turns) ? { turns } : {},
      ...read == undefined ? {} : { read },
    }
  } catch {
    return undefined
  }
}

/** This thread's path under /proc, as {@link spent} takes it from another
 * thread of the same process; undefined where the platform has none. */
export let thread = (): string | undefined => {
  try {
    return disk.readLinkSync('/proc/thread-self')
  } catch {
    return undefined
  }
}

/// since({ cpu: 1, wait: 2 }, { cpu: 4, wait: 7 }) -> { cpu: 3, wait: 5 }
/// since({ cpu: 1, wait: 2, read: 10 }, { cpu: 4, wait: 7, read: 30 }) -> { cpu: 3, wait: 5, read: 20 }
/// since({ cpu: 1, wait: 2, turns: 3 }, { cpu: 4, wait: 7, turns: 9 }) -> { cpu: 3, wait: 5, turns: 6 }
/// since(undefined, { cpu: 4, wait: 7 }) -> undefined
/** What was spent between two readings of one thread. */
export let since = (a?: Spent, b?: Spent): Spent | undefined =>
  a && b
    ? {
      cpu: b.cpu - a.cpu,
      wait: b.wait - a.wait,
      ...a.turns != undefined && b.turns != undefined
        ? { turns: b.turns - a.turns }
        : {},
      ...a.read != undefined && b.read != undefined
        ? { read: b.read - a.read }
        : {},
    }
    : undefined

/// own(10_000, { cpu: 2000, wait: 7000 }) -> 3000
/// own(10_000, undefined) -> 10_000
/** A span's own time: `ms` of wall clock less what the thread waited for a
 * CPU in it. Where the platform does not say, all of it. */
export let own = (ms: number, s?: Spent): number => ms - (s?.wait ?? 0)

let secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/// millis(12.4) -> '12 ms'
/** A span too short to tell in tenths of a second. */
export let millis = (ms: number): string => `${Math.round(ms)} ms`

/// how('its worker', 10_000, { cpu: 1500, wait: 7000 }) -> 'in 10.0 s its worker ran 1.5 s on a CPU, waited 7.0 s for one and was off one 1.5 s'
/// how('its worker', 10_000, { cpu: 500, wait: 0, read: 81920 }) -> 'in 10.0 s its worker ran 0.5 s on a CPU, waited 0.0 s for one and was off one 9.5 s, and had the disk read 0.1 MB'
/// how('its worker', 10_000, { cpu: 600, wait: 5400, turns: 98000 }) -> 'in 10.0 s its worker ran 0.6 s on a CPU, waited 5.4 s for one over 98000 turns and was off one 4.0 s'
/// how('its worker', 10_000) -> 'the platform does not say how its worker spent 10.0 s'
/// how('its worker', 577, { cpu: 90, wait: 7 }, millis) -> 'in 577 ms its worker ran 90 ms on a CPU, waited 7 ms for one and was off one 480 ms'
/** How `who` spent `ms` of wall clock, each time said by `say`. Time off a CPU
 * not waiting for one is a call that blocked it: a lock, the disk, memory
 * paged back in. */
export let how = (who: string, ms: number, s?: Spent, say = secs): string =>
  s
    ? `in ${say(ms)} ${who} ran ${say(s.cpu)} on a CPU, waited ` +
      `${say(s.wait)} for one` +
      (s.turns == undefined ? '' : ` over ${s.turns} turns`) +
      ` and was off one ${say(off(ms, s))}` +
      (s.read == undefined
        ? ''
        : `, and had the disk read ${(s.read / 1e6).toFixed(1)} MB`)
    : `the platform does not say how ${who} spent ${say(ms)}`

/// off(10_000, { cpu: 1500, wait: 7000 }) -> 1500
/** The ms of `ms` a thread spent off a CPU, not waiting for one: blocked. */
export let off = (ms: number, s: Spent): number =>
  Math.max(0, ms - s.cpu - s.wait)

/** Watches this thread's event loop with a tick every `every` ms. A tick that
 * comes `after` ms late or more of its own time means the thread was held by
 * its own work or a call that blocked: that is told to `report`, with how it
 * spent the time. One late only because the box kept it waiting for a CPU is
 * a line to `note`. Returns its stop. */
export let stalls = ({
  report,
  note = console.warn,
  every = 1000,
  after = 5000,
  read = () => spent('thread-self'),
  now = () => performance.now(),
  sample,
  tick = (fn: () => void, ms: number) => {
    let id = system.setInterval(fn, ms)
    system.unrefTimer(id)
    return () => system.clearInterval(id)
  },
}: {
  report: (error: Error) => void
  note?: (line: string) => void
  every?: number
  after?: number
  read?: () => Spent | undefined
  now?: () => number
  /** Rotate sparse stack samples; a held tick receives its running stacks. */
  sample?: (
    ms: number,
    held: boolean,
  ) => Promise<string | undefined> | undefined
  /** run `fn` every `ms` and return its stop */
  tick?: (fn: () => void, ms: number) => () => void
}): () => void => {
  let last = now(), was = read()
  return tick(() => {
    let at = now(), is = read()
    let gap = at - last, s = since(was, is)
    last = at
    was = is
    let late = gap - every
    let held = late >= after && own(late, s) >= after
    let sampled = sample?.(gap, held)
    if (late < after) return
    let said = `the main thread was held ${secs(late)}`
    let why = how('the main thread', gap, s)
    if (own(late, s) < after) return note(`${said}, by the box: ${why}`)
    let tell = (stack?: string) =>
      report(Object.assign(
        new Error(said, {
          cause: new Error(
            why + (stack ? `\nsampled while held:\n${stack}` : ''),
          ),
        }),
        { name: 'Stalled' },
      ))
    if (!sampled) return tell()
    void sampled.then(
      tell,
      (error) => tell(`stack sampling failed: ${String(error)}`),
    )
  }, every)
}
