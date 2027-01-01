// What a reporter sends of an outside service's health (@yaks/outside
// `Observation`): an occurrence for each transient failure, and now and then
// the time the service last answered. A healthy service costs its caller a map
// lookup, and the tracker one small row each beat of each process.

import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Observation } from '@yaks/outside'
import { capture, type Context } from './report.ts'
import { OUTSIDE } from './fault.ts'
import { beat } from './upstream.ts'

type Named = Pick<Observation, 'service' | 'operation' | 'scope'>
type Policy = Named & Pick<Observation, 'reportAfter'>

/** The entity of one operation of an outside service, the same wherever it is
 * called from: its `outside{}` row says when it last answered. */
export let upstreamEid = ({ service, operation, scope }: Named): string =>
  derivedEid(
    `tracker-upstream|${JSON.stringify([service, operation, scope ?? ''])}`,
  )

// How soon after an answer was sent one that ends a failure may follow it.
let SETTLE = 10_000
// The most operations a process keeps the health of, the latest asked.
let MOST = 1000

type Health = { answered?: number; sent?: number; failed?: boolean }

let named = (
  { service, operation, scope, reportAfter }: Policy,
  answered?: number,
): Bundle => ({
  entity: { eid: upstreamEid({ service, operation, scope }) },
  outside: {
    service,
    operation,
    ...scope == null ? {} : { scope },
    report_after: reportAfter,
    ...answered == null ? {} : { answered: new Date(answered).toISOString() },
  },
})

/** One process's record of the services it calls: given an observation, it
 * answers the rows to send, usually none. A failure is a warning that carries
 * the last answer this process heard. The first answer is sent, then one a
 * beat, and one that follows a failure sooner. A failure that is not transient
 * is for whoever catches it to report. */
export let health = (): (
  event: Observation,
  context: Omit<Context, 'sink'>,
) => Bundle[] => {
  let held = new Map<string, Health>()
  return (event, context) => {
    if (event.kind == 'attempt-failed' && !event.transient) return []
    let eid = upstreamEid(event), was = held.get(eid) ?? {}
    let keep = (now: Health) => {
      held.delete(eid)
      held.set(eid, now)
      if (held.size > MOST) held.delete(held.keys().next().value!)
    }
    if (event.kind == 'answered') {
      let every = beat(event.reportAfter)
      let wait = was.failed ? Math.min(SETTLE, every) : every
      let due = was.sent == null || event.at - was.sent >= wait
      keep(
        due
          ? { answered: event.at, sent: event.at }
          : { ...was, answered: event.at },
      )
      return due ? [named(event, event.at)] : []
    }
    keep({ ...was, failed: true })
    // No commit: the service fails, not a release, so an outage after its
    // bug was resolved reopens it whichever release meets it.
    let { commit, ...rest } = context
    let [row] = capture(
      `${event.service} did not answer ${event.operation}`,
      {
        ...rest,
        sink: () => {},
        at: new Date(event.at).toISOString(),
        level: 'warning',
        fault: `${OUTSIDE}${
          JSON.stringify([event.service, event.operation, event.scope ?? ''])
        }`,
        tags: {
          ...rest.tags,
          service: event.service,
          operation: event.operation,
          ...event.status == null ? {} : { status: event.status },
          ...event.request ? { upstream_request: event.request } : {},
          ...commit ? { release: commit } : {},
        },
      },
    )
    return [
      {
        ...row,
        unanswered: { outside: eid },
      },
      named(event, was.answered),
    ]
  }
}
