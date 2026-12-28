// Low-risk coding goes to small models on trial. A task marked `low_risk` gets
// one run on one of the offerings the {@link LOW_RISK} row routes, at the
// effort its `routes` edge names (`using.effort`), else max, asked alone
// (`using.only`): where its plan has no room the run waits and no other model
// answers it. The arms take turns by how many tasks each has had. A task already
// tried goes on as any other work does.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { line } from '@yaks/query'
import { offerings } from './routing.ts'

/** The row whose `routes` edges are the trial's arms. */
export let LOW_RISK: Eid = derivedEid('low-risk routing')

/** What a trial run asks, and the write that keeps its task on that model. */
export type Trial = { using: Comp; mark: Bundle }

/** The trial run `task` gets now, or nothing: the task is not marked, has had
 * its run, or no arm is open. */
export let cheaply = async (
  g: Graph,
  task: Eid,
  now: number,
): Promise<Trial | undefined> => {
  if (!g.vocab.comp('low_risk') || !g.vocab.comp('bakeoff')) return
  let [row] = await g.get([task], ['low_risk'])
  let mark = row?.low_risk as Comp | undefined
  if (!mark) return
  let tried = await g.read(line`.bakeoff.task=${task}&.limit=1`)
  if (tried.length) return
  let arms = (await offerings(g, LOW_RISK))
    .filter((a) => !a.from || Date.parse(a.from) <= now)
  if (!arms.length) return
  let arm = arms.find((a) => a.model == mark.model)
  if (!arm) {
    let had = new Map<string, number>()
    for (let b of await g.read(line`.low_risk.model&.fields=low_risk.model`)) {
      let model = String((b.low_risk as Comp).model ?? '')
      had.set(model, (had.get(model) ?? 0) + 1)
    }
    arm = arms.toSorted((a, b) =>
      (had.get(a.model) ?? 0) - (had.get(b.model) ?? 0)
    )[0]
  }
  let { provider, model, effort = 'max' } = arm
  return {
    using: { provider, model, effort, only: true },
    mark: { entity: { eid: task }, low_risk: { model, provider } },
  }
}
