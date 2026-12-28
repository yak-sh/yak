// A Worker made from a config: the plugins it names, each contributing a
// `./worker` facet, composed into the module's default export and the
// classes the runtime constructs by name. Exported as `@yaks/workerd/compose`
// as well, which imports nothing of @yaks/api but its route matching: a
// Worker's entry evaluates this module on every cold start.
//
// A Worker resolves no module at run time, so the facets arrive already
// imported, by plugin (gen.ts writes that module from the config). Each facet
// is small and eager; what it answers with loads on its first call, so a cold
// isolate evaluates only the code of whatever woke it.
//
// Bindings arrive with each call rather than at import, so every factory is
// handed the Worker's env, and a plugin's options are read from it the way a
// host reads them (@yaks/host/config `revealed`): `{"binding": "AI"}` is the
// binding, `{"secret": "KEY"}` the secret. What is built from one env is kept
// for as long as that env object is.
import { answering, type Passing } from '@yaks/api/routed'
import { lazy } from '@yaks/fp'
import {
  type Config,
  given,
  holding,
  type Options,
  revealed,
  used,
} from '@yaks/host/config'
import {
  type AlarmLoadFailure,
  type Before,
  deferred,
  type Made,
} from './deferred.ts'
import { HELD, heldError } from './held.ts'
import type { Context, Env } from './worker.ts'

/** The boundary every invocation enters: the Worker's own handlers, and each
 * call of a class whose calls are {@link Deferred.entered}, given the state or
 * context the runtime made it with, so a Durable Object's boundary can ask
 * whether the runtime moved it. It runs `run` and answers what it answers; a
 * tracker reports what escapes it. */
export type Entry = <T>(
  env: Env,
  name: string,
  run: () => Promise<T>,
  request?: Request,
  state?: unknown,
) => Promise<T>

/** A class the runtime constructs by its name (a Durable Object, an
 * entrypoint), made at once and loaded on its first call. */
export type Deferred = {
  /** the runtime's class it extends: `DurableObject` or `WorkerEntrypoint`
   * from `cloudflare:workers`, or `Object` for one called only by `fetch`
   * and the runtime's own callbacks */
  base: abstract new (...args: never[]) => object
  /** the methods it answers; each is the loaded object's own */
  methods: readonly string[]
  /** what makes the object, from the runtime's arguments: its state or
   * context, and the env */
  load: () => Promise<Made>
  /** whether each call enters {@link Entry} as `<Name> <method>` */
  entered?: boolean
  before?: Before
  /** reports a cold alarm that had to be scheduled again */
  alarmLoadFailure?: AlarmLoadFailure
}

/** A route a plugin adds to a Worker, which may pass (@yaks/api/routed). */
export type WorkerRoute = Passing

/** What a plugin puts around the routes from its own on: it is handed each
 * request and `next`, which asks those routes, and answers what it decides.
 * A wrap may hand `next` another request, or answer without asking it. */
export type Wrap = (
  request: Request,
  next: (request: Request) => Promise<Response>,
) => Promise<Response>

/** A handler of the Worker's default export other than `fetch`: one letter
 * Email Routing handed it, or one batch a queue delivered. */
export type Handling = (given: never, ctx: Context) => Promise<void>

/** What a held Worker still does. It answers requests with `fetch` alone and
 * refuses every letter, queue batch and call of its classes, so none of its
 * routes, objects or effects run. An object's alarm is put off rather than
 * refused, since the runtime drops an alarm that keeps failing. */
export type Held = {
  fetch: (request: Request) => Promise<Response>
  /** the calls of its classes still let through, by class and method */
  admits?: (name: string, method: string) => boolean
}

/** `<plugin>/worker` — what a plugin adds to a Worker. Every field is
 * optional. A factory is given the plugin's options, read from the env, and
 * the env itself, for code that is not yet given its bindings as options. */
export type WorkerFacet = {
  /** the classes it defines, by the name wrangler.toml binds */
  classes?: Record<string, Deferred>
  /** the paths it answers. The router asks each plugin in the config's
   * order, and a request takes the first route that matches it and answers. */
  routes?: (options: Options, env: Env) => WorkerRoute[]
  /** what it puts around its own routes and every later plugin's */
  wrap?: (options: Options, env: Env) => Wrap
  /** the letters handed to the Worker; at most one plugin answers them */
  email?: (options: Options, env: Env) => Handling
  /** the batches a queue delivers; at most one plugin answers them */
  queue?: (options: Options, env: Env) => Handling
  /** the boundary every invocation enters; at most one plugin gives it */
  entry?: () => Promise<Entry>
  /** whether this env holds the Worker, and what it still answers; at most
   * one plugin says */
  hold?: (options: Options, env: Env) => Held | undefined
}

/** A Worker module: its default export, and its classes by name. */
export type Composed = {
  default: {
    fetch: (request: Request, env: Env, ctx?: Context) => Promise<Response>
    email?: (message: unknown, env: Env, ctx: Context) => Promise<void>
    queue?: (batch: unknown, env: Env, ctx: Context) => Promise<void>
  }
  classes: Record<string, new (...args: unknown[]) => object>
}

// How long a held object's alarm is put off each time it rings.
let PUT_OFF = 60_000
let putOff = (state: unknown) =>
  (state as { storage: { setAlarm(at: number): Promise<void> } }).storage
    .setAlarm(Date.now() + PUT_OFF)

// Memoized per env object, retried after a failure.
let per = <T>(make: (env: Env) => T) => {
  let held = new WeakMap<Env, T>()
  return (env: Env) => {
    if (!held.has(env)) held.set(env, make(env))
    return held.get(env)!
  }
}

// The one facet field at most one plugin may give.
let single = <K extends keyof WorkerFacet>(
  named: [string, WorkerFacet][],
  key: K,
): [string, NonNullable<WorkerFacet[K]>] | undefined => {
  let giving = named.filter(([, f]) => f[key])
  if (giving.length > 1) {
    throw new Error(
      `${giving.map(([p]) => p).join(' and ')} both give a Worker its ${key}`,
    )
  }
  let [one] = giving
  return one && [one[0], one[1][key]!]
}

/**
 * The Worker `config` names, from each plugin's `./worker` facet in `facets`.
 *
 * ```ts
 * import { compose } from '@yaks/workerd'
 * import { equal } from '@yaks/testing'
 *
 * let yak = compose({ plugins: ['hello'] }, {
 *   hello: {
 *     routes: () => [{
 *       method: 'GET',
 *       path: '/',
 *       handle: () => new Response('hello'),
 *     }],
 *   },
 * })
 * let res = await yak.default.fetch(new Request('https://x.test/'), {})
 * equal(await res.text(), 'hello')
 * ```
 */
export let compose = (
  config: Config,
  facets: Record<string, WorkerFacet>,
): Composed => {
  let plugs = config.plugins ?? []
  let named = plugs.map((plug): [string, WorkerFacet] => {
    let facet = facets[used(plug)]
    if (!facet) throw new Error(`no ./worker facet for ${used(plug)}`)
    return [used(plug), facet]
  })
  let options = (plugin: string, env: Env) =>
    revealed(
      given(plugs.find((p) => used(p) == plugin)!),
      holding(env),
    ) as Options

  let giving = single(named, 'entry')
  let entering = giving && lazy(giving[1])
  let entry: Entry = async (env, name, run, request, state) => {
    if (!entering) return await run()
    let enter = await entering()
    return await enter(env, name, run, request, state)
  }

  let stopping = single(named, 'hold')
  let hold = stopping &&
    per((env) => stopping[1](options(stopping[0], env), env))
  let before = (name: string, own?: Before): Before | undefined =>
    hold
      ? (args, method, given, next) => {
        let held = hold(args[1] as Env)
        if (!held || held.admits?.(name, method)) {
          return own?.(args, method, given, next)
        }
        if (method == 'alarm') return putOff(args[0])
        return method == 'fetch'
          ? Promise.resolve(new Response(HELD, { status: 503 }))
          : Promise.reject(heldError())
      }
      : own

  let classes: Composed['classes'] = {}
  for (let [plugin, facet] of named) {
    for (let [name, c] of Object.entries(facet.classes ?? {})) {
      if (classes[name]) throw new Error(`${plugin} defines ${name} again`)
      classes[name] = deferred(
        c.base,
        c.load,
        c.methods,
        c.entered
          ? (args, method, call, given) =>
            entry(
              args[1] as Env,
              `${name} ${method}`,
              call,
              given.find((g): g is Request => g instanceof Request),
              args[0],
            )
          : undefined,
        before(name, c.before),
        c.alarmLoadFailure,
      )
    }
  }

  // Each plugin's routes and wrap, from the last plugin's to the first, so
  // that a request asks the plugins in the config's order and a wrap is
  // around its own routes and every later plugin's.
  let answer = per((env) =>
    named.reduceRight<(request: Request) => Promise<Response>>(
      (next, [plugin, f]) => {
        let routes = f.routes?.(options(plugin, env), env) ?? []
        let ask = async (request: Request) =>
          await answering(routes, request) ?? await next(request)
        let wrap = f.wrap?.(options(plugin, env), env)
        return wrap ? (request) => wrap(request, ask) : ask
      },
      () => Promise.resolve(new Response('Not found', { status: 404 })),
    )
  )
  let fetch = (request: Request, env: Env) =>
    entry(
      env,
      'gateway fetch',
      () => (hold?.(env)?.fetch ?? answer(env))(request),
      request,
    )

  let handling = (key: 'email' | 'queue') => {
    let one = single(named, key)
    if (!one) return undefined
    let [plugin, make] = one
    let made = per((env) => make(options(plugin, env), env))
    // Thrown, so the sender or the queue offers it again later.
    return (given: unknown, env: Env, ctx: Context) =>
      hold?.(env)
        ? Promise.reject(new Error(HELD))
        : entry(env, `gateway ${key}`, () => made(env)(given as never, ctx))
  }
  let email = handling('email'), queue = handling('queue')

  return {
    default: { fetch, ...email && { email }, ...queue && { queue } },
    classes,
  }
}
