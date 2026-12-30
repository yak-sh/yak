// The Worker that is one of a stack's workers (@yaks/host `workers`): rung
// for a child stack (./rings.ts), it takes that stack's ready runs through the
// children loan until none is left. It answers a ring at once and works after:
// in the same invocation, or, for runs that take minutes, in objects of its own
// (`Rung.rooms`), each in an isolate of its own as far as the runtime allows.
// An object that holds all it can rings the next, so as many work as there is
// work for, and no count is configured.
import { PATHS } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import type { Load } from '@yaks/host'
import type { Children } from '@yaks/host/children'
import { type Config, holding, type Options, revealed } from '@yaks/host/config'
import { type Hired, hired, type Lent } from '@yaks/host/hired'
import { type Namespace, stubOf } from './door.ts'
import {
  jittered,
  killed,
  moved,
  retried,
  stalled,
  starved,
  unserved,
  untouched,
} from './resets.ts'
import type { Ring } from './rings.ts'

/** The runtime lets work after an answer run 30 seconds, then cuts it without
 * a word. A rung Worker takes no more runs past half of that, so each it took
 * has the other half; what is left is rung for again. */
export let TAKING = 15_000

/** An object's alarm runs 15 minutes. It takes runs for the first five, so each
 * has at least ten, unless its Worker says otherwise (`Rung.staying`). */
export let STAYING = 5 * 60_000

/** The stack a failed worker was taking runs from, and the call that failed
 * when the error came from that stack's door. Never carries a query or body. */
export type WorkFailure = { kind: string; store: string; operation?: string }

/** What a rung Worker is given of its environment. */
export type Rung = Omit<Lent, 'report'> & {
  /** the stacks that ring it (`./children.ts`) */
  children: Children
  /** The namespace of its own `Room` objects, for runs longer than the 30
   * seconds an answered request may work. Each takes `max` runs at once. */
  rooms?: Namespace
  /** How long a room takes runs, in ms (default {@link STAYING}). What is left
   * of its alarm's 15 minutes is the least a run has, so a worker whose runs
   * may be long takes them for less. A ring after that goes to the next room. */
  staying?: number
  /** What it is lent for the one stack that rang, over the rest: a sender that
   * spends from that stack's budget, its own options (`Ring.about`). Nothing
   * where every stack of the kind is lent the same. */
  of?: (ring: Ring) => Omit<Lent, 'report'> | undefined
  /** A failure nobody else hears, by what it was in (default: the console). */
  report?: (error: unknown, entry: string, work?: WorkFailure) => unknown
}

// What a stack's door may be asked twice: its reads, and a claim. Each claim
// takes runs under fresh tokens, so one whose answer was lost leaves its runs
// to lapse whether or not another is sent. A run's writes are never among them.
let TWICE = new Set([
  PATHS.claim,
  PATHS.read,
  PATHS.rows,
  PATHS.bindings,
  PATHS.scoped,
])
let repeatable = (request: Request): boolean =>
  request.method == 'GET' || TWICE.has(new URL(request.url).pathname)

// A deploy can reset the store partway through a call, and the store then says
// so itself, which `untouched` takes for a call that may have written. A stall
// is our own code's, so it is reported rather than sent again.
let cutOff = (error: unknown): boolean =>
  untouched(error) || moved(error) && !stalled(error)

// The slice of `DurableObjectState` a room uses.
type State = {
  storage: {
    get<T>(key: string): Promise<T | undefined>
    put(key: string, value: unknown): Promise<void>
    setAlarm(at: number): Promise<void>
  }
}

// A ring as a room hears it: which of the stack's rooms it is.
type Placed = Ring & { n: number }

/** A Worker's default export, given its environment and context. */
export type Working<Env> = {
  fetch(
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response>
  queue(
    batch: { messages: readonly { body: unknown }[] },
    env: Env,
  ): Promise<void>
  /** The class of its rooms, exported from the Worker by the name its
   * namespace binds. */
  Room: new (ctx: State, env: Env) => {
    fetch(request: Request): Promise<Response>
    alarm(): Promise<void>
  }
}

/**
 * The Worker that is the worker `name` of `config`, or of each of its `stacks`
 * that declares one. Each kind is composed once per environment, its plugins'
 * options read from it, or for each ring where `of` lends that stack its own.
 * It has no public address: whoever rings it chooses
 * which stack it asks for work, and learns nothing.
 *
 * ```ts ignore
 * export default rung('letters', config, load, (env) => ({
 *   children: children({ binding: env.STORE }),
 *   headers: { 'x-yak-kernel': '1' },
 * }))
 * ```
 */
export let rung = <Env extends object>(
  name: string,
  config: Config,
  load: Load,
  given: (env: Env) => Rung,
): Working<Env> => {
  type Held = Rung & { kinds: Map<string, Hired> }
  let held = new WeakMap<Env, Held>()
  let holds = (env: Env): Held => {
    let it = held.get(env)
    if (!it) held.set(env, it = { ...given(env), kinds: new Map() })
    return it
  }
  // Kept once composed, never as its promise, which belongs to the request
  // that made it.
  let composed = async (env: Env, ring: Ring): Promise<Hired> => {
    let { kinds, report, rooms: _, staying: __, of, ...every } = holds(env)
    let { kind } = ring
    let own = of?.(ring)
    let made = own ? undefined : kinds.get(kind)
    if (made) return made
    let stack = kind && config.stacks ? config.stacks[kind] : config
    if (!stack) throw new Error(`no stack is of kind ${kind}`)
    let { options, ...lent } = { ...every, ...own }
    made = await hired(stack, name, load, {
      ...lent,
      options: (plugin, said) => {
        let read = revealed(said, holding(env)) as Options
        return options?.(plugin, read) ?? read
      },
      report: (error, { handler }) => told(report)(error, `effect ${handler}`),
    })
    if (!own) kinds.set(kind, made)
    return made
  }
  let told = (report: Rung['report']) =>
    report ?? ((error, entry, work) => console.error(entry, error, work ?? ''))

  let work = async (
    env: Env,
    ring: Ring,
    taking: number,
    more?: Parameters<Hired['work']>[2],
  ) => {
    let { children, report, clock = system } = holds(env)
    // A room's runs share this door. Only name the call that threw the error
    // we report, not a concurrent call or one a handler already recovered from.
    let calls: WeakMap<object, string> | undefined
    try {
      let child = children.child(ring.kind, ring.name)
      let door: typeof child = {
        fetch: async (request, init) => {
          try {
            // A busy or restarting object refuses calls it never ran, so they
            // are sent again: one lost claim would end the room's work.
            return await retried(
              () => {
                init?.signal?.throwIfAborted()
                return child.fetch(request.clone() as Request, init)
              },
              true,
              repeatable(request) ? cutOff : untouched,
              jittered(clock),
            )
          } catch (error) {
            if (error && typeof error == 'object') {
              calls ??= new WeakMap()
              calls.set(
                error,
                `${request.method} ${new URL(request.url).pathname}`,
              )
            }
            throw error
          }
        },
      }
      await within(
        clock,
        taking,
        async (signal) =>
          await (await composed(env, ring)).work(door, signal, more),
      )
    } catch (error) {
      let operation = error && typeof error == 'object'
        ? calls?.get(error)
        : undefined
      await told(report)(error, `work ${name}`, {
        kind: ring.kind,
        store: ring.name,
        ...operation ? { operation } : {},
      })
    }
  }
  // Settled once the room heard, never once it has worked. A room heard twice
  // does the work once, so a ring its reset or crowded object lost is sent
  // again. A kill for its limits is reported first, or the resend would hide it.
  let enter = async (env: Env, rooms: Namespace, ring: Placed) => {
    let { kind, name: store, n } = ring
    let { clock = system, report } = holds(env)
    let answer = await retried(
      async () => {
        try {
          return await stubOf(
            rooms,
            `${n} ${kind} ${store}${
              ring.about?.branch == null ? '' : ` @${ring.about.branch}`
            }`,
          ).fetch(
            new Request('https://room/ring', {
              method: 'POST',
              body: JSON.stringify(ring),
            }),
          )
        } catch (error) {
          if (killed(error) || starved(error) || stalled(error)) {
            await told(report)(error, `ring ${name}`)
          }
          throw error
        }
      },
      true,
      unserved,
      jittered(clock),
    )
    await answer.body?.cancel()
    if (!answer.ok) throw new Error(`a room answered a ring ${answer.status}`)
  }
  let Room = class {
    #ctx: State
    #env: Env
    // Set while it works: what a ring calls.
    #heard?: () => void
    constructor(ctx: State, env: Env) {
      this.#ctx = ctx
      this.#env = env
    }
    // Answered at once, never held while it works. The runtime makes an object's
    // calls at the depth of its newest event still running (./resets.ts
    // `looped`), so a ring held open would send the next run deeper than the one
    // that rang, and a chain of runs deeper with each.
    async fetch(request: Request) {
      let ring = await request.json() as Placed
      if (this.#heard) this.#heard()
      else {
        // An alarm, so the work outlives this call and a cut one is redelivered.
        await this.#ctx.storage.put('ring', ring)
        await this.#ctx.storage.setAlarm(
          (holds(this.#env).clock ?? system).now(),
        )
      }
      return new Response(null, { status: 202 })
    }
    async alarm() {
      let ring = await this.#ctx.storage.get<Placed>('ring')
      let env = this.#env, { rooms, report, staying = STAYING } = holds(env)
      if (!ring || !rooms) return
      try {
        await work(env, ring, staying, {
          hear: (heard) => this.#heard = heard,
          full: () =>
            void enter(env, rooms, { ...ring, n: ring.n + 1 })
              .catch((error) => told(report)(error, `ring ${name}`)),
        })
      } finally {
        this.#heard = undefined
      }
    }
  }
  return {
    Room,
    fetch: async (request, env, ctx) => {
      if (request.method != 'POST') return new Response(null, { status: 404 })
      let ring = await request.json() as Ring
      let { rooms } = holds(env)
      if (rooms) await enter(env, rooms, { ...ring, n: 0 })
      else ctx.waitUntil(work(env, ring, TAKING))
      return new Response(null, { status: 202 })
    },
    // Always acknowledged: the run is a row, and its store rings again.
    queue: async ({ messages }, env) => {
      await Promise.all(
        messages.map(async ({ body }) => {
          let ring = body as Ring, { rooms, report } = holds(env)
          if (!rooms) return await work(env, ring, STAYING)
          await enter(env, rooms, { ...ring, n: 0 })
            .catch((error) => told(report)(error, `ring ${name}`))
        }),
      )
    },
  }
}

// `run` under a signal that aborts once the time to take runs is over.
let within = async (
  clock: Clock,
  taking: number,
  run: (signal: AbortSignal) => Promise<unknown>,
) => {
  let over = new AbortController()
  let cancel = clock.after(taking, () => over.abort())
  try {
    await run(over.signal)
  } finally {
    cancel()
  }
}
