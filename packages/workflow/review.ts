import type { Handler } from '@yaks/effects'
import type { Bundle, ReadTx } from '@yaks/graph'
import { whole } from '@yaks/query'
import type { Step } from './run.ts'
import {
  eidOf,
  finished,
  originalsOf,
  originalsQuery,
  type Ref,
  type Task,
} from './work.ts'

type Handoff = { attempt: string; prompt: string; path?: string }

export type ReviewDelivery = Handoff & {
  by: string
  item: string
  title?: string
  evidence?: string
  attachments: string[]
}

/** A workflow step that sends each submitted lookup to its item's conversation. */
export let reviewStep = (
  prompt: string,
  path?: string,
): Pick<Step, 'match' | 'write' | 'when'> => ({
  match: '$attempt .work_attempt.task=$item; ' +
    '$item .work_review.attempt=$attempt, !completed, !cancelled',
  when: 'write',
  write: [{
    entity: { eid: '$handoff' },
    work_review_handoff: { attempt: '$attempt', prompt, path },
  }],
})

let review = async (
  tx: ReadTx,
  handoff: Handoff,
): Promise<ReviewDelivery | undefined> => {
  let [entry] = await tx.get([handoff.attempt], [
    'work_attempt',
    'created',
  ]) as Array<
    Bundle & {
      work_attempt?: { task: Ref; outcome: string }
      created?: { by?: Ref }
    }
  >
  let item = eidOf(entry?.work_attempt?.task)
  if (!item) return
  let [row] = await tx.get(
    [item],
    ['task', 'doc', 'completed', 'cancelled', 'work_review'],
  ) as Task[]
  if (
    !row?.task || finished(row) ||
    eidOf(row.work_review?.attempt) != handoff.attempt
  ) return
  let by = eidOf(entry.created?.by)
  if (!by) throw new Error('The saved lookup has no submitter.')
  let evidence = eidOf(row.work_review?.evidence)
  let attachments = evidence
    ? originalsOf(await tx.read(whole(originalsQuery(evidence))) as Bundle[])
      .map(({ attachment }) => attachment)
    : []
  if (
    !attachments.length && (evidence || entry.work_attempt?.outcome == 'found')
  ) {
    throw new Error('The lookup no longer names its saved originals.')
  }
  return { ...handoff, by, item, title: row.doc?.title, evidence, attachments }
}

/** Effect for a host that delivers reviews. Delivery is keyed by the attempt. */
export let sendReview = (
  deliver: (review: ReviewDelivery) => Promise<void>,
): Handler =>
async (event, tx, write, tryRun) => {
  let [row] = await tx.get([event.entity.eid], [
    'work_review_handoff',
  ]) as Array<Bundle & { work_review_handoff?: Handoff }>
  if (!row?.work_review_handoff) return
  try {
    let ready = await review(tx, row.work_review_handoff)
    if (ready) await deliver(ready)
  } catch (error) {
    if (tryRun?.last()) {
      await write([{ entity: row.entity, failed: {} }])
    }
    throw error
  }
}
