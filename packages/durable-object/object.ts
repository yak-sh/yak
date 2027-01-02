/**
 * The one Durable Object class: an object whose graph is opened from a
 * {@link Spec}, served at its door, followed live over its sockets, and
 * worked on its own time by one alarm (`./alarm.ts`).
 *
 * The platform requires a class, so this is one; what differs between kinds
 * of object is data, the spec. A subclass hands it to `super`, or answers
 * it from `specify()` where it names the subclass's own members:
 *
 * - `open` composes what the object holds, once an instance: its door, the
 *   subscriptions its sockets serve, and the works its alarm runs. One that
 *   fails is opened again by the next entry; a failed open never leaves the
 *   object rejecting every call.
 * - Every entry (`fetch`, `alarm`, a socket's frame, and a subclass's own
 *   through `enter`, such as an RPC method) opens first and wakes the sockets
 *   the object inherited from hibernation, so a write made by the request
 *   that woke it reaches them. A failure is reported, by its entry.
 * - The object's row ceiling (`./ceiling.ts`) is made before any statement,
 *   with the spec's report. Its async key-value calls, through `keys`, count
 *   against it as statements do. A door's statement past a window is answered as
 *   `Stopped` with how long to wait; an alarm past one rings again then.
 * - A new deploy restarts the object idle: nothing runs at the first entry on
 *   a new `version` but arming the alarm, which takes up what is owed.
 *
 * ```ts
 * import { Durable, type State } from '@yaks/durable-object/object'
 * import { assertEquals } from '@std/assert'
 *
 * class Hello extends Durable {
 *   constructor(ctx: State) {
 *     super(ctx, {
 *       open: () => Promise.resolve({ serve: () => new Response('hello') }),
 *       report: (e) => console.error(e),
 *     })
 *   }
 * }
 * // The runtime's own state; a door that reads nothing needs none of it.
 * let ctx = { storage: {} } as State
 * let answer = await new Hello(ctx).fetch(new Request('https://do/'))
 * assertEquals(await answer.text(), 'hello')
 * ```
 * ```
 *
 * @module
 */

import { refuse } from '@yaks/api/refuse'
import { decode, type RecoverableListening } from '@yaks/api'
import { type Clock as Time, system } from '@yaks/fp'
import {
  type Alarms,
  type Clock,
  clock,
  type Options as Timing,
  type Work,
} from './alarm.ts'
import { KIND, settled } from './kind.ts'
import {
  bounded,
  type Ceiling,
  type Kv,
  type Load,
  loaded,
  type Meter,
  meter,
  type Options as Limits,
  stopped,
} from './ceiling.ts'
import { type Bill, billing } from './bill.ts'
import { type Keys, keys } from './keys.ts'
import { type Notes, notes, type Noting } from './notes.ts'
import {
  type Hibernation,
  messageKind,
  REFUSED_CLOSE,
  type Sockets,
  type Wire,
} from './sockets.ts'
import type { DurableStorage } from './sql.ts'
import { openingRoom } from './socket-openings.ts'

/** The slice of `DurableObjectState` the class uses. */
export type State = Hibernation & {
  id?: { name?: string; toString(): string }
  storage: DurableStorage & Alarms & { kv?: Kv; sync?(): Promise<void> }
}

/** What a frame or a close asks of an object's sockets. */
export type Heard = Pick<Sockets, 'message' | 'close' | 'drained'>

/** What an object opened: its door, its subscriptions and its works. */
export type Opened = {
  /** Every request the object is sent. A socket is accepted here, through
   * the object's {@link Durable.accept}, after whatever the door checks. An
   * object with no door, called only through its own entries, answers every
   * request 404. */
  serve?(request: Request): Response | Promise<Response>
  /** The subscriptions its sockets serve; without them it takes none. */
  subs?: RecoverableListening
  /** What its alarm works, in order (`./alarm.ts`). */
  works?: Record<string, Work>
  /** Whether the object takes a socket's frame or close now. One it does
   * not is let go unanswered, before anything is asked of its sockets, a
   * clock probe included. */
  admit?(ws: Wire): boolean | Promise<boolean>
  /** The sockets serving `ws` now, where the object makes its own over
   * subscriptions it remakes (`subs` makes them once), or keeps several sets
   * of them, asked once a frame or close is admitted and a clock probe
   * answered. None hangs a frame's socket up: the page must open another. */
  live?(ws: Wire): Heard | undefined | Promise<Heard | undefined>
  /** A frame from one of its sockets, given `take`, the sockets' own reading
   * of it, which answers whether they took it: the object reads frames
   * itself, or around them. */
  frame?(
    ws: Wire,
    data: string | ArrayBuffer,
    take: () => Promise<boolean>,
  ): unknown
  /** One of its sockets went away, once its sockets let it go or failed
   * to. */
  closed?(ws: Wire): unknown
}

/** What makes one kind of object. */
export type Spec = {
  /** The kind every object of this spec is, where its parent never says. */
  kind?: string
  /** The object's own front, which answers every request in the door's place
   * and opens only what an answer needs ({@link Durable.open}): for an object
   * asked things it answers unopened, such as to be emptied or copied. What it
   * throws is thrown on to the caller. */
  front?(request: Request): Promise<Response>
  /** Compose what the object holds, once an instance, given the object: its
   * state, its clock and its ceiling; nothing by default. */
  open?(object: Durable): Promise<Opened>
  /** A failure the object caught, by the entry it was caught in. */
  report(error: unknown, entry: string): unknown
  /** The row ceiling's options, refusing by default. Without them the
   * object counts against the ceiling its storage already has: the one named
   * first, or one that reports and refuses nothing. */
  ceiling?: Limits
  /** Has the object note its bookmarks as it writes, for a restore to a
   * moment (`./notes.ts`). */
  noting?: Noting
  /** The alarm's timing (`./alarm.ts`). */
  alarm?:
    & Pick<
      Timing,
      | 'slice'
      | 'backstop'
      | 'retry'
      | 'keep'
      | 'now'
      | 'around'
      | 'pause'
      | 'changed'
    >
    & {
      /** Rings an alarm the runtime set off, or drops it. An object past its
       * ceiling is not asked: its alarm only comes back later. */
      gate?(ring: () => Promise<void>): Promise<void>
    }
  /** The deploy the object runs, whose first entry arms the alarm. */
  version?: string
  /** Concurrent subscription changes before entering the socket runtime. */
  socketOpenings?: number
  /** Each entry's work, run inside what the object measures it by. */
  around?<T>(entry: string, work: () => Promise<T>): Promise<T>
  /** How the object's event loop is timed while it runs anything (`LAG`). */
  lag?: Lag
  /** Hears what the object's written rows were spent on (`./bill.ts`);
   * logged as `yak durable writes` by default. */
  billed?(bill: Bill): unknown
  /** Hears an alarm change the runtime took {@link LAG} or longer to confirm;
   * logged as `yak durable unconfirmed` by default. */
  unconfirmed?(held: Unconfirmed): unknown
  /** Hears each instance of the object start, at its first entry; logged as
   * `yak durable start` by default, for an object the runtime gave an id. */
  started?(start: Start): unknown
}

/** An alarm change the runtime was slow to confirm. Until a write is durable
 * the runtime holds what the object sends, its answers and its own calls
 * alike, while its timers go on. A Builder's read of the directory timed out
 * at 10 s and reached it at 11, its alarm just as late, and nothing said
 * whether a write was held or the object stood still (bug 9e9b3e3e). `began`
 * does: entries that began well before the end ran while the write was held,
 * and a still object begins none until it moves again. */
export type Unconfirmed = {
  object?: string
  /** How long the change took to be confirmed. */
  ms: number
  /** The entries and works that began meanwhile, each by how long after the
   * change, the first ones first. */
  began: { name: string; after: number }[]
}

/** An instance starting. The runtime restarts an object without always saying
 * so: work it cut off was found only by a gap in the logs (bug 88594ed0). An
 * `isolate` younger than the cut means the last instance's isolate was left
 * behind or lost; `cut` work means the object was reset within this one. An
 * idle object the runtime let go starts again too, with nothing cut. */
export type Start = {
  object?: string
  /** The entry that started it. */
  entry: string
  /** The deploy it runs. */
  version?: string
  /** When the isolate started its first object, which tells isolates apart. */
  isolate: string
  /** Which start in the isolate this is, from 1. */
  nth: number
  /** The sockets it inherited. */
  sockets: number
  /** What an earlier instance in this isolate never finished. */
  cut: { name: string; ms: number; bytes: number }[]
}

/** While an object runs an entry or an alarm work, a timer is set every
 * `every` ms and timed. The clock stands still while the isolate computes,
 * so no entry's own measure sees compute; a timer that runs `over` ms late
 * does, and is `heard` with what the object was running meanwhile. Deployed,
 * the clock moves only on I/O, and a timer's callback reads exactly the time
 * it was due, never how late it ran, so the probe alone was never heard, not
 * even past an alarm that computed 1.9 s (bug c02ee7b4). The timer is also
 * timed as an entry or work starts and ends, where a request's arrival or an
 * answer it awaited has moved the clock, and heard with the works that ended
 * meanwhile, which is where a work that only computed is named. */
export type Lag = {
  /** How late a timer is heard; {@link LAG} by default. */
  over?: number
  /** How often the timer is set while anything runs; {@link PROBE}. */
  every?: number
  /** A late timer: by how much, and what was running, each by how long
   * it had run, the estimated bytes its statements had answered and the
   * statements that brought in the most of them (`loads`), and the entries
   * and works that ended since the timer was last heard, the latest last;
   * logged as `yak durable lag` by default. */
  heard?(
    ms: number,
    during: {
      name: string
      ms: number
      bytes: number
      loads?: ({ shape: string } & Load)[]
    }[],
    ended: string[],
  ): unknown
  /** The queries that ran between two times, values hidden
   * (`./held.ts` `asked`), which the logged line names. */
  asked?(from: number, to: number): string[]
  /** The object's clock; `Date.now` by default. */
  now?: () => number
}

/** How late a timer is heard: a request waited that long behind compute. */
export let LAG = 500
/** How often the timer is set while the object runs anything. */
export let PROBE = 100
/** How long {@link Durable.turn} waits for the alarm, which a slice still
 * running holds back. */
export let TURN = 1000
// How many entries and works that ended a hearing names.
let ENDED = 8
// How many that began while an alarm change was unconfirmed are named.
let BEGAN = 16

// What every object in this isolate runs now, each since when. The runtime
// kills the isolate, not the object, for its memory, and the report of the
// kill names them all (`running`).
let isolate = new Set<Doing>()
type Doing = {
  object?: string
  id?: string
  name: string
  at: number
  spent: Meter
  // Its instance is gone, and the next one has said so.
  cut?: boolean
}
// When this isolate started its first object, and how many it has started.
let born: number | undefined, starts = 0

/** What every object in this isolate runs now: its entries, alarm works and
 * whatever a subclass names through `timed`, each by how long it has run and
 * the estimated `bytes` its statements have answered, those of the work inside
 * it too. The bytes are what it loaded, not what it still holds: the runtime
 * tells no isolate its memory. `loads` are the statements that brought in the
 * most of them, where any answered much at once (./ceiling.ts `LOAD`). A frame
 * the runtime kills never reaches its own `finally`, so the report of the kill
 * asks this instead (bug 8274f114). */
export let running = (
  now: number = Date.now(),
): {
  object?: string
  name: string
  ms: number
  bytes: number
  loads?: ({ shape: string } & Load)[]
}[] =>
  [...isolate].map(({ object, name, at, spent }) => ({
    ...object ? { object } : {},
    name,
    ms: now - at,
    bytes: spent.bytes,
    ...spent.loads ? { loads: loaded(spent) } : {},
  }))

// The works of every object in this isolate that ended last, the latest last.
let past: {
  object?: string
  name: string
  ms: number
  bytes: number
  rows: number
  at: number
  loads?: ({ shape: string } & Load)[]
}[] = []
// How many are kept, how many of them a kill's report tells, and how long
// after its end one is still told. A busy object ends dozens in a second,
// which would push its neighbours' out of a shorter record (`beside`).
let PAST = 256, TOLD = 32, RECENT = 30_000

/** What ended in this isolate in the last half minute, the latest last: each
 * by how long it ran, the estimated `bytes` its statements answered, and how
 * long `ago` it ended. A kill for memory can follow the work that filled it:
 * one struck in the stall a tool ended in, and its report named only what
 * still ran (bug 31922199). `loads` are the statements that brought in the
 * most, as {@link running} tells them: a turn that had loaded 55 MB ended
 * four seconds before a kill, and nothing said of what (bug f022e26b). */
export let ended = (
  now: number = Date.now(),
): {
  object?: string
  name: string
  ms: number
  bytes: number
  ago: number
  loads?: ({ shape: string } & Load)[]
}[] =>
  past.slice(-TOLD).filter(({ at }) => now - at <= RECENT)
    .map(({ object, name, ms, bytes, at, loads }) => ({
      ...object ? { object } : {},
      name,
      ms,
      bytes,
      ago: now - at,
      ...loads ? { loads } : {},
    }))

/** What the isolate's objects other than `object` ran between two times, the
 * most rows first: each by when it began, how long it ran on the clock, and
 * the rows and estimated `bytes` its statements answered. Objects that share
 * an isolate share its one thread, so a neighbour's compute holds an object
 * whose own record shows nothing (bug 73244693, 2027-01-01 06:00 UTC). */
export let beside = (
  object: string | undefined,
  from: number,
  to: number,
): {
  object?: string
  name: string
  at: number
  ms: number
  rows: number
  bytes: number
}[] =>
  [
    ...past.map(({ at, loads: _, ...work }) => ({
      ...work,
      at: at - work.ms,
    })),
    ...[...isolate].map(({ object, name, at, spent }) => ({
      ...object ? { object } : {},
      name,
      at,
      ms: Math.max(0, to - at),
      rows: spent.read,
      bytes: spent.bytes,
    })),
  ].filter((w) => w.object != object && w.at <= to && w.at + w.ms >= from)
    .sort((a, b) => b.rows - a.rows || b.bytes - a.bytes || b.ms - a.ms)

// How much of a statement a late timer's line and the record of what ended
// show: one line names several for each work.
let SHAPE = 2000

// Where the deploy an object last ran is kept, in its synchronous kv.
let VERSION = '@yaks/durable-object:version'
// Where its kind is, beside it.
let KEPT = '@yaks/durable-object:kind'

/** One Durable Object, of the kind its spec makes. */
export class Durable {
  /** The object's own state: its storage and its sockets. */
  readonly ctx: State
  #spec?: Spec
  #make?: (object: Durable) => Spec
  #ceiling?: Ceiling
  #clock?: Clock
  #keys?: Keys
  #notes?: Notes
  #opened?: Promise<Opened>
  #held?: Opened
  #live?: Sockets
  #opening?: ReturnType<typeof openingRoom>
  #restarted = false
  #started = false
  // The kind the first request that named one opened it as.
  #said: string | null = null
  // Who waits for the alarm's next ring (`turn`).
  #turns = new Set<() => void>()
  // What the object runs now, each since when, and the timer timing it.
  #running = new Set<Doing>()
  #probe?: ReturnType<typeof setTimeout>
  // When the timer is due, and the latest the clock has read: a timer's
  // callback reads the time it was due, which may be behind both.
  #due?: number
  #seen = 0
  // What ended since the timer was last heard, the latest last.
  #ended: string[] = []
  // What began since an alarm change not confirmed yet, if there is one.
  #began?: { name: string; at: number }[]
  // What its written rows were spent on.
  #bill = billing((bill) => {
    try {
      this.spec.billed ? this.spec.billed(bill) : console.info(
        'yak durable writes',
        JSON.stringify({ object: this.ctx.id?.name, ...bill }),
      )
    } catch (e) {
      this.spec.report(e, 'bill')
    }
  })

  /** A `spec` that reaches the object's own clock or ceiling is made from
   * the object, once. Without one, the object asks its `specify()`. */
  constructor(ctx: State, spec?: Spec | ((object: Durable) => Spec)) {
    this.ctx = ctx
    if (typeof spec == 'function') this.#make = spec
    else this.#spec = spec
  }

  /** What makes this kind of object, asked once, at the object's first
   * entry or its ceiling: a subclass whose spec names its own members
   * answers it here. */
  protected specify(): Spec {
    throw new Error(`${this.constructor.name} has no spec`)
  }

  /** What makes this object. */
  get spec(): Spec {
    return this.#spec ??= this.#make?.(this) ?? this.specify()
  }

  /** Which of its parent's `stacks` the object is: the kind it keeps, or the
   * one its first request says, kept from then on (`./kind.ts`). None where
   * nobody has said. */
  get kind(): string | undefined {
    if (this.spec.kind) return this.spec.kind
    let { kv } = this.ctx.storage
    return settled(this.#said, {
      read: () => kv?.get(KEPT) as string | undefined,
      write: (kind) => kv?.put(KEPT, kind),
    })
  }

  /** The object's row ceiling, made at its first statement through the
   * object. A subclass that opens a driver of its own before (`open` is the
   * object's) names its ceiling first, with `this.ceiling` at the end of its
   * constructor: every driver counts against the ceiling made first. */
  get ceiling(): Ceiling {
    if (this.#ceiling) return this.#ceiling
    let named = this.spec.ceiling
    let made = this.#ceiling = named
      ? bounded(this.ctx.storage, { refuse: true, ...named })
      : bounded(this.ctx.storage)
    let noted = this.notes
    made.wrote((sample) => {
      this.#bill.count(sample)
      noted?.wrote()
    })
    return made
  }

  /** The bookmarks the object noted of itself, where its spec asks. */
  get notes(): Notes | undefined {
    let { noting } = this.spec
    return noting && (this.#notes ??= notes(this.ctx.storage, {
      ...noting,
      report: (error) => this.spec.report(error, 'bookmark note'),
    }))
  }

  /** The object's async key-value storage, each call counted against its
   * ceiling as a statement is (`./keys.ts`). */
  get keys(): Keys {
    this.ceiling
    // Every SQLite-backed object's storage has them; `State` leaves them to
    // the stand-ins of objects that keep none.
    return this.#keys ??= keys(this.ctx.storage as State['storage'] & Keys)
  }

  /** The object's alarm: a write that owes work arms it. */
  get clock(): Clock {
    return this.#clock ??= clock(
      this.ctx.storage,
      () => this.#held?.works ?? {},
      {
        wait: () => this.ceiling.stopped(true),
        report: (e, work) => this.spec.report(e, `alarm ${work}`),
        ...this.spec.alarm,
        changed: (at) => {
          void this.#confirm()
          this.spec.alarm?.changed?.(at)
        },
        around: (name, run) =>
          this.#timed(`alarm ${name}`, async () => {
            let around = this.spec.alarm?.around
            return await (around ? around(name, run) : run())
          }),
      },
    )
  }

  /** The object's sockets, once it has opened subscriptions. */
  get live(): Sockets | undefined {
    return this.#live
  }

  /** What the object holds, opened once an instance; its sockets woken. */
  async open(): Promise<Opened> {
    let open = this.spec.open ?? (() => Promise.resolve<Opened>({}))
    this.#opened ??= open(this).then(
      async (opened) => {
        this.ceiling
        // The sockets' plumbing is loaded only by an object that has some.
        if (opened.subs) {
          let { sockets } = await import('./sockets.ts')
          this.#live = sockets(opened.subs, this.ctx)
        }
        return this.#held = opened
      },
      (e) => {
        this.#opened = undefined
        throw e
      },
    )
    let opened = await this.#opened
    await this.#live?.wake()
    await this.#restart()
    return opened
  }

  /** Drops what the object opened, for the next entry to open again: its
   * storage was emptied under it. A field, as {@link timed} is. */
  reopen: () => void = () => {
    this.#opened = this.#held = this.#live = undefined
  }

  // The first entry on a new deploy arms the alarm, once an instance.
  async #restart() {
    let { version } = this.spec, kv = this.ctx.storage.kv
    if (this.#restarted || !version || !kv) return
    this.#restarted = true
    if (kv.get(VERSION) == version) return
    kv.put(VERSION, version)
    await this.clock.arm(this.spec.alarm?.now?.() ?? Date.now())
  }

  /** `work`, timed as one of the object's entries is, named `name` (`Lag`):
   * for a spec or subclass whose own door or socket handler stands in for the
   * object's, so a hold is still heard as it starts and ends. A field, not a
   * method: it is part of whichever entry calls it, and a method would be an
   * entry of its own to a tracker that wraps each one (@yaks/tracker
   * `instrument`), which would file a failure its caller expects, such as a
   * step its pool tries again. */
  timed: <T>(name: string, work: () => Promise<T>) => Promise<T> = (
    name,
    work,
  ) => this.#around(name, work)

  /** Work of the subclass's own, `name` to the bill of the rows it writes. */
  protected billed<T>(name: string, work: () => T | Promise<T>): Promise<T> {
    return this.#bill.run(name, work)
  }

  #around<T>(entry: string, work: () => Promise<T>): Promise<T> {
    let around = this.spec.around
    return this.#timed(entry, () => around ? around(entry, work) : work())
  }

  // `work`, named as running while it runs, with the timer set meanwhile.
  async #timed<T>(name: string, work: () => Promise<T>): Promise<T> {
    this.#start(name)
    this.#late()
    let spent = meter()
    let doing: Doing = {
      object: this.ctx.id?.name,
      id: this.ctx.id && String(this.ctx.id),
      name,
      at: this.#now(),
      spent,
    }
    this.#running.add(doing)
    isolate.add(doing)
    if (this.#began && this.#began.length < BEGAN) {
      this.#began.push({ name, at: doing.at })
    }
    this.#time()
    try {
      return await this.ceiling.metered(
        () => this.#bill.run(name, work),
        spent,
      )
    } finally {
      this.#late()
      this.#running.delete(doing)
      isolate.delete(doing)
      let { at, object } = doing, now = this.#now()
      past = [...past.slice(-(PAST - 1)), {
        ...object ? { object } : {},
        name,
        ms: now - at,
        bytes: spent.bytes,
        rows: spent.read,
        at: now,
        ...spent.loads
          ? {
            loads: loaded(spent).map((l) => ({
              ...l,
              shape: l.shape.slice(0, SHAPE),
            })),
          }
          : {},
      }]
      this.#ended = [...this.#ended.slice(-(ENDED - 1)), name]
      if (!this.#running.size) {
        clearTimeout(this.#probe)
        this.#probe = this.#due = undefined
        this.#ended = []
      }
    }
  }

  // The instance's first entry, said once, with what the instance before it
  // left unfinished here. That work stays in `isolate`, for the report of a
  // kill that comes after this start.
  #start(entry: string) {
    if (this.#started) return
    this.#started = true
    let now = this.#now(), { id } = this.ctx
    born ??= now
    starts++
    let left = id
      ? [...isolate].filter((d) => !d.cut && d.id == String(id))
      : []
    for (let d of left) d.cut = true
    try {
      let { started, version } = this.spec
      if (!started && !id) return
      let start: Start = {
        object: id?.name,
        entry,
        version,
        isolate: new Date(born).toISOString(),
        nth: starts,
        sockets: this.ctx.getWebSockets().length,
        cut: left.map(({ name, at, spent }) => ({
          name,
          ms: now - at,
          bytes: spent.bytes,
        })),
      }
      started ? started(start) : console.info('yak durable start', start)
    } catch (e) {
      this.spec.report(e, 'start')
    }
  }

  // Times the alarm change just made until the runtime confirms it. Written
  // rows are synced, and so timed in a trace, by the object's notes; an alarm
  // alone is not. One change at a time: a later one is confirmed after it.
  async #confirm() {
    let { storage } = this.ctx
    if (this.#began || !storage.sync) return
    let began: { name: string; at: number }[] = this.#began = []
    let from = this.#now()
    try {
      await storage.sync()
      let ms = this.#now() - from
      if (ms < LAG) return
      let held: Unconfirmed = {
        object: this.ctx.id?.name,
        ms,
        began: began.map(({ name, at }) => ({ name, after: at - from })),
      }
      this.spec.unconfirmed
        ? this.spec.unconfirmed(held)
        : console.info('yak durable unconfirmed', held)
    } catch {
      // A write the runtime could not keep resets the object, which the work
      // it cut off reports.
    } finally {
      this.#began = undefined
    }
  }

  #now(): number {
    return (this.spec.lag?.now ?? Date.now)()
  }

  // One timer, timed when it runs, set again while anything runs.
  #time() {
    if (this.#probe != null) return
    let { every = PROBE } = this.spec.lag ?? {}
    this.#due = Math.max(this.#now(), this.#seen) + every
    this.#probe = setTimeout(() => {
      this.#probe = undefined
      this.#late()
      if (this.#running.size) this.#time()
    }, every)
  }

  // The timer heard if it is `over` ms past due, with what the object was
  // running meanwhile, and timed from now on so one hold is heard once.
  #late() {
    let now = this.#now()
    this.#seen = Math.max(this.#seen, now)
    if (this.#due == null) return
    let late = now - this.#due
    let { over = LAG, every = PROBE, heard, asked } = this.spec.lag ?? {}
    if (late < over) return
    this.#due = now
    let during = [...this.#running]
      .map(({ name, at, spent }) => ({
        name,
        ms: now - at,
        bytes: spent.bytes,
        ...spent.loads
          ? {
            loads: loaded(spent).map((l) => ({
              ...l,
              shape: l.shape.slice(0, SHAPE),
            })),
          }
          : {},
      }))
    let ended = this.#ended
    this.#ended = []
    try {
      heard ? heard(late, during, ended) : console.info('yak durable lag', {
        ms: late,
        object: this.ctx.id?.name,
        during,
        ended,
        // From when the timer was set: work that only computed began and
        // ended then, on a clock that had not moved.
        ...asked ? { asked: asked(now - late - every, now) } : {},
      })
    } catch (e) {
      this.spec.report(e, 'lag')
    }
  }

  /** A socket for this object's subscriptions: the door's to call. */
  accept(...args: Parameters<Sockets['accept']>): Response {
    if (!this.#live) throw new Error('this object serves no subscriptions')
    return this.#live.accept(...args)
  }

  /** A request: the door's answer, `Stopped`'s with how long to wait, or a
   * 503 for a failure the door did not answer, which is reported. */
  async fetch(request: Request): Promise<Response> {
    let { pathname } = new URL(request.url)
    this.#said ??= request.headers.get(KIND)
    let name = `${request.method} ${pathname}`, { front } = this.spec
    if (front) return await this.#around(name, () => front(request))
    return await this.#enter(
      name,
      'fetch',
      (opened) =>
        opened.serve
          ? opened.serve(request)
          : Response.json({ error: 'not found' }, { status: 404 }),
    ).catch((error) =>
      stopped(error)
        ? refuse(error)
        : Response.json({ error: 'temporarily unavailable' }, { status: 503 })
    )
  }

  /** An entry of the subclass's own, such as an RPC method: `work`, given
   * what the object opened, inside `around` as `entry`. What it throws is
   * thrown on to its caller, and a failure other than the ceiling's
   * `Stopped` is reported by `entry` first, as a request's is. */
  protected enter<T>(
    entry: string,
    work: (opened: Opened) => T | Promise<T>,
  ): Promise<T> {
    return this.#enter(entry, entry, work)
  }

  // An entry, named `name` to `around` and `entry` to `report`: opened, its
  // sockets woken, and a failure reported, with the alarm a second on to
  // take up what the object owes.
  #enter<T>(
    name: string,
    entry: string,
    work: (opened: Opened) => T | Promise<T>,
  ): Promise<T> {
    return this.#around(name, async () => {
      try {
        return await work(await this.open())
      } catch (error) {
        if (!stopped(error)) {
          await this.spec.report(error, entry)
          await this.#later(1000)
        }
        throw error
      }
    })
  }

  /** Wait for the alarm's next ring, so what the caller does next, before it
   * awaits anything, is done in an event of the object's own. The runtime
   * makes an object's calls at the depth of its newest event still running
   * (`./resets.ts` `looped`), so work that calls out beside a request its
   * last step sent back in goes one round deeper each step, until the
   * runtime refuses it. A call made in a fresh ring starts at depth zero. An
   * alarm that has not rung within `ms` is waited for no longer. */
  async turn(ms: number = TURN, time: Time = system): Promise<void> {
    let { promise, resolve } = Promise.withResolvers<void>()
    this.#turns.add(resolve)
    let cancel = time.after(ms, resolve)
    // Not awaited: a ring that comes first would be over by the time it was.
    this.clock.arm(this.spec.alarm?.now?.() ?? Date.now()).catch((e) => {
      this.spec.report(e, 'arm')
      resolve()
    })
    await promise
    cancel()
    this.#turns.delete(resolve)
  }

  /** The runtime's clock going off: one slice of every work. */
  alarm(): Promise<void> {
    let gate = this.spec.alarm?.gate
    return gate && !this.ceiling.stopped(true)
      ? gate(() => this.#ring())
      : this.#ring()
  }

  #ring(): Promise<void> {
    for (let go of this.#turns) go()
    this.#ringing++
    return this.#around('alarm', async () => {
      let wait = this.ceiling.stopped(true)
      if (wait) return await this.#later(wait)
      try {
        await this.open()
      } catch (error) {
        if (stopped(error)) return await this.#later(error.retry.after)
        await this.spec.report(error, 'alarm')
        return await this.#later(this.spec.alarm?.retry ?? 60_000)
      }
      await this.clock.ring()
    }).finally(() => this.#ringing--)
  }

  #ringing = 0
  /** Whether the runtime's alarm is being handled now: until it sets the
   * next, `getAlarm()` answers null though none was lost. */
  get ringing(): boolean {
    return this.#ringing > 0
  }

  // The alarm `ms` from now, or sooner where it stands so.
  #later(ms: number): Promise<void> {
    let now = this.spec.alarm?.now?.() ?? Date.now()
    return this.clock.arm(now + ms).catch((e) => {
      this.spec.report(e, 'arm')
    })
  }

  // What a socket's entry finds: what the object opened, if it takes the
  // socket now.
  async #admitted(ws: Wire): Promise<Opened | undefined> {
    let opened = await this.open()
    if (!opened.admit || await opened.admit(ws)) return opened
  }

  // The sockets serving `ws` now.
  #sockets(opened: Opened, ws: Wire) {
    return opened.live ? opened.live(ws) : this.#live
  }

  /** A frame from one of the object's sockets. A clock probe is answered
   * once the frame is admitted, before the sockets are asked; each frame
   * they read runs inside `around`, as `ws <kind>`. */
  webSocketMessage(ws: Wire, data: string | ArrayBuffer): void | Promise<void> {
    let received = Date.now()
    let most = this.spec.socketOpenings
    let input = most ? decode(data) : undefined
    let kind = input && 'value' in input ? messageKind(input.value) : undefined
    let work = () =>
      this.#around('socket', async () => {
        try {
          let opened = await this.#admitted(ws)
          if (!opened) return
          let { probed } = await import('./sockets.ts')
          if (probed(ws, data, received)) return
          let take = async () => {
            let live = await this.#sockets(opened, ws)
            if (!live) return hangUp(ws)
            await live.message(
              ws,
              data,
              (kind, work) =>
                this.#around(`ws ${kind}`, async () => await work()),
            )
            return true
          }
          await (opened.frame ? opened.frame(ws, data, take) : take())
        } catch (error) {
          await this.spec.report(error, 'webSocketMessage')
        }
      })
    if (most && (kind == 'subscribe' || kind == 'unsubscribe')) {
      this.#opening ??= openingRoom(most)
      // The socket's earlier frames are waited for before it takes room. A
      // failure here is met again, and reported, by the work itself.
      let ready = () =>
        this.#around('socket', async () => {
          let opened = await this.#admitted(ws)
          if (opened) await (await this.#sockets(opened, ws))?.drained?.(ws)
        }).catch(() => {})
      return this.#opening(ws, kind == 'subscribe' ? ready : () => {}, work)
    }
    return work()
  }

  /** One of its sockets went away. */
  webSocketClose(ws: Wire): void | Promise<void> {
    return this.#around('socket close', async () => {
      try {
        let opened = await this.#admitted(ws)
        if (!opened) return
        try {
          await (await this.#sockets(opened, ws))?.close(ws)
        } finally {
          await opened.closed?.(ws)
        }
      } catch (error) {
        await this.spec.report(error, 'webSocketClose')
      }
    })
  }

  /** One of its sockets failed, which is it going away. */
  webSocketError(ws: Wire, _error: unknown): void | Promise<void> {
    return this.webSocketClose(ws)
  }
}

// A socket the object will not serve, closed for the page to open another:
// it was not taken.
let hangUp = (ws: Wire) => {
  try {
    ws.close?.(1012, REFUSED_CLOSE)
  } catch { /* already gone */ }
  return false
}
