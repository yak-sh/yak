// The claims a store parks for its workers (./door.ts). A worker with nothing to
// run leaves one at the door, and the run a commit leaves is claimed into it
// there and sent as its answer. That run starts without a ring, and without a
// request the store's thread has yet to read, which on a busy store is most of
// what a rung worker's run waits for.
import type { Eid } from '@yaks/graph'
import { type Clock, resolvers, system } from '@yaks/fp'
import type { Ask, Claimed } from './door.ts'

/** Claim what is ready for a parked claim now. */
export type Take = (ask: Ask) => Promise<Claimed[]>

/** The claims parked. */
export type Parking = {
  /** Park a claim until {@link Parking.serve} has runs for it, for `ms` at
   * most. It answers none once that passes, its worker leaves or the store
   * stops. */
  park: (ask: Ask, take: Take, ms: number) => Promise<Claimed[]>
  /** Claim into the oldest parked for one of these effects, answering whether
   * it took any: unset where none is parked for them. */
  serve: (names: string[]) => Promise<boolean> | undefined
  /** A worker took these by asking: its parked claim counts them as running. */
  took: (owner: Eid, runs: Eid[]) => void
  /** A worker is leaving: answer its parked claims with none, and those still
   * on their way. It parks no more. */
  release: (owner: Eid) => void
  /** Answer every one with none, and park no more. */
  close: () => void
}

/** No claims parked yet.
 *
 * ```ts
 * import { parking } from '@yaks/effects'
 * import { equal } from '@yaks/testing'
 *
 * let held = parking()
 * let ready: string[] = []
 * let take = async () => ready.map((run) => ({ run } as never))
 * let waited = held.park({ handlers: ['post'], owner: 'w' }, take, 1000)
 * equal(await held.serve(['post']), false) // nothing is ready for it yet
 * ready = ['r1']
 * equal(await held.serve(['post']), true)
 * equal((await waited).map((c) => c.run), ['r1'])
 * equal(held.serve(['post']), undefined)
 * ```
 */
export let parking = (clock: Clock = system): Parking => {
  type Parked = {
    ask: Ask
    take: Take
    /** its time is up, or its worker left */
    over: boolean
    answer: (runs: Claimed[]) => void
    fail: (error: unknown) => void
  }
  let parked = new Set<Parked>(), closed = false
  // Those being claimed into, and the workers that left, whose claims still on
  // their way are answered as they arrive.
  let taking = new Set<Parked>(), left = new Set<Eid>()
  // Answer these with none, and those being claimed into with what they take.
  let drop = (of: (p: Parked) => boolean) => {
    for (let one of taking) if (of(one)) one.over = true
    for (let one of parked) {
      if (!of(one)) continue
      parked.delete(one)
      one.answer([])
    }
  }
  return {
    park: (ask, take, ms) => {
      if (closed || left.has(ask.owner)) {
        return Promise.resolve([])
      }
      let { promise, resolve, reject } = resolvers<Claimed[]>()
      let one: Parked = {
        ask,
        take,
        over: false,
        answer: (runs) => (cancel(), resolve(runs)),
        fail: (error) => (cancel(), reject(error)),
      }
      // One being claimed into is answered by that claim.
      let cancel = clock.after(ms, () => {
        one.over = true
        if (parked.delete(one)) one.answer([])
      })
      parked.add(one)
      return promise
    },
    serve: (names) => {
      let one = [...parked].find((p) =>
        p.ask.handlers.some((name) => names.includes(name))
      )
      if (!one) return
      parked.delete(one)
      taking.add(one)
      return one.take(one.ask).then(
        (runs) => {
          taking.delete(one)
          if (runs.length || one.over) one.answer(runs)
          else parked.add(one)
          return runs.length > 0
        },
        (error) => {
          taking.delete(one)
          one.fail(error)
          return false
        },
      )
    },
    took: (owner, runs) => {
      for (let one of [...parked, ...taking]) {
        if (one.ask.owner != owner) continue
        one.ask = {
          ...one.ask,
          running: [...one.ask.running ?? [], ...runs],
        }
      }
    },
    release: (owner) => {
      left.add(owner)
      drop((p) => p.ask.owner == owner)
    },
    close: () => {
      closed = true
      drop(() => true)
    },
  }
}
