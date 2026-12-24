/**
 * Approve or Decline pressed on an approval's card in the person's
 * conversation: `approvalPress{digest, act}` written on the approval through
 * the Operator store's `/apply` (yaks.app's operator-api.ts), which carries
 * the act out or spends it undone, as theirs. It is answered with the row
 * again, saying where the approval stands.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

/** A press: the approval, the digest of what its card showed, and which. */
export type Pressing = {
  approval: string
  digest: string
  act: 'approve' | 'decline'
}

/** Where the approval stands once pressed. */
export type Pressed = { state: string; said?: string; was?: string }

/** The write that presses `act` on `approval`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let press = { approval: 'a1', digest: 'd', act: 'approve' as const }
 * equal(pressAsked([approvalPress(press)]), press)
 * equal(pressAsked([approvalPress(press), approvalPress(press)]), undefined)
 * equal(pressAsked([{ entity: { eid: 'a1' }, doc: {} }]), undefined)
 * ```
 */
export let approvalPress = ({ approval, digest, act }: Pressing): Bundle => ({
  entity: { eid: approval },
  approvalPress: { digest, act },
})

/** What `bundles` press, when they are one press and nothing else. */
export let pressAsked = (bundles: Bundle[]): Pressing | undefined => {
  let [b, ...rest] = bundles
  let { digest, act } = (b?.approvalPress ?? {}) as Partial<Pressing>
  return !rest.length && b?.entity?.eid && typeof digest == 'string' &&
      (act == 'approve' || act == 'decline') &&
      Object.keys(b).every((k) => k == 'entity' || k == 'approvalPress')
    ? { approval: b.entity.eid, digest, act }
    : undefined
}

/** The row a press is answered with. */
export let pressedRow = (
  approval: string,
  { state, said, was }: Pressed,
): Bundle => ({
  entity: { eid: approval },
  approvalPress: {
    state,
    ...said == null ? {} : { said },
    ...was == null ? {} : { was },
  },
})

/** Where the approval stands, off the row a press is answered with. */
export let pressedOf = ([row]: Bundle[]): Pressed =>
  row.approvalPress as Pressed
