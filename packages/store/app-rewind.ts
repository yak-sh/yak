// An app's store put back to an earlier bookmark without losing what it sold
// since. The sales are saved outside the file that is about to move
// (@yaks/durable-object/rewind), and the start that wakes at the bookmark puts
// them back before it answers anyone. The host lends its storage, its marks
// and the sales themselves (@yaks/selling/sale-recovery).
import { type Clock, within } from '@yaks/fp'
import { type Bundle, mint, minted } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { APP_REWIND, type Bookmarked } from '@yaks/durable-object/bookmarks'
import { type Handoff, handoff } from '@yaks/durable-object/rewind'

/** How long a start waits on the bucket for a pending rewind before the
 * object restarts. A healthy read takes under a second, and is asked again
 * after one (@yaks/blob `HEDGE`); a caller's read waits 10 s in all. */
export let REWIND_WAIT: number = 5_000

/** The rewind a store's own file remembers. Without a count of orders, it was
 * asked for and has not been replayed here. */
export type AppRewindMark = { id: string; orders?: number }

/** What an app's store lends its rewind. */
export type AppRewindHost = {
  /** where the sales wait, or undefined where the store has no rewind */
  bucket: () => Parameters<typeof handoff>[0] | undefined
  clock: () => Clock
  storage: () => Bookmarked & { sync?: () => Promise<void> }
  /** whether the object can restart itself */
  restarts: () => boolean
  mark: () => AppRewindMark | null
  keep: (mark: AppRewindMark) => void
  /** whether the directory can be told the way back */
  receipts: () => boolean
  receipt: (id: string, from: string) => Promise<void>
  /** closes what the rows put back could contradict */
  begin: () => Promise<void>
  /** opens it again, the rewind having failed before it was scheduled */
  abandon: () => void
  /** the rewind is scheduled, or may be */
  moved: () => void
  restart: () => Response
  sales: () => AsyncIterable<{ rows: Bundle[]; count: number }>
  replay: (rows: Bundle[]) => Promise<void>
  /** the sales are back: what the store must do before it answers */
  replayed: () => Promise<void>
  /** files a bucket read that never answered and restarts the object,
   * answering the error its callers fail with */
  stall: (key: string) => Promise<Error>
  failed: (error: unknown, request: string) => void
}

/** The rewind of one app's store. */
export type AppRewind = {
  /** whether the store of this name can carry its sales through a rewind */
  offered: (name: string) => boolean
  /** the rewind the bucket holds for this store, asked once */
  pending: (name: string) => Promise<Handoff | null> | undefined
  /** puts back the sales a rewind owes, before the store answers anyone */
  settle: (name: string) => Promise<void>
  /** the app's half of `/restore` and `/restore-app`, or null where the
   * request is only about bookmarks */
  door: (request: Request, name: string) => Promise<Response | null>
}

export let appRewind = (host: AppRewindHost): AppRewind => {
  let asked: Promise<Handoff | null> | undefined

  let rewindOf = (name: string) => {
    let bucket = host.bucket()
    return bucket && name ? handoff(bucket, name, host.clock()) : null
  }

  // The start never goes on without this answer: a rewind it missed would lose
  // the sales it has to put back. An instance's bucket reads can hang while
  // the next instance's answer at once, so one still waiting after REWIND_WAIT
  // restarts the object, in words its callers send again on. The door reports
  // it too, since a report sent from here can hang with the reads. Live, both
  // reads and the report hung for over a minute while the object's answers and
  // its calls to other objects went out (bug 9e9b3e3e, 2026-12-22 14:53 UTC).
  let look = async (reading: Promise<Handoff | null>, name: string) => {
    let read = await within(
      reading.then((held) => ({ held })),
      REWIND_WAIT,
      host.clock(),
    )
    if (read) return read.held
    throw await host.stall(`.store-rewinds/${name}`)
  }

  let pending = (name: string) => {
    if (asked) return asked
    let reading = rewindOf(name)?.read()
    return asked = reading && look(reading, name).catch((error) => {
      asked = undefined
      throw error
    })
  }

  let settle = async (name: string) => {
    let held = await pending(name)
    if (!held) return
    let rewind = rewindOf(name)!
    // The marker was committed after the target bookmark was chosen. If it
    // survived, the restart came before scheduling, or replay already landed.
    if (host.mark()?.id != held.id) {
      await rewind.replay(held, host.replay)
      host.keep({ id: held.id, orders: held.count })
    }
    await host.replayed()
    await rewind.clear(held)
    asked = Promise.resolve(null)
  }

  let begin = async (
    request: Request,
    rewind: ReturnType<typeof handoff>,
  ): Promise<Response> => {
    let { bookmark, carry, receipt } = await request.json() as {
      bookmark?: unknown
      carry?: unknown
      receipt?: unknown
    }
    if (
      typeof bookmark != 'string' || !bookmark ||
      carry != null && !(typeof carry == 'string' && minted(carry)) ||
      receipt != null && (receipt !== carry || !host.receipts())
    ) {
      throw new Refused('/restore takes a bookmark and a rewind identity')
    }
    let storage = host.storage()
    if (!storage.onNextSessionRestoreBookmark || !host.restarts()) {
      throw new Refused('This store does not offer point-in-time recovery')
    }
    let id = typeof carry == 'string' ? carry : mint()
    try {
      await host.begin()
      host.keep({ id })
      await storage.sync?.()
      if (receipt != null) {
        // The caller's initial bookmark predates the exclusive visit. Keep
        // the bookmark taken here so undo also includes intervening writes.
        let from = await storage.getCurrentBookmark?.()
        if (!from) throw new Refused('Could not save the pre-restore bookmark')
        await host.receipt(id, from)
      }
      await rewind.save(id, host.sales())
    } catch (error) {
      host.abandon()
      asked = undefined
      host.failed(error, 'prepare app rewind')
      throw error
    }
    // A failed response can leave scheduling uncertain. Restart either way:
    // the marker on the next incarnation determines which file it has.
    let undo: string
    try {
      undo = await storage.onNextSessionRestoreBookmark(bookmark)
    } catch (error) {
      host.failed(error, 'schedule app rewind')
      host.moved()
      return host.restart()
    }
    host.moved()
    // Older callers still collect the undo bookmark before asking for restart.
    return carry == null ? Response.json({ undo }) : host.restart()
  }

  let door = async (request: Request, name: string) => {
    let url = new URL(request.url)
    let rewind = rewindOf(name)
    if (url.pathname == APP_REWIND && !rewind) {
      throw new Refused('This store cannot carry sales through a rewind')
    }
    if (rewind && request.method == 'POST') return await begin(request, rewind)
    let carried = url.searchParams.get('carried')
    if (!carried) return null
    let done = host.mark()
    if (done?.id != carried || done.orders == null) {
      throw new Error('The app store did not finish its rewind')
    }
    return Response.json({ orders: done.orders })
  }

  return { offered: (name) => !!rewindOf(name), pending, settle, door }
}
