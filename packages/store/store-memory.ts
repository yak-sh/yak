// What one store object remembers of itself, over its slots
// (./store-schema.ts `slotsOf`). Only the object writes that table, so once a
// word is read the copy here is what the table says, and asking again costs no
// statement. A transaction that fails forgets the copy, which may hold a word
// the rollback took back.
import { isPromise } from '@yaks/fp'
import type { Driver, Settled } from '@yaks/sql'
import { slotsOf } from './store-schema.ts'

/** What a store object lends its memory. */
export type StoreMemoryHost = {
  /** the storage now: an erased store opens another */
  driver: () => Driver
  /** runs writes a stopped store still takes (@yaks/durable-object `free`) */
  free: <T>(body: () => T) => T
  /** hears a transaction that failed, where its caller does not answer it */
  failed: (error: unknown) => void
}

/** One store object's memory, and the transactions that keep it true. */
export type StoreMemory<K extends string> = {
  slots: ReturnType<typeof slotsOf<K>>
  read: (key: K) => string | null
  write: (key: K, value: string) => void
  /** reads a word for a report from an object that may be too broken to say
   * it, as null */
  said: (key: K) => string | null
  /** reads `key` as `value` from now on, to be written by `flush` */
  hold: (key: K, value: string) => void
  /** whether a held word is still to be written */
  owes: () => boolean
  /** writes the held words */
  flush: () => void
  /** forgets the copy, or one word of it */
  forget: (key?: K) => void
  /** A transaction through the driver the graph reads with, so the storage
   * beneath sees where each begins and ends (@yaks/sql `revision`). */
  tx: <T extends Settled>(body: () => T) => T
  /** a transaction whose failure is heard rather than thrown */
  atomic: (body: () => void, failed?: (error: unknown) => void) => void
  /** Runs a write that opens its own transaction, forgetting the copy if it
   * fails: a commit hook may have remembered a word the rollback took back,
   * such as the directory revision a refused write raised. */
  forgetting: <T>(body: () => T) => T
}

export let storeMemory = <K extends string>(
  host: StoreMemoryHost,
): StoreMemory<K> => {
  let copy = new Map<K, string | null>(), held = new Set<K>()
  let slots = slotsOf<K>(host.driver, copy)
  let tx = <T extends Settled>(body: () => T): T => host.driver().tx!(body)
  let lost = (error: unknown): never => {
    copy.clear()
    throw error
  }
  return {
    slots,
    read: slots.read,
    write: slots.write,
    said: (key) => {
      try {
        return slots.read(key)
      } catch {
        return null
      }
    },
    hold: (key, value) => {
      slots.hold(key, value)
      held.add(key)
    },
    owes: () => held.size > 0,
    flush: () =>
      host.free(() => {
        for (let key of held) {
          let value = slots.read(key)
          if (value != null) slots.write(key, value)
        }
        held.clear()
      }),
    forget: (key) => key == null ? copy.clear() : void copy.delete(key),
    tx,
    atomic: (body, failed = host.failed) => {
      try {
        tx(body)
      } catch (error) {
        copy.clear()
        failed(error)
      }
    },
    forgetting: <T>(body: () => T): T => {
      try {
        let out = body()
        return (isPromise(out) ? out.catch(lost) : out) as T
      } catch (error) {
        return lost(error)
      }
    },
  }
}
