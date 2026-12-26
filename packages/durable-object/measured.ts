/**
 * Names the work that held an object: the clock moves only on I/O, so a piece
 * of work that only computed over the object's own SQLite measures 0 ms, and
 * the rows it read are what name it.
 *
 * @module
 */
import { type Ceiling, heaviest, meter } from './ceiling.ts'

/** The rows a piece of work reads that are logged however briefly it ran:
 * what holds an object for most of a second over its own SQLite. */
export let HEAVY = 100_000
/** How long a piece of work runs, in ms, before it is logged whatever it
 * read. */
export let SLOW = 500

/** Where a line about heavy work goes. */
export type Log = (said: string, detail: Record<string, unknown>) => void

/** Runs `run`, logged as `said` with `name` when it was slow or heavy.
 * `tally` hears the rows its own statements read. */
export type Measured = <T>(
  said: string,
  name: string,
  run: () => T | Promise<T>,
  tally?: (read: number) => void,
) => Promise<T>

let info: Log = (said, detail) => console.info(said, detail)

/** Measures an object's work against its ceiling. In a line, `read` is what
 * the work's own statements read and `object` what every statement on the
 * object read meanwhile, so work that waited on others is told from work that
 * read. */
export let measuring = (
  ceiling: () => Pick<Ceiling, 'metered' | 'counted'>,
  log: Log = info,
): Measured =>
async (said, name, run, tally) => {
  let start = Date.now(), before = ceiling().counted().read
  let own = meter(true)
  try {
    return await ceiling().metered(async () => await run(), own)
  } finally {
    tally?.(own.read)
    let ms = Date.now() - start
    let object = ceiling().counted().read - before
    if (ms >= SLOW || own.read >= HEAVY || object >= HEAVY) {
      let statements = own.read >= HEAVY ? heaviest(own) : []
      log(said, {
        name,
        ms,
        read: own.read,
        bytes: own.bytes,
        object,
        ...statements.length ? { statements } : {},
      })
    }
  }
}

/** The rows many light phases read, summed by name, so phases that are each
 * under {@link HEAVY} but heavy together are still named. */
export let phases = (log: Log = info): {
  add: (phase: string, read: number) => void
  end: (said: string) => void
} => {
  let held: Record<string, { n: number; read: number }> = {}
  return {
    add: (phase, read) => {
      let at = held[phase] ??= { n: 0, read: 0 }
      at.n++
      at.read += read
    },
    end: (said) => {
      let read = Object.values(held).reduce((n, p) => n + p.read, 0)
      if (read >= HEAVY) log(said, { read, phases: held })
    },
  }
}
