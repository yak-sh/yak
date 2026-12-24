// The button that leaves for the payment provider's page: it writes a `leave`,
// whose answer says where to go. The connections page's upgrade and a space's
// payment pages press it alike.
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import leaveJson from './vocab/leave.vocab.json' with { type: 'json' }

export let leaveWords: VocabDoc = leaveJson as VocabDoc

/** A button that leaves for the provider's page: a plan bought, its billing
 * managed, or a seller's account opened or connected. */
export type Door = 'checkout' | 'portal' | 'start' | 'link'

/** Where the provider's page a button leaves for is, as `space`'s owner
 * writes its `leave` through `graph`: the button says its `door`, and the
 * plan it buys in `plan` and `per`. Undefined where nothing said. */
export let leaveTo = async (
  graph: Pick<Client, 'mutate'>,
  space: string,
  button: HTMLElement,
): Promise<string | undefined> => {
  let { door, plan, per } = button.dataset
  let [answer] = await graph.mutate([{
    entity: { eid: mint() },
    leave: { space, door: door as Door, ...plan ? { tier: plan, per } : {} },
  }], { optimistic: false })
  return (answer?.leave as { url?: string } | undefined)?.url
}
