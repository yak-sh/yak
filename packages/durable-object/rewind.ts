import { type Bucket, DELETES, loadObject, patient } from '@yaks/blob/object'
import { type Clock, system } from '@yaks/fp'
import { Refused } from '@yaks/graph/errors'

/** The name a {@link Closed} refusal keeps as it crosses between Workers. */
export let UNRECONCILED = 'Unreconciled'

/** What a store whose rows were put back answers until they are reconciled:
 * expected, and asked again later. */
export class Closed extends Refused {
  override name = UNRECONCILED
  status = 503
  /** An effect that meets it waits, spending no attempt (@yaks/effects). */
  retry = { after: 60_000, defer: true }
}

/** The handoff lives outside the SQLite file that is about to move. A pointer
 * without a count names an incomplete capture. Keep a completed capture
 * until replay has committed. */
export type Handoff = {
  id: string
  pages: number
  count?: number
  /** the rows put back are not yet reconciled: the store answers nobody */
  closed?: true
}
type BucketDoor = Pick<Bucket, 'get' | 'put' | 'delete' | 'list'>

/** The persisted pages and the pointer used to find them after a restart. */
export type Rewind = {
  read: () => Promise<Handoff | null>
  clear: (held: Handoff) => Promise<void>
  /** keep the store shut from its next start until a `save` replaces this */
  close: (id: string) => Promise<void>
  save: <T>(
    id: string,
    source: AsyncIterable<{ rows: T[]; count: number }>,
  ) => Promise<Handoff>
  replay: <T>(
    held: Handoff,
    apply: (rows: T[]) => Promise<void>,
  ) => Promise<void>
}

/** Durable pages for one store's rewind. The caller serializes prepare and
 * replay with the store's normal writers. */
export let handoff = (
  bucket: BucketDoor,
  name: string,
  time: Clock = system,
): Rewind => {
  let key = `.store-rewinds/${name}`
  let prefix = (id: string) => `${key}/${id}/`
  let page = (id: string, i: number) => `${prefix(id)}${i}`
  let encoder = new TextEncoder()
  let decoder = new TextDecoder()
  let put = (key: string, value: unknown) => {
    let bytes = encoder.encode(JSON.stringify(value))
    return patient(() => bucket.put(key, bytes))
  }
  let drop = (keys: string | string[]) => patient(() => bucket.delete(keys))
  let read = async <T>(key: string): Promise<T | null> => {
    let held = await loadObject(bucket, key, undefined, time)
    return held ? JSON.parse(decoder.decode(held.bytes)) as T : null
  }
  let clear = async ({ id, pages, count }: Handoff) => {
    if (count == null) {
      // A restart during capture may leave pages whose count never landed.
      let batch = () =>
        patient(() => bucket.list({ prefix: prefix(id), limit: DELETES }))
      for (
        let found = await batch();
        found.objects.length;
        found = await batch()
      ) {
        await drop(found.objects.map(({ key }) => key))
      }
    } else {
      for (let i = 0; i < pages; i += DELETES) {
        await drop(Array.from(
          { length: Math.min(pages - i, DELETES) },
          (_, j) => page(id, i + j),
        ))
      }
    }
    await drop(key)
  }
  return {
    read: () => read<Handoff>(key),
    clear,
    close: (id) =>
      put(key, { id, pages: 0, count: 0, closed: true }).then(() => {}),
    save: async <T>(
      id: string,
      source: AsyncIterable<{ rows: T[]; count: number }>,
    ): Promise<Handoff> => {
      let held = { id, pages: 0, count: 0 }
      await put(key, { id, pages: 0 })
      for await (let { rows, count } of source) {
        await put(page(id, held.pages++), rows)
        held.count += count
      }
      await put(key, held)
      return held
    },
    replay: async <T>(
      held: Handoff,
      apply: (rows: T[]) => Promise<void>,
    ): Promise<void> => {
      if (held.count == null) throw new Error(`Incomplete rewind for ${name}`)
      for (let i = 0; i < held.pages; i++) {
        let rows = await read<T[]>(page(held.id, i))
        if (!rows) throw new Error(`Missing rewind page ${i} for ${name}`)
        await apply(rows)
      }
    },
  }
}
