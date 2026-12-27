// The live rows a store that made its first branch takes as their first
// versions (@yaks/sqlite `paced`), a page of entities at a time. The host
// lends its transaction, its ceiling and its alarm.
import type { Clock } from '@yaks/fp'
import { Unseeded } from '@yaks/sqlite'
import { PAUSE, SHARE } from './mover.ts'

/** What a host lends a store to take its first versions. */
export type FirstVersionsHost = {
  /** whether any live row still owes its first version */
  owed: () => boolean
  /** whether rows its history no longer keeps are still to be cleared, which
   * the alarm works off after the first versions and no branch waits for */
  clearing: () => boolean
  /** takes one page in a transaction, where `admit` takes the rows it would
   * write; false when it did not */
  page: (admit: (written: number) => boolean) => boolean
  /** runs a page without waiting on a window already spent */
  take: (run: () => void) => void
  /** how long until `written` more rows fit this share of the windows */
  under: (share: number, written: number) => number
  /** the pages a pass takes, where not `PAGES` */
  pages: () => number | undefined
  /** told after a pass, since the versions are the store's file */
  weigh: () => void
  /** sets the alarm that takes the rest */
  arm: (at: number) => Promise<unknown>
  clock: () => Clock
  now: () => number
  yielded: () => Promise<void>
}

export type FirstVersions = {
  /** one pass, and when the next is due; null once none is owed */
  pass: () => Promise<number | null>
  /** every page, for a request that makes the first branch */
  all: () => Promise<void>
}

/** The pages a pass takes before the alarm comes back for the rest. */
let PAGES = 8
/** The longest a first branch waits on its store's first versions. */
let WAIT = 20_000

/** A store's first versions. */
export let firstVersions = (host: FirstVersionsHost): FirstVersions => {
  // Each page fits the mover's share of the store's windows, with the object
  // yielded between them. A page no window could hold is taken, as a deploy's
  // schema is. A branch's own request (`asked`) takes each page without
  // waiting on a window its store already spent: a store past its rows still
  // makes the branch its fix is tested on. The first versions are the store's
  // own size, once, so they never run away.
  let pass = async (asked: boolean): Promise<number | null> => {
    let owed = () => host.owed() || !asked && host.clearing()
    if (!owed()) return null
    let wait = 0
    let pages = host.pages() ?? PAGES
    let taken = () => host.take(() => void host.page(() => true))
    for (let n = 0; n < pages && owed(); n++) {
      if (n) await host.yielded()
      if (asked) {
        taken()
        continue
      }
      let fits = (written: number) => !(wait = host.under(SHARE, written))
      if (!host.page(fits)) {
        if (wait == Infinity) taken()
        else break
      }
    }
    host.weigh()
    if (!owed()) return null
    if (asked) return host.now()
    return host.now() + (wait && Number.isFinite(wait) ? wait : PAUSE)
  }

  return {
    pass: () => pass(false),
    // Between passes the request waits on a timer already due, which lets in
    // the requests waiting on the object. A store whose pages take longer than
    // WAIT is left to its alarm, and the branch refused for now.
    all: async () => {
      let until = host.now() + WAIT
      for (let next = await pass(true); next != null; next = await pass(true)) {
        if (next > until) {
          await host.arm(next)
          throw new Unseeded()
        }
        let due = next
        await new Promise<void>((done) =>
          host.clock().after(Math.max(0, due - host.now()), done)
        )
      }
    },
  }
}
