// An answer with the credentials its call carried taken back out: each one, as
// it was sent, gives way to its sentinel. A service can echo what it was sent,
// in a redirect's address or in an error naming the key it refused, and the
// caller holds only the sentinel. The body stays a stream: only bytes that
// could be the start of a credential wait for the next chunk.
//
// It finds a credential as it was sent. A service that answers one re-encoded
// (in base64, percent-encoded) is not caught here; the calls known to answer
// with a credential are never sent (@yaks/connections `WITHHELD`).

type Bytes = Uint8Array<ArrayBuffer>
type Swap = [from: Bytes, to: Bytes]

let bytes = (s: string): Bytes => new TextEncoder().encode(s)

// Whether `held` at `i` reads as `value`, as far as `held` goes.
let reads = (held: Bytes, i: number, value: Bytes) => {
  let n = Math.min(value.length, held.length - i)
  for (let k = 0; k < n; k++) if (held[i + k] != value[k]) return false
  return true
}

let swapping = (swaps: Swap[]) => {
  let held: Bytes = new Uint8Array(0)
  let drain = (last: boolean, out: (b: Bytes) => void) => {
    let from = 0, i = 0
    let upTo = () => i > from && out(held.slice(from, i))
    while (i < held.length) {
      let left = held.length - i
      let hit = swaps.find(([value]) =>
        (!last || value.length <= left) && reads(held, i, value)
      )
      if (!hit) {
        i++
        continue
      }
      if (hit[0].length > left) break
      upTo()
      out(hit[1])
      from = i += hit[0].length
    }
    upTo()
    held = held.slice(i)
  }
  return new TransformStream<Bytes, Bytes>({
    transform: (chunk, c) => {
      let joined = new Uint8Array(held.length + chunk.length)
      joined.set(held)
      joined.set(chunk, held.length)
      held = joined
      drain(false, (b) => c.enqueue(b))
    },
    flush: (c) => drain(true, (b) => c.enqueue(b)),
  })
}

/**
 * The answer with each credential in `values` replaced by the sentinel it is
 * kept under there, in its headers and its body.
 *
 * ```ts
 * import { scrubbed } from './scrub.ts'
 * import { equal } from '@yaks/testing'
 *
 * let res = scrubbed(
 *   new Response('no such key: sk-live', { headers: { 'x-key': 'sk-live' } }),
 *   new Map([['sk-live', 'sentinel']]),
 * )
 * equal(res.headers.get('x-key'), 'sentinel')
 * equal(await res.text(), 'no such key: sentinel')
 * ```
 */
export let scrubbed = (
  res: Response,
  values: ReadonlyMap<string, string>,
): Response => {
  // The longest first, so one credential inside another never cuts it short.
  let all = [...values].filter(([value]) => value)
    .sort(([a], [b]) => b.length - a.length)
  let headers = new Headers()
  for (let [name, said] of res.headers) {
    // The body's length is no longer the service's to say.
    if (name == 'content-length') continue
    headers.append(name, all.reduce((s, [v, to]) => s.replaceAll(v, to), said))
  }
  let body = res.body as ReadableStream<Bytes> | null
  return new Response(
    body?.pipeThrough(
      swapping(all.map(([v, to]): Swap => [bytes(v), bytes(to)])),
    ) ?? null,
    { status: res.status, statusText: res.statusText, headers },
  )
}
