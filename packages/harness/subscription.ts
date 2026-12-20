import type { Comp, Graph } from '@yaks/graph'
import type { Model } from '@yaks/model'
import type { ReadUsage } from '@yaks/session/accounts'
import { subscriptionUsing as select } from '@yaks/session/subscription'

/** Route on the account-bound transports the native host lends. */
export let subscriptionUsing = (
  g: Graph,
  using: Comp,
  models: Readonly<Record<string, Model>>,
  now: number,
  readUsage?: ReadUsage,
  login?: (runner: string) => string | undefined,
  continuing = false,
): Promise<{ using?: Comp; home?: string; spent?: string }> =>
  select(
    g,
    using,
    Object.entries(models).flatMap(([name, model]) =>
      model.subscription ? [{ name, plan: model.subscription.plan }] : []
    ),
    now,
    readUsage,
    login,
    undefined,
    continuing,
  )
