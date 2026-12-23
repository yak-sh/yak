/**
 * Asking a space's Operator to take up again a request that could not finish:
 * `operatorRetry{…}` written on the request through the Operator store's
 * `/apply` (yaks.app's operator-api.ts), which checks it is the person's and
 * runs its intake anew (./operator-retried.ts). It is answered with the row
 * again, saying where the request stands.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

/** Where a retry is asked from: a chat page, whose requests are the chat's,
 * or an app's record (`app`, its slug). Neither for the connector. */
export type RetryFrom = { chat?: boolean; app?: string }

/** Where the request stands once asked. */
export type Retried = {
  request: string
  state: 'working' | 'answered' | 'failed'
  text: string
}

/** The write that retries `request`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let asked = { request: 'r1', chat: true }
 * equal(retryAsked([operatorRetry('r1', { chat: true })]), asked)
 * equal(retryAsked([{ entity: { eid: 'r1' }, doc: {} }]), undefined)
 * equal(retryAsked([operatorRetry('r1'), operatorRetry('r2')]), undefined)
 * ```
 */
export let operatorRetry = (request: string, from: RetryFrom = {}): Bundle => ({
  entity: { eid: request },
  operatorRetry: { ...from },
})

/** What `bundles` retry, when they are one retry and nothing else. */
export let retryAsked = (
  bundles: Bundle[],
): RetryFrom & { request: string } | undefined => {
  let [b, ...rest] = bundles
  return !rest.length && b?.operatorRetry && b.entity?.eid &&
      Object.keys(b).every((k) => k == 'entity' || k == 'operatorRetry')
    ? { request: b.entity.eid, ...b.operatorRetry as RetryFrom }
    : undefined
}

/** Where the request stands, off the row a retry is answered with. */
export let retryOf = ([row]: Bundle[]): Retried => {
  let { state, text } = row.operatorRetry as Omit<Retried, 'request'>
  return { request: row.entity.eid, state, text }
}
