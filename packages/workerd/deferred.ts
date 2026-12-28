// A class the runtime constructs at once whose object is made on its first
// call, from a module loaded then. A module is evaluated when it is first
// imported, so an isolate that wakes one Durable Object evaluates that
// object's code and not the router's, and one that answers a page none of
// the object's own.

import { lazy } from '@yaks/fp'

/** What makes the object a deferred class answers through, from the
 * arguments the runtime constructed the class with (its state or context,
 * and its bindings). A class is one: `(...args) => new C(...args)`. */
export type Made = (...args: never[]) => object

/** How each call is run: around the deferred object's own answer, given the
 * constructor's arguments, the method's name and its arguments. */
export type Around = (
  args: unknown[],
  method: string,
  call: () => Promise<unknown>,
  given: unknown[],
) => Promise<unknown>

/** A call supplied by the runtime boundary before loading the application. */
export type Before = (
  args: unknown[],
  method: string,
  given: unknown[],
  next: () => Promise<unknown>,
) => Promise<unknown> | undefined

/** Where a host reports an alarm it rescheduled because its object did not load. */
export type AlarmLoadFailure = (
  error: unknown,
  args: unknown[],
) => void | Promise<void>

type Answering = Record<string, (...args: unknown[]) => unknown>

type AlarmState = { storage?: { setAlarm?: (at: number) => Promise<void> } }
type AlarmDelivery = { retryCount?: number }

// Cloudflare gives up after six retries. Preserve its usual retries and error
// reporting, then set a new alarm if the object still cannot load. This runs
// outside the failing module; it cannot rescue an entry that itself fails to
// load. A running object's own alarm handler still manages its own failures.
let deferAlarm = async (
  args: unknown[],
  delivery: AlarmDelivery | undefined,
  error: unknown,
  report?: AlarmLoadFailure,
) => {
  let storage = (args[0] as AlarmState | undefined)?.storage
  if (delivery?.retryCount !== 6 || !storage?.setAlarm) throw error
  await storage.setAlarm(Date.now() + 60_000)
  try {
    await report?.(error, args)
  } catch (reporting) {
    console.error('yak alarm object load report failed', reporting)
  }
  console.error(
    'yak alarm: object did not load; trying again in a minute',
    error,
  )
}

/** `Base` with `methods`, each of which loads what `load` gives, makes one
 * object with it from the constructor's arguments, and answers through it.
 * A load that fails is tried again by the next call, and so is a factory
 * that throws. `around`, when given, runs each call. */
export let deferred = (
  Base: abstract new (...args: never[]) => object,
  load: () => Promise<Made>,
  methods: readonly string[],
  around?: Around,
  before?: Before,
  alarmLoadFailure?: AlarmLoadFailure,
): new (...args: unknown[]) => object => {
  let loaded = lazy(load)
  let args = new WeakMap<object, unknown[]>()
  let made = new WeakMap<object, Promise<Answering>>()
  let Lazy = class extends (Base as new (...args: unknown[]) => object) {
    constructor(...given: unknown[]) {
      super(...given)
      args.set(this, given)
    }
  }
  let object = (self: object) => {
    let held = made.get(self)
    if (!held) {
      held = loaded().then((make) =>
        (make as (...a: unknown[]) => object)(...args.get(self)!) as Answering
      )
      held.catch(() => made.delete(self))
      made.set(self, held)
    }
    return held
  }
  for (let method of methods) {
    // Writable and configurable, as a class's own methods are.
    Object.defineProperty(Lazy.prototype, method, {
      configurable: true,
      writable: true,
      value(this: object, ...given: unknown[]) {
        let next = () =>
          object(this).then(
            (o) => o[method](...given),
            method == 'alarm'
              ? (error) =>
                deferAlarm(
                  args.get(this)!,
                  given[0] as AlarmDelivery | undefined,
                  error,
                  alarmLoadFailure,
                )
              : undefined,
          )
        let call = () =>
          before?.(args.get(this)!, method, given, next) ?? next()
        return around ? around(args.get(this)!, method, call, given) : call()
      },
    })
  }
  return Lazy
}
