// The piece of work an object is doing now, among what it ran lately
// (./held.ts): the rows it reads count to it, and so do those of what it sets
// off, until that names itself.
import { AsyncLocalStorage } from 'node:async_hooks'
import { held, type Lately, type Ran } from './held.ts'

/** What an object lends the record of its work. */
export type AtWorkHost = {
  now: () => number
  /** runs work, its written rows billed to `what` (`Durable.billed`) */
  billed: <T>(what: string, run: () => T | Promise<T>) => T | Promise<T>
}

/** One object's work, now and lately. */
export type AtWork = {
  lately: Lately
  /** the piece of work this call runs within, if any */
  doing: () => Ran | undefined
  /** Runs one piece of work, named `what`. `about` is what it was asked, and
   * `entry` the way into the object it came by, `what` where unsaid. */
  run: <T>(
    what: string,
    run: () => T | Promise<T>,
    said?: { about?: string; entry?: string },
  ) => Promise<T>
  /** counts the rows a statement read to the work running it */
  read: (rows: number, shape?: () => string) => void
}

export let atWork = (host: AtWorkHost): AtWork => {
  let lately = held(), store = new AsyncLocalStorage<Ran>()
  let doing = () => store.getStore()
  return {
    lately,
    doing,
    run: async (what, run, { about, entry = what } = {}) => {
      let one = lately.begin(what, host.now())
      one.entry = entry
      if (about) one.about = about
      try {
        return await store.run(one, () => host.billed(what, run))
      } finally {
        lately.end(one, host.now())
      }
    },
    read: (rows, shape) => {
      let one = doing()
      if (one && rows) lately.read(one, rows, host.now(), shape)
    },
  }
}
