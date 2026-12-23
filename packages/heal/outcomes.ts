// Observe fixer outcomes from the transcript and associate only commits
// landed through that session on this bug's task. Nothing here closes a bug.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { and, eq, fields, or } from '@yaks/query'
import { attemptEid } from '@yaks/tracker'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let sha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

let outcome = (fixer: Bundle) => {
  let status = comp(fixer, 'session')?.status
  let code = comp(fixer, 'exit')?.code
  if (status == 'failed' || typeof code == 'number' && code != 0) {
    return 'failed'
  }
  if (status == 'stopped' || fixer.stop) return 'stopped'
  if (status == 'settled' || fixer.exit || comp(fixer, 'session')?.ended) {
    return 'unresolved'
  }
}

export let attempts = async (
  g: Graph,
  bug: Bundle,
  task: Bundle,
  fixers: Bundle[],
): Promise<Bundle[]> => {
  let result: Bundle[] = []
  let closing = bug.resolved ? 'resolved' : bug.archived ? 'archived' : ''
  let mark = comp(bug, closing)
  for (let fixer of fixers) {
    let session = fixer.entity.eid
    // An earlier opening's outcome belongs to its own history, even when
    // the resolution that named the fixer is no longer on the bug.
    if (
      String(comp(fixer, 'created')?.at ?? '') <
        String(comp(bug, 'regressed')?.at ?? '')
    ) continue
    let ended = outcome(fixer)
    let by = String(mark?.via ?? '')
    let held = comp(task, 'claim')?.session == session
    if (!ended && !(closing && (by == session || held))) continue
    let landed =
      g.vocab.prop('commit', 'target') && g.vocab.prop('created', 'via')
        ? await g.read(
          and(
            eq('commit.target', task.entity.eid),
            or(
              eq('created.via', session),
              ...g.vocab.prop('lands', 'from')
                ? [eq('created.via.lands.from', session)]
                : [],
            ),
            fields('entity.eid'),
          ),
        )
        : []
    let commits = landed.map((b) => b.entity.eid).filter((eid) => sha.test(eid))
    let fix = String(mark?.fix ?? '')
    // The Worker may not have the originating session stamp. A matching
    // landed fix ties the resolution to this session even on a tracker copy.
    let [lander] = closing && by && g.vocab.comp('lands')
      ? await g.get([by], ['lands'])
      : []
    let credited = closing &&
      (by == session || comp(lander, 'lands')?.from == session ||
        commits.includes(fix))
    if (!ended && !credited) continue
    if (credited && sha.test(fix)) commits.push(fix)
    result.push({
      entity: { eid: attemptEid(bug.entity.eid, session) },
      fix_attempt: {
        bug: bug.entity.eid,
        session,
        outcome: credited ? closing : ended,
        commits: [...new Set(commits)].sort().join(','),
      },
    })
  }
  return result
}
