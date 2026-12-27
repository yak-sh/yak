// What a store's object is given by its runtime, the time it keeps, and how it
// lets waiting requests in between pieces of a long run.
import type { Timer } from '@yaks/api'
import { type Clock, system } from '@yaks/fp'
import { setImmediate } from 'node:timers'
import type { State as Held } from './object.ts'
import type { Wire } from './mod.ts'
import type { DurableSql, DurableStorage } from './sql.ts'

/**
 * The slice of a `DurableObjectState` a store's object needs: its storage, and
 * its hibernatable sockets. A Worker's own `DurableObjectState` satisfies it.
 *
 * `databaseSize` is how many bytes it holds, the only per-object storage figure
 * that exists, since Cloudflare's storage dataset has no per-object dimension.
 * `deleteAll` is the one way to empty an object: dropping the tables leaves
 * metadata behind, and an object whose storage is empty ceases to exist.
 */
export type ObjectState = Held & {
  id?: { toString(): string }
  // Detached work belongs to this incarnation's runtime context, which keeps
  // its storage alive until that work has finished.
  waitUntil?(work: Promise<unknown>): void
  // How long this runtime takes to send an answer on once its caller has read
  // it, which work behind the answer waits out. A stand-in that has sent it by
  // then says 0.
  beat?: number
  // A host's page sizes for deferred work, and pages per seeding pass.
  work?: { seedRows?: number; seedPages?: number; moveRows?: number }
  storage: DurableStorage & {
    sql: DurableSql & { databaseSize: number }
    deleteAll(): Promise<void>
    // Cloudflare's point-in-time recovery: where this object's SQLite stands
    // now, the bookmark for a moment in the last thirty days, and the one to
    // restore to when it next starts. Optional because a back-end may not offer
    // them: local workerd answers the first and refuses the other two.
    getCurrentBookmark?(): Promise<string>
    getBookmarkForTime?(at: number | Date): Promise<string>
    onNextSessionRestoreBookmark?(bookmark: string): Promise<string>
    // The object's key-value memory: what it knows before it opens its SQL,
    // whether it is dormant or when it expires. Its alarm (`Held`) is the
    // store's whole clock (D-37562): every wake row it holds is owed at an
    // instant, and the runtime is asked to come back for the earliest.
    get?<T>(key: string): Promise<T | undefined>
    put?(key: string, value: unknown): Promise<void>
    // Whatever was written, made durable before the object restarts itself: a
    // restart drops writes still in flight.
    sync?(): Promise<void>
  }
  // Restarting the object on the spot, which is how a recovery takes effect
  // now rather than at the next wake. A stand-in has no session to end.
  abort?(reason?: string): void
  // A socket's tags, as the runtime holds them across hibernation: a page on
  // a branch is tagged with it (./branch-sockets.ts), so each branch's sockets
  // are its own and main's are the untagged. A closed socket's tags are gone.
  acceptWebSocket(ws: Wire, tags?: string[]): void
  getWebSockets(tag?: string): Wire[]
  getTags?(ws: Wire): string[]
}

/** A hibernatable socket the runtime will also close for us. */
export type Closable = Wire & { close?(code: number, reason: string): void }

/** An object's time: what its traces, row profile and write log are stamped
 * with, its wakes, alarms and effects keep, and its live queries and their
 * sockets run on (@yaks/api `subscriptions`); unset, the runtime's. Every
 * object in a process shares the runtime's clock, so a test that moves one
 * object's time gives it a clock of its own instead of faking the runtime's. */
export type Time = { now?: () => number; timer?: Timer }

/** A clock as an object's time. */
export let timeOf = (clock?: Clock): Time =>
  clock ? { now: clock.now, timer: (fn, ms) => clock.after(ms, fn) } : {}

/** An object's time as a clock.
 *
 * ```ts
 * import { clockOf, timeOf } from '@yaks/durable-object/object-state'
 * import { equal } from '@yaks/testing'
 * let waits: number[] = []
 * let clock = clockOf({
 *   now: () => 5,
 *   timer: (_, ms) => (waits.push(ms), () => {}),
 * })
 * clock.after(20, () => {})
 * clockOf(timeOf(clock)).after(30, () => {})
 * equal([clock.now(), ...waits], [5, 20, 30])
 * ```
 */
export let clockOf = ({ now, timer }: Time): Clock => ({
  now: now ?? system.now,
  after: timer ? (ms, fn) => timer(fn, ms) : system.after,
})

/** The object yielded between pieces of a long run, so the requests waiting on
 * it are let in: the next task, not a zero timer, since a timer set five
 * timers deep waits at least 4 ms (HTML's timer rule, which Deno keeps), and a
 * run yields once a piece. */
export let yielded = (): Promise<void> =>
  new Promise<void>((turn) => void setImmediate(turn))
