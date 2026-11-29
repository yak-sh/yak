import type { Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { effectInvocation } from '@yaks/effects'
import { ModelError } from '@yaks/model'
import { line, sub } from '@yaks/query'

/** A refusal from the space's reservation, before any provider was paid. */
export class BudgetError extends ModelError {
  constructor(message: string) {
    super('limit', message)
  }
}

export let waitForFunds = (error: BudgetError, now = new Date()) => {
  let next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  return new ModelError(error.code, error.message, {
    defer: true,
    resume_on: 'funds',
    after: next - now.getTime(),
  })
}

/** Admit work owed to a readiness event once. Both the wait and the new
 * effect remain in the graph through an object reset. */
export let resumeWaiting = async (
  g: Pick<Graph, 'read' | 'apply'>,
  on: 'machine' | 'funds',
  { person, except }: { person?: string; except?: string } = {},
) => {
  let scope = person
    ? line`&.entry.session.operator_session.person=${person}`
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
