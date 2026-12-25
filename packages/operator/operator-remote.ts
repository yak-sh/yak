// An Operator's store as one run of its effects uses it from outside the
// object that keeps it: the same composition, over the store's door
// (./operator-worker-door.ts), each write landing under the run's claim.
import { type Claim, claimed } from '@yaks/effects'
import { remoteGraph } from '@yaks/effects/remote-graph'
import type { Assembly } from '@yaks/host/assembly'
import { type Ahead, aheadOver } from './operator-ahead-door.ts'
import { meaningOver } from './operator-meaning-door.ts'
import { marksOver } from './operator-marks-door.ts'
import {
  type Bound,
  operatorGraph,
  type OperatorStore,
} from './operator-store.ts'

/** The store `go` reaches, composed by `plan`, for the run `claim` holds. Its
 * pool is never worked: its effects only collect the code its Operator gives
 * them. A store that answers no marks is refused, since without them a reader
 * would be screened too little. */
export let operatorOver = async (
  plan: Assembly,
  go: (path: string, init?: RequestInit) => Promise<Response>,
  { claim, space, about, keep, report, ...lends }:
    & {
      claim: Claim
      space: string
      /** the run's entity, whose person's kept lists it may use */
      about?: string
      keep: (work: Promise<unknown>) => void
      /** hears a read-ahead that failed: the run goes on without it */
      report: (error: unknown) => void
    }
    & Pick<Bound, 'senders' | 'chatters' | 'chatter'>,
): Promise<OperatorStore & { ahead: Ahead }> => {
  let marks = await marksOver(go, { space, about, keep })
  if (!marks) throw new Error("the Operator's store answered no marks")
  let ahead = aheadOver(go, { vocab: plan.words.vocab, keep, report })
  let over = (vocab: Assembly['words']['vocab']) =>
    remoteGraph(go, { vocab, claim, over: ahead.over })
  return {
    ...operatorGraph(plan, {
      storage: () =>
        remoteGraph(go, { vocab: plan.words.vocab, claim }).storage,
      graph: ({ vocab }) => over(vocab),
      marks,
      // A recorded call is this run's while its claim stands, and another's
      // while that run's does.
      calls: (host) => ({
        owner: claim.token,
        gone: async (holder) => !await claimed(host.graph, holder, Date.now()),
      }),
      ...lends,
    }),
    marks,
    meaningFor: meaningOver(go),
    ahead,
  }
}
