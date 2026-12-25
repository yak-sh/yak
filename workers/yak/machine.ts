// The machine this Worker's stacks run on: @yaks/durable-object, which lends the
// kernel its child stacks (@yaks/host/children) as objects of the STORE
// namespace, and a space's as an object of BUILDER's. Where those objects stand
// is said here and nowhere else.
import type { ChildDoor, Children } from '@yaks/host/children'
import { type Config, configured, holding, overlaid } from '@yaks/host/config'
import { lending } from '@yaks/host/lending'
import type { Namespace } from '@yaks/durable-object/door'
import * as durable from '@yaks/durable-object/graph'
import { PLATFORM_STORE } from '@yaks/platform/names'

/** The object that holds the platform directory, placed near Chicago. An
 * object never moves, so a new name here needs its data copied first. */
export let PLATFORM_OBJECT = 'yak/platform/ord'

/** Place new objects in eastern North America, beside the callers that
 * create them. A placed object keeps its location (T-149707). */
export let STORES_AT = 'enam'

export let machine: Config = {
  plugins: [{
    use: '@yaks/durable-object',
    facets: ['graph'],
    with: {
      binding: { binding: 'STORE' },
      at: STORES_AT,
      objects: { [PLATFORM_STORE]: PLATFORM_OBJECT },
      kinds: { space: { binding: { binding: 'BUILDER' } } },
    },
  }],
}

let lend = (held: { STORE?: Namespace; BUILDER?: Namespace }): Children => {
  let [[plugin, options]] = configured(machine, holding(held))
  return lending([[durable, options, plugin]], {}, 'children')![
    'durable-object'
  ]
}

let lent = new WeakMap<Namespace, Children>()

/** The child stacks in a namespace: one loan each, since what an isolate
 * remembers of its children is kept by the loan. An env with no namespace,
 * as a part run alone has, gets a loan that fails when a child is asked. */
export let childrenOf = (STORE: Namespace): Children => {
  if (!STORE) return lend({})
  let held = lent.get(STORE)
  if (!held) lent.set(STORE, held = lend({ STORE }))
  return held
}

/** The stores and the spaces' stacks alike, each kind in its namespace. */
export let stacksOf = (
  env: { STORE: Namespace; BUILDER: Namespace },
): Children => lend(env)

/** A space's stack (config.ts `operatorConfig`), named by the space's eid,
 * which never moves. */
export let spaceOf = (env: { BUILDER: Namespace }, eid: string): ChildDoor =>
  lend(env).child('space', eid)

/** An env whose STORE is the loan, required where the env's own is. */
export type LentStore<E extends { STORE?: Namespace }> =
  & Omit<E, 'STORE'>
  & (E extends { STORE: Namespace } ? { STORE: Children }
    : { STORE?: Children })

/** A Worker's env as the packages' Git storage takes it, its children lent.
 * It is laid over the env, never copied from it: an env may inherit its
 * bindings (identity.ts), and a copy keeps only its own. */
export let lentStore = <E extends { STORE?: Namespace }>(
  env: E,
): LentStore<E> => {
  let STORE = env.STORE && childrenOf(env.STORE)
  return overlaid(env, () => ({ STORE })) as unknown as LentStore<E>
}
