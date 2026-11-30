import { type Bundle, sha256 } from '@yaks/graph'
import { stringify } from '@yaks/vocab/wire'
import { WRITE_BYTES, writeSize } from './body.ts'
import { IDEMPOTENCY } from './headers.ts'
import { INTENT, Pending, ROOM } from './log.ts'

let encoder = new TextEncoder()

// A reference to another row in the request can depend on that row being
// visible in the same transaction. Keep the entire interval together.
let spans = (bundles: Bundle[]) => {
  let ids = new Map(bundles.map(({ entity }, i) => [entity?.eid, [i, i]]))
  let visit = (value: unknown, i: number): void => {
    if (typeof value == 'string') {
      let span = ids.get(value)
      if (span) {
        span[0] = Math.min(span[0], i)
        span[1] = Math.max(span[1], i)
      }
    } else if (
      value && typeof value == 'object' && !ArrayBuffer.isView(value)
    ) {
      for (let part of Object.values(value)) visit(part, i)
    }
  }
  for (let [i, bundle] of bundles.entries()) visit(bundle, i)
  let ends = bundles.map((_, i) => i)
  for (let [from, to] of ids.values()) ends[from] = Math.max(ends[from], to)
  return ends
}

/** Encode ordered write batches that fit the Store's receipt log. Keep
 * dependent rows and their aliases in the same transaction. */
export let writeBatches = (bundles: Bundle[], room = ROOM): string[] => {
  let rows = bundles.map((bundle) => stringify(bundle))
  let sizes = rows.map((row) => encoder.encode(row).byteLength + 1)
  if (
    bundles.length <= 2_000 &&
    sizes.reduce((sum, size) => sum + size, 1) <= room
  ) {
    return [`[${rows.join(',')}]`]
  }
  let ends = spans(bundles)
  let batches: string[] = []
  let begin = 0, bytes = 1
  for (let i = 0; i < rows.length;) {
    let from = i, end = ends[i], size = 0
    while (i <= end) {
      end = Math.max(end, ends[i])
      size += sizes[i++]
    }
    if (size + 1 > WRITE_BYTES) throw writeSize()
    if (from > begin && (bytes + size > room || i - begin > 2_000)) {
      batches.push(`[${rows.slice(begin, from).join(',')}]`)
      begin = from
      bytes = 1
    }
    bytes += size
  }
  batches.push(`[${rows.slice(begin).join(',')}]`)
  return batches
}

/** Send a large write a batch at a time, retaining a separate receipt for
 * each batch when the caller supplied a key. */
export let applyBatches = async (
  bundles: Bundle[],
  headers: Record<string, string>,
  send: (body: string, headers: Record<string, string>) => Promise<Bundle[]>,
): Promise<Bundle[]> => {
  let batches = writeBatches(bundles)
  if (batches.length == 1) return await send(batches[0], headers)
  let tagged = new Headers(headers)
  let key = tagged.get(IDEMPOTENCY)
  if (key && !tagged.has(INTENT)) {
    tagged.set(INTENT, sha256(batches.map(sha256).join('')))
  }
  let applied: Bundle[] = []
  let pending: Pending | undefined
  for (let [i, body] of batches.entries()) {
    if (key && i) tagged.set(IDEMPOTENCY, `${key}:part:${i}`)
    try {
      for (let row of await send(body, Object.fromEntries(tagged))) {
        applied.push(row)
      }
    } catch (error) {
      if (!(error instanceof Pending)) {
        if (i && error instanceof Error) Object.assign(error, { partial: true })
        throw error
      }
      pending ??= error
    }
  }
  if (pending) throw pending
  return applied
}
