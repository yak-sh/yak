/**
 * A retry (./operator-retry.ts) carried out in the Operator's store.
 *
 * @module
 */
import { effectInvocation } from '@yaks/effects'
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { owns } from './operator-access.ts'
import { arriving, askedOf } from './operator-arrival.ts'
import { CONTENT_CHAT } from './operator-panel.ts'
import { requestAnswer } from './operator-record.ts'
import type { Retried, RetryFrom } from './operator-retry.ts'
import type { OperatorStore } from './operator-store.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

let latest = async (store: OperatorStore, id: string) =>
  (await store.g.read(
    line`.operator_answer.request=${id}&?failed .order=-created.at .limit=1`,
  ))[0]

let said = (id: string, state: Retried['state'], text: string): Bundle => ({
  entity: { eid: id },
  operatorRetry: { state, text },
})

let standing = (row: Bundle, last?: Bundle): Bundle => {
  let id = row.entity.eid
  let answer = requestAnswer(last, askedOf(row)?.retry)
  if (row.failed || answer?.failed) {
    return said(id, 'failed', `request ${id} failed again`)
  }
  return answer || row.operator_answer
    ? said(id, 'answered', `request ${id} has already been answered`)
    : said(id, 'working', `request ${id} is already in progress`)
}

/** A request that could not finish, taken in again as itself once its cause
 * is fixed, so the person need not send it again: its failure, the answer
 * that told of it and what was read of its files are dropped, and its intake
 * runs anew. The platform's admin (`administrative`) may retry anyone's from
 * the connector. Answers where it stands, or undefined for one that is
 * missing, not theirs, or not of the place that asks. */
export let retried = async (
  store: OperatorStore,
  who: { person: string; space: string; contentApp?: string },
  { request: id, chat, app }: RetryFrom & { request: string },
  administrative = false,
): Promise<Bundle | undefined> => {
  let [row] = await store.g.get([id])
  let requested = askedOf(row)
  if (!requested) return
  let here = who.contentApp
    ? requested.channel == CONTENT_CHAT && requested.about == who.contentApp
    : chat
    ? requested.channel == 'chat'
    : app == null || requested.app == app && !!requested.resume
  let anyones = administrative && !who.contentApp && !chat && app == null
  if (!here || !anyones && !await owns(store, id, who)) return
  let last = await latest(store, id)
  let retry = requested.resume && requested.app &&
      requestAnswer(last, requested.retry)?.failed
    ? last.entity.eid
    : undefined
  if (!row.failed && !retry) return standing(row, last)
  // An older request is taken in by the arrival it is given here.
  let older = row.operator_arrival ? undefined : arriving(row, retry)
  let [told] = await store.g.get([derivedEid('operator-answer|' + id)])
  try {
    await store.g.apply([
      {
        entity: row.entity,
        failed: null,
        content: null,
        ...older ?? (retry ? { operator_arrival: { retry } } : {}),
        $was: {
          failed: { at: token(comp(row, 'failed')?.at) },
          operator_arrival: older
            ? { channel: token(null) }
            : { retry: token(requested.retry) },
        },
      },
      ...told ? [{ entity: told.entity, $delete: true as const }] : [],
      ...older ? [] : [effectInvocation('operator_arrive', id)],
    ], { trusted: true })
  } catch (error) {
    // Another retry of it landed first.
    if (!(error instanceof Stale) || error.eid != id) throw error
    let [current] = await store.g.get([id])
    return askedOf(current)
      ? standing(current, await latest(store, id))
      : undefined
  }
  return said(id, 'working', `retrying request ${id}`)
}
