// The machine this Worker's stacks run on: @yaks/durable-object, which lends the
// kernel its child stacks (@yaks/host/children) as objects of the STORE
// namespace. Where those objects stand is said here and nowhere else.
import type { Children } from '@yaks/host/children'
import { type Config, configured, holding } from '@yaks/host/config'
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
    },
  }],
}

let lent = new WeakMap<Namespace, Children>()

/** The child stacks in a namespace: one loan each, since what an isolate
 * remembers of its children is kept by the loan. */
export let childrenOf = (STORE: Namespace): Children => {
  let held = lent.get(STORE)
  if (!held) {
    let [[plugin, options]] = configured(machine, holding({ STORE }))
    held = lending([[durable, options, plugin]], {}, 'children')![
      'durable-object'
    ]
    lent.set(STORE, held)
  }
  return held
}

/** An env whose STORE is the loan, required where the env's own is. */
export type LentStore<E extends { STORE?: Namespace }> =
  & Omit<E, 'STORE'>
  & (E extends { STORE: Namespace } ? { STORE: Children }
    : { STORE?: Children })

/** A Worker's env as the packages' Git storage takes it, its children lent. */
export let lentStore = <E extends { STORE?: Namespace }>(
  env: E,
): LentStore<E> =>
  ({
    ...env,
    STORE: env.STORE && childrenOf(env.STORE),
  }) as unknown as LentStore<E>
