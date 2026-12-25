// How long a call on a bucket or a queue may take before it counts as one that
// will never answer (./resets.ts `fenced`), whichever Worker or object makes it.
import { turns } from '@yaks/blob'
import type { Renewing, Waits } from './resets.ts'

// A body has a read's wait, and the time its bytes take at 1 MB a second, so a
// large file still arriving is not taken for a hang. One read as a stream has
// 10 s for each chunk, however long the whole takes.
let bodyWaits = ({ size = 0 }: { size?: number }): Waits => {
  let ms = 10_000 + size / 1_000
  return { arrayBuffer: ms, text: ms, json: ms, body: 10_000 }
}

// A put that lands can be slow: one took 13 s in a Store, and ones queued
// behind others in the `yak` Worker 22 s (December 2026). So it has 30 s, and
// the time its bytes take. One whose body is a stream has 30 s for each chunk,
// the first of which can queue as a put does, and 30 s to answer once the
// source has ended. The time a source takes to bring a chunk is not counted:
// one read from the bucket has a wait of its own (`bodyWaits`).
let putWait = (
  _key: unknown,
  value: unknown,
): number | Renewing | undefined => {
  if (value instanceof ReadableStream) {
    let follow = turns(value)
    return follow &&
      ((wait) => follow((turn) => wait(turn == 'source' ? undefined : 30_000)))
  }
  let size = typeof value == 'string'
    ? value.length
    : (value as ArrayBuffer | ArrayBufferView).byteLength
  return 30_000 + size / 1_000
}

// A large stream goes up in parts (@yaks/blob `publishing`). A part's bytes are
// in hand, so it waits as a put of them does. Beginning, completing and
// aborting an upload carry none, and can queue behind parts being sent, so each
// has a put's 30 s. The slowest of each in the week to December 23, 2026 took
// under 1.3 s, all in the `yak` Worker. An upload cut short shows no object at
// its key, and making it again begins a new one; the parts it sent stay in the
// bucket, unseen.
let uploadWaits = (): Waits => ({
  uploadPart: { answer: putWait },
  complete: 30_000,
  abort: 30_000,
})

/** How long each call on an R2 bucket may take. A read has 10 s, and is asked
 * again after one (@yaks/blob `HEDGE`); a write has 30 s and the time its
 * bytes take. */
export let BUCKET_WAITS: Waits = {
  get: { answer: 10_000, body: bodyWaits, hedged: true },
  head: 10_000,
  list: 10_000,
  put: { answer: putWait },
  delete: 10_000,
  createMultipartUpload: { answer: 30_000, body: uploadWaits },
  resumeMultipartUpload: { body: uploadWaits },
}

/** How long a send to a queue may take. */
export let QUEUE_WAITS: Waits = { send: 10_000 }

/** How long one may take in a Worker's relayed effect, whose sends queue behind
 * the outside calls its request has open, as a put does: ones that landed took
 * 10.1 and 13.3 s (bug b7946e0a, December 2026). A report's own wait
 * (@yaks/workerd/defects) is still {@link QUEUE_WAITS}. */
export let RELAYED_QUEUE_WAITS: Waits = { send: 30_000 }
