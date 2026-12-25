// The queue as whoever embeds its texts asks for it: a batch, then its vectors
// back. The texts and the vectors stay in the store; the model is asked
// elsewhere (./effects.ts), over the store's door where that is another process
// (./door.ts).
import type { Statements } from '@yaks/sql'
import { heal } from './coded.ts'
import type { Field } from './fields.ts'
import { absorb } from './held.ts'
import { prepare } from './native.ts'
import type { Outage } from './outage.ts'
import { left } from './owed.ts'
import { keep, type Made, take, type Taken } from './sweep.ts'

/** A batch of owed texts, whether more is owed past it, and the outage its
 * store is riding out. */
export type Batch = { todo: Taken[]; more: boolean; outage: Outage | null }

/** A store's owed texts. */
export type Queue = {
  owed: (model: string) => Promise<Batch>
  /** keep what a batch came to; answers how many vectors were stored */
  keep: (model: string, made: Made[]) => Promise<number>
  /** where the outage now stands (./outage.ts) */
  ride: (outage: Outage | null) => Promise<void>
}

/** The store's own half. `texts` is null while it can embed nothing: no schema
 * standing yet, or asleep for good. */
export let queueOf = (host: {
  texts: () => { statements: Statements; fields: Field[] } | null
  outage: { get: () => Outage | null; set: (o: Outage | null) => void }
}): Queue => ({
  owed: async (model) => {
    let texts = host.texts()
    if (!texts) return { todo: [], more: false, outage: null }
    let { statements: db, fields } = texts
    let todo = await take(db, fields, model)
    let more = left(db) > todo.length
    // Vectors another process stored get their codes once the queue is empty.
    if (!todo.length && !more) more = !!await heal(db)
    return { todo, more, outage: host.outage.get() }
  },
  keep: async (model, made) => {
    let texts = host.texts()
    if (!texts) return 0
    let { statements: db } = texts
    let fresh = await keep(db, model, made)
    await db.atomic(() => prepare(db))
    absorb(db)
    return fresh
  },
  ride: (outage) => Promise.resolve(host.outage.set(outage)),
})
