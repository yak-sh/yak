// A store's filter of the eids it may hold (D-501), kept current and told to
// the directory, so a read across a reach asks only the stores that may hold
// an eid (@yaks/reach `holds`). The store lends its spine, its key-value
// rows, the bucket and the directory (`Keeping`); this decides when each is
// asked.
import { eidFilter, FORM } from '@yaks/reach/filter'
import { sha256 } from '@yaks/graph'
import { toBase64 } from '@yaks/fp'
import { filterKey, INLINE, type Published } from './directory-eid-filter.ts'

/** What a store last made and told: the filter's digest, the count of eids
 * its spine had gained when it was made, whether the directory names it now,
 * and the way it was made (`FORM`) and published (`packed`). */
export type Kept = Published & {
  at: number
  told: boolean
  form?: number
  packed?: true
  madeAt?: number
}

type Pending = { at: number; failures: number }

/** What a store keeps its filter with. */
export type Keeping = {
  /** how many eids the spine has ever gained (@yaks/sqlite `added`) */
  added: () => number
  /** every eid on the spine, each once */
  eids: () => Iterable<string>
  kept: () => Kept | null
  keep: (k: Kept) => void
  /** the bytes, kept under their key */
  put: (key: string, bytes: Uint8Array) => Promise<void>
  /** let go of the bytes under a key no filter of this store names now */
  drop: (key: string) => Promise<void>
  /** tell the directory what is current; true if it kept the publication */
  tell: (filter: Published | null) => Promise<boolean>
  /** what `heard` answers, or null once an answer has waited long enough */
  wait: <T>(heard: Promise<T>) => Promise<T | null>
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** Work owed even if this instance stops or no request follows. */
  pending: () => Pending | null
  plan: (work: Pending | null) => void
  arm: (at: number) => Promise<void>
  /** runs work behind the answer */
  behind: (work: () => Promise<unknown>) => void
  report: (error: unknown, request: string) => void
}

/** How often a store that has outgrown its filter makes it again (`after`):
 * the reach asks it every read by eid until it does. */
export let REMAKE = 30_000

export type Keeper = {
  /** Withdraw an outgrown filter before the write answers, and leave a
   * durable rebuild on the alarm. A current filter needs no rebuild. */
  after: (wrote: boolean, remake?: boolean) => Promise<void>
  /** Rebuild the filter when the alarm rings. Answers the next instant owed. */
  work: () => Promise<number | null>
  moved: () => Promise<boolean>
  made: () => Promise<boolean>
  forgot: () => Promise<void>
}

/** A store's filter, kept current. `moved` follows every write, and is what
 * its answer waits for; `made` is the filter made again, off the answer's
 * path. Each answers whether the directory now names a filter holding every
 * eid on the spine, made the way filters are made now, and each runs after
 * the one before it, so the directory hears them in the order they were
 * decided. A filter made another way still holds every eid, so it stays told
 * until the one made again replaces it. */
export let keeper = (io: Keeping): Keeper => {
  let last: Promise<unknown> = Promise.resolve()
  let turn = <T>(work: () => Promise<T>): Promise<T> => {
    let run = last.then(work, work)
    last = run.catch(() => {})
    return run
  }
  let current = false
  // The bytes are made and kept in the bucket outside the turn, and only
  // telling the directory takes it: a put can take seconds, and every
  // answer's `moved` waits for the turn (bug 9e9b3e3e, a read held 10 s
  // behind a 13 s put).
  type Ready = { at: number; next: Published | null }
  let prepare = async (): Promise<Ready> => {
    let at = io.added(), k = io.kept()
    let same = k && k.at == at && k.form == FORM ? k : null
    if (same?.told && same.packed) return { at, next: null }
    if (same && (same.packed || same.inline != null)) {
      let { filter, inline } = same
      return { at, next: { filter, inline } }
    }
    let bytes = eidFilter(io.eids())
    let filter = sha256(bytes)
    let next = {
      filter,
      inline: bytes.length <= INLINE ? toBase64(bytes) : '',
    }
    // Keep the bucket copy for readers on the older version.
    if (k?.filter != filter) await io.put(filterKey(filter), bytes)
    return { at, next }
  }
  // Within the turn: tell what was prepared, unless the spine moved since.
  let publish = async ({ at, next }: Ready) => {
    let k = io.kept()
    if (k?.told && k.packed && k.form == FORM && k.at == io.added()) {
      return current = true
    }
    // Another make prepared later and kept its record first: an older one
    // never replaces it, or the store forgets a filter the directory names.
    if (!next || (k && k.at > at)) return current = false
    // An eid gained while the bytes were kept leaves the filter short:
    // it is told only once nothing has moved since it was made.
    let told = io.added() == at
    // A call that fails may still have been taken, so the store counts as told
    // from before it asks: the next write then takes the filter back.
    if (told && !k?.told) {
      io.keep({ ...k ?? { ...next, at }, told: true, packed: undefined })
    }
    let packed = told && await io.tell(next)
    io.keep({
      ...next,
      at,
      told,
      form: FORM,
      madeAt: io.now(),
      ...packed ? { packed: true } : {},
    })
    // The directory names the old filter no more: it took this one, or a write
    // had withdrawn the old. A reader still holding the old digest finds no
    // bytes and asks the store.
    let old = k?.filter
    if ((packed || !k?.told) && old && old != next.filter) {
      io.behind(() =>
        io.drop(filterKey(old)).catch((error) =>
          io.report(error, 'eid filter drop')
        )
      )
    }
    return current = packed
  }
  let make = async () => {
    let ready = await prepare()
    return turn(() => publish(ready))
  }
  let owe = async () => {
    if (current || io.pending()) return
    let last = io.kept()?.madeAt
    let at = last == null ? io.now() : Math.max(io.now(), last + REMAKE)
    await io.arm(at)
    io.plan({ at, failures: 0 })
  }
  let retry = (failures: number) => {
    let at = io.now() + REMAKE
    io.plan({ at, failures })
    return at
  }
  let kept: Keeper = {
    after: async (wrote, remake = true) => {
      if (!wrote && current) return
      // Only a write must have its filter heard before it answers: a read
      // across the reach trusts what the directory names, and a read's answer
      // is not held on the directory. A read's catch-up runs behind its answer.
      if (!wrote) return void io.behind(() => kept.after(true, remake))
      let before = wrote ? io.kept() : null
      let withdrew = before?.told && before.at != io.added()
      let rebuild = remake || withdrew
      let told = (tries: number): Promise<boolean | null> =>
        kept.moved().catch(async (error) => {
          io.report(error, 'eid filter moved')
          if (!tries) return null
          await io.sleep(1000)
          return told(tries - 1)
        })
      let first = told(0)
      if (await io.wait(first) != null) {
        if (rebuild) await turn(owe)
        return
      }
      // The answer goes now. The rebuild is owed first, outside the turn a slow
      // call still holds, so it outlives this instance. Behind the answer a
      // slow call runs to its end, and a failed one is said again.
      if (rebuild) await owe()
      io.behind(async () => {
        if (await first == null) await told(3)
        if (rebuild) await turn(owe)
      })
    },
    work: async () => {
      let due = io.pending()
      if (!due || due.at > io.now()) return due?.at ?? null
      let failed = (error: unknown) => {
        if (due.failures < 2) return retry(due.failures + 1)
        io.report(error, 'eid filter')
        io.plan(null)
        return null
      }
      let ready: Ready
      try {
        ready = await prepare()
      } catch (error) {
        return turn(() => Promise.resolve(failed(error)))
      }
      return turn(async () => {
        try {
          if (!await publish(ready)) return retry(0)
        } catch (error) {
          return failed(error)
        }
        io.plan(null)
        return null
      })
    },
    moved: () =>
      turn(async () => {
        let k = io.kept()
        if (!k?.told) return current = false
        if (k.at == io.added()) return current = k.form == FORM && !!k.packed
        current = false
        await io.tell(null)
        io.keep({ ...k, told: false })
        return false
      }),
    made: make,
    /** The directory told no filter, whatever this store believed it told:
     * for a store whose rows are about to be put back as they were. */
    forgot: () =>
      turn(async () => {
        await io.tell(null)
        current = false
        let k = io.kept()
        if (k) io.keep({ ...k, told: false })
      }),
  }
  return kept
}
