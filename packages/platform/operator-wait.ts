import type { Comp, Graph } from '@yaks/graph'
import { askedOf, newestFirst } from './operator-arrival.ts'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { effectInvocation } from '@yaks/effects'
import { ModelError } from '@yaks/model'
import { line, sub } from '@yaks/query'
import { nextMonth } from './meter.ts'

/** A refusal from the space's reservation, before any provider was paid. */
export class BudgetError extends ModelError {
  constructor(message: string) {
    super('limit', message)
  }
}

export let waitForFunds = (error: BudgetError, now = new Date()) => {
  return new ModelError(error.code, error.message, {
    defer: true,
    resume_on: 'funds',
    after: nextMonth(now) - now.getTime(),
  })
}

/** Repairs the Operator has taken into a session and is still working on.
 * A queued request, an answer, or a session waiting for funds or its machine
 * cannot support a claim that work is underway. */
export let activeRepairs = async (
  g: Pick<Graph, 'read'>,
  space: string,
  ids: string[],
): Promise<string[]> => {
  if (!ids.length) return []
  let rows = newestFirst(
    ...await Promise.all([
      g.read(
        line`.entity.eid=${ids} .operator_request.space=${space} .operator_request.channel=error .operator_request.session.session.status=pending,running !failed !operator_answer .fields=operator_request.session`,
      ),
      g.read(
        line`.entity.eid=${ids} .operator_arrival.channel=error .operator_arrival.session.session.status=pending,running !failed .fields=operator_arrival.session`,
      ),
    ]),
  )
  if (!rows.length) return []
  let sessions = rows.map((b) => String(askedOf(b)!.session))
  let [answers, waits] = await Promise.all([
    g.read(
      line`.operator_answer.request=${
        rows.map((b) => b.entity.eid)
      } .fields=operator_answer.request`,
    ),
    g.read(
      line`.ask .entry.session=${sessions} .provisional.resume_on .fields=entry.session`,
    ),
  ])
  let answered = new Set(
    answers.map((b) => (b.operator_answer as Comp).request),
  )
  let waiting = new Set(waits.map((b) => (b.entry as Comp).session))
  return rows.flatMap(({ entity: { eid } }, i) =>
    answered.has(eid) || waiting.has(sessions[i]) ? [] : [eid]
  )
}

/** Admit work owed to a readiness event once. Both the wait and the new
 * effect remain in the graph through an object reset. */
export let resumeWaiting = async (
  g: Pick<Graph, 'read' | 'apply'>,
  on: 'machine' | 'funds',
  { person, except }: { person?: string; except?: string } = {},
) => {
  let scope = person
    ? line`&(.entry.session.works_for.person=${person}|.entry.session.operator_session.person=${person})`
    : line``
  let rows = await g.read(
    line`.ask&.provisional.resume_on=${on}${sub(scope)}&.fields=entry.session`,
  )
  for (let row of rows) {
    let session = (row.entry as Comp | undefined)?.session
    if (typeof session != 'string' || session == except) continue
    try {
      await g.apply([{
        entity: row.entity,
        provisional: { resume_on: null },
        $was: { provisional: { resume_on: token(on) } },
      }, effectInvocation('session_run', session)], { trusted: true })
    } catch (error) {
      if (!(error instanceof Stale) || error.eid != row.entity.eid) throw error
    }
  }
}
