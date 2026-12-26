// Approvals on a host of a person's own: the act runs by the host's own tool
// runner, as the person who approved it, for the session that asked, and that
// person's conversation is told what came of it.
import type { Bundle, Comp } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import type { Host } from '@yaks/host'
import { CallError } from '@yaks/tools/errors'
import { answerOf, faultOf, toolEid } from '@yaks/tools/result'
import { approvals, type Approve } from './operator-approval-answer.ts'
import type { Approval } from './operator-approval-card.ts'
import { decisionWords } from './operator-decisions.ts'
import { receive } from './operator-receive.ts'
import type { Operator } from './operator-runtime.ts'
import type { OperatorStore } from './operator-store.ts'

/** How the host's person answers an approval. Everyone it lets answer is an
 * owner there: the page is that one person's. */
export let boxApprovals = (
  host: Pick<Host, 'runner' | 'text'>,
  store: OperatorStore,
  named: (person: string) => Promise<string | null>,
): Approve =>
  approvals(
    store,
    async (a: Approval, { who }) => {
      let id = mint()
      await host.runner.ensure([a.tool])
      let landed = await host.runner.call({
        entity: { eid: id },
        call: { to: toolEid(a.tool), args: a.args },
        $actor: { by: who ?? a.person, via: a.session },
      })
      let fault = faultOf(landed, id)
      if (fault) {
        let said = (fault.content as Comp | undefined)?.body
        throw new CallError('tool', String(said ?? `${a.tool} failed.`))
      }
      return await host.text?.(answerOf(landed, id)) ?? 'Done.'
    },
    () => Promise.resolve('owner'),
    async (person) => await named(person) ?? 'someone',
    () => undefined,
  )

/** What a press on a card needs here. */
export let boxPress = (
  ...given: Parameters<typeof boxApprovals>
): Pick<Operator, 'approve' | 'confirmContact'> => ({
  approve: boxApprovals(...given),
  confirmContact: () =>
    Promise.reject(
      new CallError('tool', 'This server sends no texts to confirm a number.'),
    ),
})

/** Gives the conversation that asked an approval what came of it. */
export let outcomeTold = async (
  store: OperatorStore,
  space: string,
  approval: string,
): Promise<void> => {
  let [row] = await store.g.get([approval]) as (Bundle | undefined)[]
  let { person, outcome } = (row?.operator_approval ?? {}) as Comp
  if (!outcome) return
  await receive(
    store,
    { space, person: String(person), channel: 'decision', about: approval },
    String(outcome),
    { id: decisionWords(approval) },
  )
}
