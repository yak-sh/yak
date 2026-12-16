import type { Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import type { ReadUsage } from '@yaks/session/accounts'
import {
  type SubscriptionProvider,
  subscriptionUsing,
} from '@yaks/session/subscription'
import { adapters } from './adapters.ts'

const CLI: readonly SubscriptionProvider[] = [
  { name: 'claude', plan: 'claude' },
  { name: 'codex', plan: 'codex' },
]

/** The subscriptions an outside CLI run already on one carries on with: a
 * graded request to a session a command line runs. */
export let cliSubscription = async (
  g: Graph,
  using: Comp,
  now: number,
  readUsage: ReadUsage,
  defaultCodex?: string,
  accepts?: (account: string) => boolean,
): Promise<Awaited<ReturnType<typeof subscriptionUsing>>> => {
  let ids = CLI.map(({ name }) => identityEid('provider', [name]))
  let rows = await g.get(ids, ['provider'])
  return subscriptionUsing(
    g,
    using,
    CLI.filter(({ plan }, i) => {
      let provider = rows[i]?.provider as Comp | undefined
      return provider?.transport == 'process' &&
        adapters[String(provider.api ?? provider.name)]?.account == plan &&
        !provider.command
    }),
    now,
    readUsage,
    () => defaultCodex,
    accepts,
  )
}
