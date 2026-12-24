// The operator is told once of each week about to reset unused, by the same
// judgement that routes and starts work (@yaks/model/route `burning`).
import type { Comp, Eid, Graph } from '@yaks/graph'
import { guarded } from '@yaks/graph/guard'
import { identityEid } from '@yaks/graph/identity'
import { operatorOf } from '@yaks/session'
import { burns } from '@yaks/session/subscription'
import { losing, READY, ready } from '@yaks/spawn/fill'
import { login } from './now.ts'

/** Knock the operator of the ready board's project about each account whose
 * week is about to reset well under pace. Nothing where the graph keeps no
 * such board. */
export let flagUnused = async (g: Graph, now: number): Promise<void> => {
  if (!['knock', 'board', 'filed'].every((c) => g.vocab.comp(c))) return
  let [board] = await g.get([READY], ['filed'])
  let project = (board?.filed as Comp | undefined)?.project as Eid | undefined
  if (!project) return
  let weeks = (await burns(g, now, undefined, login)).filter((b) => !b.reset)
  if (!weeks.length) return
  let ids = weeks.map((b) =>
    identityEid('unused_week_knock', [b.account, b.ends.slice(0, 10)])
  )
  let told = new Set(
    (await g.get(ids, ['knock'])).filter((b) => b?.knock)
      .map((b) => b.entity.eid),
  )
  if (ids.every((id) => told.has(id))) return
  let target = await operatorOf(g, project) ?? project
  let queued = (await ready(g))?.length ?? 0
  for (let [i, b] of weeks.entries()) {
    if (told.has(ids[i])) continue
    await guarded(g, [{
      entity: { eid: ids[i] },
      $was: { knock: { target: null } },
      knock: { target, about: b.account },
      doc: {
        body: `${losing(b, now)}. New runs go to it first, and queued work ` +
          `starts on it by itself while its five hours and the machine have ` +
          `room: ${queued} tasks are ready. ` +
          '`yak spend show --plans` shows every account.',
      },
    }], { trusted: true })
  }
}
