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
}

/** What a store keeps its filter with. */
export type Keeping = {
  /** how many eids the spine has ever gained (@yaks/sqlite `added`) */
  added: () => number
  /** every eid on the spine */
  eids: () => string[]
  kept: () => Kept | null
  keep: (k: Kept) => void
  /** the bytes, kept under their key */
  put: (key: string, bytes: Uint8Array) => Promise<void>
  /** tell the directory what is current; true if it kept the publication */
  tell: (filter: Published | null) => Promise<boolean>
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** runs work behind the answer */
  behind: (work: () => Promise<unknown>) => void
  report: (error: unknown, request: string) => void
}

/** How often a store that has outgrown its filter makes it again (`after`):
 * the reach asks it every read by eid until it does. */
export let REMAKE = 30_000

export type Keeper = {
  /** After an answer or a run that may have written: the directory told no
   * filter where it names one this store has outgrown, before the answer
   * leaves, and, behind a request's answer (`remake`), the filter made again,
   * at most once a `REMAKE`: a clock's tick or a socket's message asks the
   * directory nothing it need not. A read changes nothing, and asks nothing
   * once a check found the filter current. */
  after: (wrote: boolean, remake?: boolean) => Promise<void>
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
  // Whether the directory names a filter holding every eid here, as this
  // incarnation last found it, and when it last made one again.
  let current = false, made = -Infinity
  let kept: Keeper = {
    after: async (wrote, remake = true) => {
      if (wrote || !current) {
        // What the directory did not hear is said again behind the answer.
        let told = (tries: number): Promise<boolean | null> =>
          kept.moved().catch(async (error) => {
            io.report(error, 'eid filter moved')
            if (!tries) return null
            await io.sleep(1000)
            return told(tries - 1)
          })
        let now = await told(0)
        if (now == null) io.behind(() => told(3))
        current = !!now
      }
      if (!remake || current || io.now() - made < REMAKE) return
      made = io.now()
      // Behind the answer, a filter that could not be kept (the bucket busy
      // past its own patience) is made again a REMAKE later, and told as a
      // failure only once that has not worked either.
      let remade = (tries: number): Promise<void> =>
        kept.made().then(
          (now) => void (current = now),
          async (error) => {
            if (!tries) return io.report(error, 'eid filter')
            await io.sleep(REMAKE)
            return remade(tries - 1)
          },
        )
      io.behind(() => remade(2))
    },
    moved: () =>
      turn(async () => {
        let k = io.kept()
        if (!k?.told) return false
        if (k.at == io.added()) return k.form == FORM && !!k.packed
        await io.tell(null)
        io.keep({ ...k, told: false })
        return false
      }),
    made: () =>
      turn(async () => {
        let at = io.added(), k = io.kept()
        let same = k && k.at == at && k.form == FORM ? k : null
        if (same?.told && same.packed) return true
        let next: Published
        if (same && (same.packed || same.inline != null)) {
          let { filter, inline } = same
          next = { filter, inline }
        } else {
          let bytes = eidFilter(io.eids())
          let filter = sha256(bytes)
          next = {
            filter,
            inline: bytes.length <= INLINE ? toBase64(bytes) : '',
          }
          // Keep the bucket copy for readers on the older version.
          if (k?.filter != filter) await io.put(filterKey(filter), bytes)
        }
        // An eid gained while the bytes were kept leaves the filter short:
        // it is told only once nothing has moved since it was made.
        let told = io.added() == at
        let packed = told && await io.tell(next)
        io.keep({
          ...next,
          at,
          told,
          form: FORM,
          ...packed ? { packed: true } : {},
        })
        return packed
      }),
    /** The directory told no filter, whatever this store believed it told:
     * for a store whose rows are about to be put back as they were. */
    forgot: () =>
      turn(async () => {
        await io.tell(null)
        let k = io.kept()
        if (k) io.keep({ ...k, told: false })
      }),
  }
  return kept
}
