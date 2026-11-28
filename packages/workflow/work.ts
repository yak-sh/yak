/** Graph patches for a shared queue of tasks. The app supplies the actor,
 * the time and the graph that commits the patches. @module */
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { type Built, line } from '@yaks/query'

/** References may carry the name the app graph knows for the actor. */
export type Ref = string | { eid: string; name?: string }
export let eidOf = (ref?: Ref | null): string | undefined =>
  typeof ref == 'string' ? ref : ref?.eid

export type Claim = { by?: Ref; until?: string; token?: string; session?: Ref }
export type Task = Bundle & {
  task: { status?: 'open' | 'wip' | 'done' | 'cancelled' }
  claim?: Claim | null
  doc?: Doc | null
  filed?: { priority?: number } | null
}

export type Doc = { title?: string; body?: string }

export type Outcome = 'found' | 'partial' | 'negative' | 'blocked'
export type Attempt = {
  scope: string
  query: string
  outcome: Outcome
  source?: string
  next?: string
}

/** Tasks and the marks required for guarded writes. */
export let tasksQuery: string = '.task&?doc&?filed&?claim&?completed&?cancelled'

/** The task's history, including questions with their replies and commits. */
export let historyQuery = (task: string): Built =>
  line`(.work_attempt.task=${task}|.work_evidence.task=${task}|.comment.target=${task}|.commit.target=${task})&?doc&?created&?completed&?work_question&?work_handoff .order=-created.at`

export let finished = (row: Task): boolean =>
  !!(row.completed || row.cancelled || row.task.status == 'done' ||
    row.task.status == 'cancelled')

/** An expired shared claim is available. A local session claim lasts until
 * its harness releases it. */
export let holder = (
  claim: Claim | null | undefined,
  now: number,
): Ref | null =>
  claim?.session ??
    (claim?.by && Date.parse(claim.until ?? '') > now ? claim.by : null)

let guard = (row: Task): NonNullable<Bundle['$was']> => ({
  tombstone: { '': null },
  claim: {
    by: token(eidOf(row.claim?.by)),
    until: token(row.claim?.until),
    token: token(row.claim?.token),
    session: token(eidOf(row.claim?.session)),
  },
  completed: { '': null },
  cancelled: { '': null },
})

export type ClaimAction = 'take' | 'renew' | 'release' | 'finish' | 'handoff'

/** An hour allows a collaborator to recover work after a closed session. */
export let leaseMs: number = 60 * 60 * 1000

/** Guard the claim and the open task in the same transaction as the action.
 * Pass the task as read, so an action on a stale page cannot overwrite a
 * newer claim. Handoff text is saved in that same transaction. */
export let claimWork = (
  row: Task,
  by: string,
  action: ClaimAction,
  now: number,
  { token: nonce, body }: { token?: string; body?: string } = {},
): Bundle[] => {
  if (!by) throw new Error('Sign in to claim work.')
  if (finished(row)) throw new Error('This task is closed.')
  let held = eidOf(holder(row.claim, now))
  if (action == 'take' ? held : row.claim?.session || held != by) {
    throw new Error(
      action == 'take'
        ? 'This task is already claimed.'
        : 'You no longer hold this task. Claim it again to continue.',
    )
  }
  let keep = action == 'take' || action == 'renew'
  if (keep && !nonce) throw new Error('Mint a token for this claim.')
  let patch: Bundle = {
    entity: { eid: row.entity.eid },
    $was: guard(row),
    claim: keep
      ? { by, until: new Date(now + leaseMs).toISOString(), token: nonce }
      : null,
    ...action == 'finish' ? { completed: {} } : {},
  }
  return action == 'handoff'
    ? [patch, note(row.entity.eid, 'handoff', body ?? '')]
    : [patch]
}

export let task = (title: string, body?: string): Bundle => ({
  entity: { eid: '$task' },
  task: {},
  doc: { title, body },
})

export let attempt = (
  task: string,
  title: string,
  body: string,
  details: Attempt,
): Bundle => ({
  entity: { eid: '$attempt' },
  work_attempt: { task, ...details },
  doc: { title, body },
})

export let evidence = (
  task: string,
  source: string,
  title: string,
  body: string,
  locator?: string,
): Bundle => ({
  entity: { eid: '$evidence' },
  work_evidence: { task, source, locator },
  doc: { title, body },
})

export let note = (
  task: string,
  kind: 'comment' | 'handoff' | 'question',
  body: string,
): Bundle => {
  if (!body.trim()) throw new Error('Write a note before saving.')
  return {
    entity: { eid: '$note' },
    comment: { target: task },
    doc: { body },
    ...kind == 'handoff' ? { work_handoff: {} } : {},
    ...kind == 'question' ? { work_question: {} } : {},
  }
}

/** Save the answer and close its question together. */
export let answer = (
  task: string,
  question: string,
  body: string,
): Bundle[] => {
  let reply = note(task, 'comment', body)
  return [
    {
      entity: { eid: question },
      completed: {},
      $was: { completed: { '': null }, tombstone: { '': null } },
    },
    { ...reply, comment: { target: task, reply_to: question } },
  ]
}
