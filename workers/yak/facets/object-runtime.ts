import { DurableObject } from 'cloudflare:workers'
import type { Deferred } from '@yaks/workerd'
import type { Env } from '../env.ts'
import { dispatchThrough } from '@yaks/serving/app-outbound'
import type { Caller } from '@yaks/egress'

export let openFiles = () => caches.open('Files')
export let filed = (env: Env): Env => ({
  ...env,
  ...env.FILES ? { FILE_CACHE: openFiles } : {},
  ...env.APP_DISPATCH
    ? { DISPATCH: dispatchThrough<Caller>(env.APP_DISPATCH) }
    : {},
})
// A Worker's isolates multiply with its traffic, so they share the colo's
// marks of what the platform store took (@yaks/directory/used). An object is
// one instance and holds its own.
let openUses = () => caches.open('Uses')
let openOperators = () => caches.open('Operators')
// The colo's last answers to app reads anybody may make (@yaks/store/door
// `keptKey`), which stand in for a store the runtime has stopped running.
export let openKept = () => caches.open('Kept answers')
export let shelved = (env: Env): Env => ({
  ...filed(env),
  USE_CACHE: openUses,
  OPERATOR_CACHE: openOperators,
  KEPT_ANSWERS: openKept,
})

export let instrumented = async <C>(load: Promise<C>) =>
  (await import('../defects-runtime.ts')).instrument(await load)

// The normal tracker boundary is inside the class that failed to load.
export let alarmLoadFailure: NonNullable<Deferred['alarmLoadFailure']> = async (
  error,
  [state, env],
) => {
  let { entry } = await import('../defects-runtime.ts')
  let { defect } = await import('@yaks/workerd/defects')
  let request = 'load Store for alarm'
  await entry(
    env as Env,
    request,
    () =>
      Promise.resolve(defect(error, {
        request,
      })),
    undefined,
    state,
  )
}

// A class's object, made the way the runtime constructs it.
type Class = new (...args: never[]) => object
export let made = (C: Class, prepare = filed) => (ctx: never, env: Env) =>
  new C(ctx, prepare(env) as never)

// @yaks/durable-object `Durable`'s own, which every object on it answers.
export let DURABLE = [
  'fetch',
  'alarm',
  'webSocketMessage',
  'webSocketClose',
  'webSocketError',
  'specify',
  'open',
  'accept',
  'enter',
  'billed',
  'turn',
] as const

// An entrypoint or object whose every call enters the tracker's boundary as
// `<Name> <method>`, answered by what `make` returns from its context and env.
export let entered = (
  base: Deferred['base'],
  methods: readonly string[],
  make: (ctx: never, env: Env) => object | Promise<object>,
): Deferred => ({
  base,
  methods,
  entered: true,
  load: () =>
    Promise.resolve((ctx: never, env: never) =>
      make(ctx, base == DurableObject ? filed(env) : shelved(env))
    ),
})
