// Starting a store ahead of the call that needs it, past the answer to the
// request that foresaw it. A failure is reported and never met.
import type { Children } from '@yaks/host/children'
import type { Clock } from '@yaks/fp'
import {
  background,
  type Bindings,
  defect,
  within,
} from '@yaks/workerd/defects'
import { ahead, storeOf, WARM } from './door.ts'
import { KERNEL, wakeStore } from './store-waking.ts'

/** What a host lends a start: its child stacks, and where a failure is
 * reported. One with no children starts nothing. */
export type Starter = Bindings & { STORE?: Children; CLOCK?: Clock }

/** Boot the store `store` names (`WAKE`) for a page's scripts, whose
 * first `/api/` call would otherwise wait out its whole start and boot
 * (T-149697, T-150366), unless this isolate woke it in the last ten seconds.
 * `whole` starts the full Store rather than a page's listing reader. */
export let wake = (
  env: Starter,
  store: string,
  retain: (work: Promise<void>) => void = background,
  { whole = false }: { whole?: boolean } = {},
): void => {
  let children = env.STORE
  if (!children) return
  let tags = { request: 'store wake', store }
  retain(
    within(
      env,
      tags,
      () =>
        wakeStore(
          children,
          store,
          (error) => defect(error, tags),
          env.CLOCK?.now(),
          env.CLOCK,
          { whole },
        ),
    ),
  )
}

/** Start the object a birth names (`WARM`) for its first write
 * (T-143307). Its store holds nothing yet, and the start reads nothing, so one
 * nobody follows up keeps nothing. */
export let start = (
  env: Starter,
  store: string,
  retain?: (work: Promise<void>) => void,
): void => {
  let children = env.STORE
  if (!children) return
  ahead(
    () => storeOf(children, store)(WARM, {}, KERNEL),
    { request: 'store warm', store },
    retain,
  )
}
