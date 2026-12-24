// A resume takes its task back. A session that failed or was stopped lets go of
// its claim, so input that starts it again claims the task it was started for,
// in the same write: a spawn arriving later finds it held. A task another
// session holds by then stays with that session, and the resumed one is told
// so with its next request (./task-session.ts `taskContext`).
import { after } from '@yaks/fp'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { line } from '@yaks/query'
import { settled, statusComps, statusOf } from '@yaks/task'
import type { Vocab } from '@yaks/vocab'
import { CLAIM, SESSION } from './comp.ts'
import { kindOf } from './state.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The session an explicit input starts again. News, a delivery and a line read
// from a harness's file are not somebody resuming it.
let resumed = (b: Bundle): Eid[] => {
  let session = comp(b, 'entry')?.session
  return typeof session == 'string' && !b.lines && !b.notice && !b.delivery &&
      !b.intake && kindOf(b) == 'input'
    ? [session]
    : []
}

export let reclaiming = hook(['entry'], (bundles, tx, _, ctx) => {
  let vocab = (ctx?.graph as { vocab?: Vocab } | undefined)?.vocab
  if (
    !vocab?.prop(SESSION, 'task') || !vocab.comp('task') ||
    !vocab.comp(CLAIM) || !vocab.comp('native')
  ) return bundles
  // A session this batch creates is claimed for by whoever starts it.
  let opened = new Set(
    bundles.filter((b) => b[SESSION]).map((b) => b.entity.eid),
  )
  let ids = [...new Set(bundles.flatMap(resumed))]
    .filter((eid) => !opened.has(eid))
  if (!ids.length) return bundles
  return after(
    tx.read(
      line`.entity.eid=${ids}&.native&.session.task&.fields=session.task,session.operator,session.standing`,
    ),
    (rows) => {
      let decided = new Set(
        bundles.filter((b) => CLAIM in b).map((b) => b.entity.eid),
      )
      let wants = new Map<Eid, Eid>()
      for (let row of rows) {
        let s = comp(row, SESSION)
        let task = s?.task
        if (typeof task != 'string' || s?.operator || s?.standing) continue
        if (!decided.has(task)) wants.set(task, row.entity.eid)
      }
      if (!wants.size) return bundles
      let names = [...statusComps(vocab), CLAIM, 'blocked']
        .filter((name) => vocab.comp(name))
      return after(
        tx.get([...wants.keys()], [...new Set(names)]),
        (tasks) => [
          ...bundles,
          ...tasks.filter((t) =>
            t?.task && !t[CLAIM] && !t.blocked && !settled(statusOf(vocab, t))
          ).map((t): Bundle => ({
            entity: { eid: t.entity.eid },
            [CLAIM]: { session: wants.get(t.entity.eid) },
          })),
        ],
      )
    },
  )
})
