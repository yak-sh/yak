// The batches a store takes a large write in: what `store_load`, a seed and a
// store merge all cut their bundles into.
import type { Bundle } from '@yaks/graph'
import { ROOM } from '@yaks/api/log'

/** The most bundles one batch carries: few enough that the busiest store, with
 * rules on every write and players on every socket, writes them in seconds. */
export let PART = 2_000

/** What one part holds at most, as a refusal says it. */
export let CARRIES = `${PART} entities or ${ROOM / 1_000_000} MB`

let utf8 = new TextEncoder()

/**
 * `all` cut into batches, in order: each at most {@link PART} bundles, and
 * small enough for the store's write log to keep before it applies it
 * (@yaks/api/log `ROOM`), so a reset mid-write loses nothing and a resend is
 * not applied twice. A bundle bigger than the log is a part of its own.
 * `bundle` says what one item writes, where it is not the bundle itself.
 *
 * ```ts
 * import { cut, PART } from '@yaks/platform/parts'
 * import { assertEquals } from '@std/assert'
 *
 * let rows = Array.from({ length: PART + 1 }, (_, i) => ({
 *   entity: { eid: `e${i}` },
 * }))
 * assertEquals(cut(rows).map((part) => part.length), [PART, 1])
 * ```
 */
export let cut = <T = Bundle>(
  all: T[],
  bundle: (one: T) => Bundle = (one) => one as Bundle,
): T[][] => {
  let out: T[][] = []
  let bytes = 0
  for (let one of all) {
    // The bundle and the comma after it; a part's body is `[` these `]`.
    let size = utf8.encode(JSON.stringify(bundle(one))).length + 1
    let last = out.at(-1)
    if (!last || last.length == PART || bytes + size > ROOM) {
      out.push([one])
      bytes = size + 1
    } else {
      last.push(one)
      bytes += size
    }
  }
  return out
}
