// The bookmarks an object notes of itself as it writes. Cloudflare finds a
// bookmark for a moment only roughly: `getBookmarkForTime` was seen to answer
// one 30 to 45 seconds before the moment asked for, while the object's own
// `getCurrentBookmark` restores exactly (T-10450). So once a burst of writes
// has settled the object keeps its bookmark with the times of the writes it
// covers, and a restore to a moment looks here first.
//
// A **note** is that bookmark, the first write it covers that the note before
// it does not, and the last. The object stood unchanged from a note's last
// write until the next note's first, so any moment between the two is exact.
// A moment inside a burst has only the note before the burst, and `next` says
// so.
//
// Notes live in the object's own key-value storage, so a restore takes back
// those made after its point. Who asks knows when the object was restored and
// judges a note across one (@yaks/store/store-recovery `chosen`).
//
// A note costs one row written, however long its page. A busy object makes one
// each `SPACING`, and an extra row to say it owes one, in case it is reset
// before it can. A write alone is noted `SETTLE` later with no such mark, so a
// reset inside that moment leaves it unnoted. The pages are a ring: the oldest
// is written over.
import { type Clock, system } from '@yaks/fp'
import type { Bookmarked } from './bookmarks.ts'
import type { Kv } from './ceiling.ts'

/** How long a burst of writes has to settle before it is noted. */
export let SETTLE = 100
/** The least time between two notes of a busy object. */
export let SPACING = 5_000
/** Notes on a page, and pages in the ring. */
export let NOTES = 64
export let PAGES = 32

/** Where every note is kept. A bookmark means nothing in another object, so a
 * copy of an object's storage leaves these keys out. */
export let NOTED = '@yaks/durable-object:bookmarks:'
let NEWEST = `${NOTED}newest`
let OWED = `${NOTED}owed`

/** A bookmark and the times, in epoch milliseconds, of the first and last
 * writes it covers beyond the note before it. */
export type Note = { first: number; last: number; bookmark: string }

/** The note a moment falls after: `next` is the first write it lacks, none
 * where nothing was written since. */
export type Noted = { bookmark: string; last: number; next?: number }

type Page = { n: number; notes: Note[] }

/** An object's notes. */
export type Notes = {
  /** the object wrote a row */
  wrote: () => void
  /** notes what was written and not yet noted, now */
  flush: () => Promise<void>
  /** the last note whose writes were all made by `at` */
  before: (at: number) => Noted | undefined
}

/** What a host decides about its object's notes. */
export type Noting = {
  clock?: Clock
  /** whether this object keeps notes, asked as each is made */
  keeps?: () => boolean
}

/**
 * Note an object's bookmarks as it writes.
 *
 * ```ts
 * import { clock, equal } from '@yaks/testing'
 * let kv = new Map<string, unknown>(), row = 0
 * let time = clock(1000)
 * let kept = notes({
 *   kv: { get: (k) => kv.get(k), put: (k, v) => void kv.set(k, v) },
 *   getCurrentBookmark: () => Promise.resolve(`row ${row}`),
 * }, { clock: time, report: (e) => { throw e } })
 * row = 1
 * kept.wrote()
 * await kept.flush()
 * equal(kept.before(999), undefined)
 * equal(kept.before(1000), { bookmark: 'row 1', last: 1000 })
 * ```
 */
export let notes = (
  storage: Bookmarked & { kv?: Kv; sync?: () => Promise<void> },
  { clock = system, keeps = () => true, report }: Noting & {
    report: (error: unknown) => unknown
  },
): Notes => {
  let { kv } = storage
  let first: number | undefined, last: number | undefined
  let made = -Infinity
  let cancel: (() => void) | undefined
  let making: Promise<void> = Promise.resolve()

  let page = (n: number): Page | undefined => {
    let held = kv?.get(`${NOTED}${n % PAGES}`) as Page | undefined
    return held?.n == n ? held : undefined
  }
  let newest = (): Page =>
    page(kv?.get(NEWEST) as number ?? 0) ?? { n: 0, notes: [] }

  let keep = (note: Note) => {
    let { n, notes } = newest()
    if (notes.length >= NOTES) {
      n++
      notes = []
    }
    kv!.put(`${NOTED}${n % PAGES}`, { n, notes: [...notes, note] })
    if (kv!.get(NEWEST) != n) kv!.put(NEWEST, n)
  }

  let make = async () => {
    if (!kv || !storage.getCurrentBookmark || !keeps()) {
      first = last = undefined
      return
    }
    // The bookmark covers what is durable, so the writes are made so first.
    await storage.sync?.()
    // A note an earlier instance owed and never made: its writes are covered
    // by this one, and when the last of them came is unknown.
    let owed = kv.get(OWED) as number | undefined
    if (owed != null && owed > (newest().notes.at(-1)?.last ?? -Infinity)) {
      first = Math.min(first ?? owed, owed)
      last ??= clock.now()
    }
    if (first == null || last == null) return
    let covers = { first, last }
    first = last = undefined
    made = clock.now()
    try {
      let bookmark = await storage.getCurrentBookmark()
      if (bookmark) keep({ ...covers, bookmark })
    } catch (error) {
      first = covers.first
      last ??= covers.last
      throw error
    }
  }

  // One at a time: each reads what the one before it left.
  let flush = () => {
    cancel?.()
    cancel = undefined
    return making = making.then(make).catch((error) => void report(error))
  }

  return {
    flush,
    wrote: () => {
      last = clock.now()
      first ??= last
      if (cancel || !kv || !storage.getCurrentBookmark) return
      let wait = Math.max(SETTLE, made + SPACING - last)
      cancel = clock.after(wait, () => flush())
      if (wait <= SETTLE) return
      // After the statement's transaction, which may unwind.
      let since = first
      queueMicrotask(() => {
        try {
          if (keeps()) kv.put(OWED, since)
        } catch (error) {
          report(error)
        }
      })
    },
    before: (at) => {
      let next: number | undefined
      let { n } = newest()
      for (let i = n; i >= 0 && i > n - PAGES; i--) {
        for (let note of page(i)?.notes.toReversed() ?? []) {
          if (note.last <= at) {
            return {
              bookmark: note.bookmark,
              last: note.last,
              ...next == null ? {} : { next },
            }
          }
          next = note.first
        }
      }
    },
  }
}
