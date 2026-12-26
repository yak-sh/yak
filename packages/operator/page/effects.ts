// Takes in what a person sent on their own host's conversation page
// (../box-conversation.ts), and carries out what they approved
// (../box-approvals.ts). Whoever runs that host's sessions (@yaks/harness)
// answers the words, as any session.
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import type { PageOptions } from '../page-options.ts'

export let effects = (host: Host, options: PageOptions = {}): Handlers => {
  let kept = async () => {
    let { boxSpace, boxStore } = await import('../box-conversation.ts')
    let space = boxSpace(host.config.person ?? '')
    return { space, store: boxStore(host, space) }
  }
  return {
    operator_arrive: async (event, _tx, _write, attempt) =>
      await (await import('../box-conversation.ts')).takeIn(
        host,
        options,
        event.entity.eid,
        attempt,
      ),
    // Answered from the person's Updates, or anywhere else a decision is.
    operator_approval_answer: async (event) => {
      let [{ answered }, { boxApprovals }, { store }] = await Promise.all([
        import('../operator-approval-answer.ts'),
        import('../box-approvals.ts'),
        kept(),
      ])
      await answered(
        store,
        boxApprovals(host, store, () => Promise.resolve(null)),
        event.entity.eid,
      )
    },
    operator_approval_outcome: async (event) => {
      let [{ outcomeTold }, { space, store }] = await Promise.all([
        import('../box-approvals.ts'),
        kept(),
      ])
      await outcomeTold(store, space, event.entity.eid)
    },
  }
}
