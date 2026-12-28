// The runtime around Durable Objects, in memory (not part of the published
// package): it makes each object on its first call, delivers the one alarm each
// arms, restarts one that aborts, and closes once what they left running has
// settled. It knows no object's class: a namespace is given what makes one, so
// a Worker's composed classes run here as the runtime runs them.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Clock, system } from '@yaks/fp'
import { type Clock as Virtual, tick } from '@yaks/testing'
import type { Working } from './rung.ts'
import { state } from './testing.ts'

/** One object's state, as its constructor takes it. */
export type State = ReturnType<typeof state>

/** What an object may answer the runtime with, beside its own methods. */
type Alarmed = { alarm?: () => Promise<unknown> | void }

/** What makes an object from the state it is constructed with. */
export type Make<O extends object> = (ctx: State) => O

/** What a caller holds of an object: each of its methods, answered later. */
export type Stub<O> = {
  [K in keyof O]: O[K] extends (...given: infer A) => infer R
    ? (...given: A) => Promise<Awaited<R>>
    : never
}

type Incarnation = {
  object: object
  /** the words it was aborted with */
  ended?: string
  /** rejects once it is aborted */
  over: PromiseWithResolvers<never>
}
type Place = { ctx: State; make: Make<object>; one?: Incarnation }

export type Options = {
  /** the time alarms are delivered by, read whenever it is asked */
  clock?: () => Clock
  /** runs each alarm delivery, as an entry runs an invocation */
  enter?: (run: () => Promise<void>) => Promise<void>
  /** the state a new object starts with, by its name */
  fresh?: (name: string) => State
}

export type Namespaced = {
  /** what its objects' names are kept under, apart from other namespaces' */
  prefix?: string
  /** awaited before an object is reached */
  ready?: (name: string) => Promise<unknown> | undefined
  /** an answer on its way back to the caller */
  crossing?: (answer: Response) => Response | Promise<Response>
}

/** A runtime for Durable Objects. Whoever makes one closes it. */
export let host = (
  {
    clock = () => system,
    enter = (run) => run(),
    fresh = () => state(),
  }: Options = {},
) => {
  let places = new Map<string, Place>()
  let states = new Map<string, State>()
  let owned = new Set<State>()
  let retained = new Set<Promise<unknown>>()
  // The runtime indexes armed alarms, so an idle object needs no storage read.
  let armed = new Map<string, number>()
  let timers = new Map<string, () => void>()
  let ringing = new Map<string, Promise<void>>()
  let failed: unknown[] = []
  let disposed = false
  let closing: Promise<void> | undefined
  // A delivery is an event of its own, never the request's that armed it.
  let event = AsyncLocalStorage.snapshot()

  let retain = (work: Promise<unknown>) => {
    retained.add(work)
    let done = () => retained.delete(work)
    void work.then(done, done)
  }
  let own = (ctx: State) => {
    if (owned.has(ctx)) return
    owned.add(ctx)
    let wait = ctx.waitUntil
    ctx.waitUntil = (work) => {
      wait(work)
      retain(work)
    }
    for (let work of ctx.pending) retain(work)
  }

  let cancel = (name: string) => {
    timers.get(name)?.()
    timers.delete(name)
  }
  let schedule = (name: string, at: number) => {
    cancel(name)
    if (disposed || closing) return
    let time = clock()
    timers.set(
      name,
      time.after(Math.max(0, at - time.now()), () => {
        timers.delete(name)
        if (disposed || closing || ringing.has(name)) return
        let work = event(() => deliver(name))
        states.get(name)!.waitUntil(work)
        void work.catch((error) => void failed.push(error))
      }),
    )
  }

  let current = (name: string): Incarnation => {
    let place = places.get(name)!
    if (!place.one) {
      let over = Promise.withResolvers<never>()
      over.promise.catch(() => {})
      place.one = { object: place.make(place.ctx), over }
    }
    return place.one
  }

  /** The object at `name`, made there if it is new. */
  let place = <O extends object>(
    name: string,
    make: Make<O>,
    given?: State,
  ): O => {
    let found = places.get(name)
    if (found) return current(name).object as O
    let ctx = given ?? fresh(name)
    own(ctx)
    let { storage } = ctx
    let setAlarm = storage.setAlarm.bind(storage)
    let deleteAlarm = storage.deleteAlarm.bind(storage)
    storage.setAlarm = async (...args) => {
      await setAlarm(...args)
      armed.set(name, +args[0])
      schedule(name, +args[0])
    }
    storage.deleteAlarm = async () => {
      await deleteAlarm()
      armed.delete(name)
      cancel(name)
    }
    // An abort ends the instance where it stands, as the runtime does: the code
    // that asked goes no further, every call under way fails in the abort's
    // words, and the next call meets a new instance on the same state.
    let made: Place = { ctx, make }
    let abort = ctx.abort as (reason?: string) => void
    ctx.abort = (reason = 'Durable Object reset because aborted'): never => {
      let one = made.one
      made.one = undefined
      let error = new Error(reason)
      if (one) {
        abort(reason)
        one.ended = reason
        one.over.reject(error)
      }
      throw error
    }
    states.set(name, ctx)
    places.set(name, made)
    return current(name).object as O
  }

  /** The object evicted, as the runtime may at any moment: its storage and
   * hibernated sockets stay, and what reaches it next reaches the new
   * instance answered here. */
  let evict = (name: string): object => {
    places.get(name)!.one = undefined
    return current(name).object
  }

  // Every alarm that is due: the instant cleared, then the object's `alarm()`,
  // which may arm the next. An object is never delivered to twice at once, and
  // one still running holds back no other's.
  let deliver = (name: string) => {
    let held = ringing.get(name)
    if (held) return held
    let { storage } = states.get(name)!
    let delivery = (async () => {
      let at = await storage.getAlarm()
      if (at == null || at > clock().now()) return
      await storage.deleteAlarm()
      await enter(async () => {
        let one = current(name)
        try {
          await (one.object as Alarmed).alarm?.()
        } catch (e) {
          if (!one.ended) throw e
        }
      })
    })().finally(async () => {
      ringing.delete(name)
      if (disposed) return
      let at = await storage.getAlarm()
      if (at != null) schedule(name, at)
    })
    ringing.set(name, delivery)
    return delivery
  }
  let due = () => {
    let now = clock().now()
    return [...armed].filter(([, at]) => at <= now).map(([name]) => name)
  }
  let owed = () => due().filter((name) => !ringing.has(name))
  /** Deliver every alarm now due. */
  let ring = async (): Promise<void> => {
    if (disposed || closing) return
    if (failed.length) throw failed.shift()
    await Promise.all(owed().map((name) => event(() => deliver(name))))
  }

  /** Work the runtime holds for a handler: closing waits for it, and its
   * failure is thrown by the next `ring`, `settled` or close. */
  let hold = (handled: void | Promise<unknown>) => {
    if (handled) {
      retain(handled.catch((error) => void failed.push(error)))
    }
  }
  let pending = () => [...ringing.values(), ...retained]
  /** Until nothing is running or due, including work that work started. */
  let settled = async () => {
    for (;;) {
      await ring()
      let work = pending()
      if (!work.length) {
        if (!due().length) return
      }
      // Work can wait for its own object's alarm, so one that comes due while
      // it runs is delivered beside it.
      let done = false
      let joined = Promise.allSettled(work).then(() => done = true)
      while (!done && !owed().length) await Promise.race([joined, tick()])
    }
  }

  // Until what is running has settled. A closing runtime delivers no alarm. On
  // a clock only its test moves, work left waiting on that clock is left; work
  // may reach its first timer after more than one turn.
  let drained = async () => {
    let queued = (clock() as Partial<Virtual>).pending
    for (let work = pending(); work.length; work = pending()) {
      let done = false
      let joined = Promise.allSettled(work).then(() => done = true)
      if (!queued) await joined
      while (!done) {
        await Promise.race([joined, tick()])
        if (!done && queued!()) return
      }
    }
    if (failed.length) throw failed.shift()
  }
  let release = () => {
    disposed = true
    for (let ctx of owned) ctx.storage[Symbol.dispose]()
    for (let held of [owned, retained, places, states, armed]) held.clear()
  }
  let close = (): Promise<void> => {
    if (closing) return closing
    for (let name of [...timers.keys()]) cancel(name)
    if (!pending().length && !failed.length) {
      release()
      return closing = Promise.resolve()
    }
    return closing = drained().finally(release)
  }

  /** The binding a Worker reaches a class's objects by. A stub answers every
   * method of its object, as an RPC stub does. */
  let namespace = <O extends object>(
    make: (ctx: State, name: string) => O,
    { prefix = '', ready, crossing = (answer) => answer }: Namespaced = {},
  ) => {
    let at = (name: string): O => place(prefix + name, (ctx) => make(ctx, name))
    let call = async (name: string, method: string, given: unknown[]) => {
      await ready?.(name)
      at(name)
      let one = current(prefix + name)
      let object = one.object as Record<
        string,
        (...given: unknown[]) => unknown
      >
      let answer = await Promise.race([
        object[method](...given),
        one.over.promise,
      ])
      if (answer instanceof Response) {
        // The caller lets go of a body on its own side of the hop, so an abort
        // that sets off is not the caller's failure.
        let { body } = answer
        if (body) {
          let cancel = body.cancel.bind(body)
          body.cancel = (why) =>
            cancel(why).catch((e) => {
              if (!one.ended) throw e
            })
        }
        answer = await crossing(answer)
      }
      if (one.ended) throw new Error(one.ended)
      return answer
    }
    return {
      idFromName: (name: string) => name,
      get: (id: unknown): Stub<O> =>
        new Proxy({}, {
          get: (_, method) =>
            typeof method == 'symbol' || method == 'then'
              ? undefined
              : (...given: unknown[]) => call(String(id), method, given),
        }) as Stub<O>,
    }
  }

  return {
    place,
    evict,
    namespace,
    states,
    ring,
    hold,
    settled,
    [Symbol.asyncDispose]: close,
  }
}

type Roomed = {
  fetch(request: Request): Promise<Response>
  alarm(): Promise<void>
}
type RoomState = ConstructorParameters<Working<object>['Room']>[0]

/** A worker's rooms in memory. `worked` waits for them, and answers whether any
 * had worked since the last wait. */
export let roomsOf = (
  make: (ctx: RoomState) => Roomed,
  { hold, run = (work) => work() }: {
    hold?: (work: Promise<void>) => void
    run?: (work: () => Promise<void>) => Promise<void>
  } = {},
) => {
  let rooms = new Map<string, Roomed>()
  let going = new Set<Promise<void>>(), rung = 0, waited = 0
  return {
    ROOMS: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        let name = String(id), held = rooms.get(name)
        if (held) return held
        let kept = new Map<string, unknown>(), last = Promise.resolve()
        let room = make({
          storage: {
            get: <T>(key: string) => Promise.resolve(kept.get(key) as T),
            put: (key, value) => Promise.resolve(void kept.set(key, value)),
            setAlarm: () => {
              rung++
              let work = last = last.then(() => run(() => room.alarm()))
              hold?.(work)
              going.add(work)
              let over = () => void going.delete(work)
              work.then(over, over)
              return Promise.resolve()
            },
          },
        })
        rooms.set(name, room)
        return room
      },
    },
    worked: async () => {
      while (going.size) await Promise.all(going)
      let did = rung != waited
      waited = rung
      return did
    },
  }
}

export type BellDoor = { fetch(request: Request): Promise<Response> }
export type BellWorkers<E, K extends string> = Record<K, {
  load: () => Promise<unknown>
  bound: (env: E) => Promise<object>
}>

type Ctx = { waitUntil(work: Promise<unknown>): void }
type Worker = {
  default: { fetch(r: Request, env: never, ctx: Ctx): Promise<Response> }
  Room?: new (ctx: RoomState, env: never) => Roomed
}

/** The bells of every worker over `env`, read as each is first rung. `hold`
 * keeps the platform open for what a ring leaves running, and `stores` is where
 * the workers find the stores that rang, if the kernel's own bindings lack them. */
export let bellWorkers = <E extends { STORE: unknown }, K extends string>(
  staff: BellWorkers<E, K>,
  env: () => E,
  hold: (work: Promise<void>) => void,
  stores: () => E['STORE'] = () => env().STORE,
): Record<K, BellDoor> => {
  // A room's alarm is an event of its own: the platform's, never the ringing
  // request's.
  let event = AsyncLocalStorage.snapshot()
  let bell = ([name, { load, bound }]: [string, BellWorkers<E, K>[K]]) => {
    let ready: Promise<(request: Request) => Promise<Response>> | undefined
    let start = async () => {
      let [made, lent] = await Promise.all([load(), bound(env())])
      let { default: worker, Room } = made as Worker
      let own = Object.assign(Object.create(env()), { STORE: stores() }, lent)
      if (Room) {
        own.ROOMS = roomsOf((ctx) =>
          new Room(ctx, own as never), { hold, run: event }).ROOMS
      }
      let ctx: Ctx = { waitUntil: (work) => hold(work.then(() => {})) }
      return (request: Request) => worker.fetch(request, own as never, ctx)
    }
    return [name, {
      fetch: async (request: Request) =>
        await (await (ready ??= start()))(request),
    }]
  }
  return Object.fromEntries(
    (Object.entries(staff) as [string, BellWorkers<E, K>[K]][]).map(bell),
  ) as Record<K, BellDoor>
}
