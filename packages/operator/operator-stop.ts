/**
 * Stopping a conversation with a space's Operator: `stop{}` written on it, or
 * on its task, through the Operator store's `/apply` (yaks.app's
 * operator-api.ts), which stops it with every helper under it
 * (./operator-stopped.ts).
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

/** The write that stops `open`, a conversation or its task.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(stopAsked([operatorStop('t1')]), 't1')
 * equal(stopAsked([{ entity: { eid: 't1' }, stop: {}, doc: {} }]), undefined)
 * equal(stopAsked([operatorStop('t1'), operatorStop('t2')]), undefined)
 * ```
 */
export let operatorStop = (open: string): Bundle => ({
  entity: { eid: open },
  stop: {},
})

/** What `bundles` stop, when they are one stop and nothing else. */
export let stopAsked = (bundles: Bundle[]): string | undefined => {
  let [b, ...rest] = bundles
  return !rest.length && b?.stop && b.entity?.eid &&
      Object.keys(b).every((k) => k == 'entity' || k == 'stop')
    ? b.entity.eid
    : undefined
}
