// The button that leaves for the payment provider's page: it writes a `leave`,
// whose answer says where to go. The connections page's upgrade and a space's
// payment pages press it alike.
import type { Client } from '@yaks/client'
import { mint } from '@yaks/graph'
import { actionFailure, tell } from '@yaks/dashboard/page-feedback'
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

/** A page's buttons that leave for the provider, pressed one at a time: `go`
 * follows the page the door answers, and a button that could not leave says
 * why beside itself, `lost` where nothing did. `opening` while one is. */
export let leavePress = (
  graph: Pick<Client, 'mutate'>,
  space: string,
  go: (url: string) => void,
  lost: string,
): {
  opening: () => boolean
  press: (b: HTMLButtonElement) => Promise<void>
} => {
  let opening = false
  let press = async (button: HTMLButtonElement) => {
    if (opening) return
    opening = true
    let scope = button.closest<HTMLElement>('[data-action-feedback]')
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    tell(scope, '')
    try {
      let to = await leaveTo(graph, space, button)
      if (to) return go(to)
      tell(scope, lost, true)
    } catch (error) {
      tell(scope, actionFailure(error, lost), true)
    }
    button.disabled = false
    button.removeAttribute('aria-busy')
    opening = false
  }
  return { opening: () => opening, press }
}
