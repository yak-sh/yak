/**
 * What a person brings to a space's Operator as they come to it:
 * `operatorJoin{act, ...}` written on the space through its store's `/apply`
 * (yaks.app's operator-api.ts), taken from the kernel alone, since it names
 * what somebody else had there.
 *
 * - `linked`: a chat account the guest `from` spoke as is theirs now.
 * - `handover`: what the person `from` had there is theirs now.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'

export type Joining =
  | { act: 'linked'; from: string; name: string }
  | { act: 'handover'; from: string }

/** What came of it: nothing more to say than that it was done. */
export type Joined = Record<string, never>

/** The write of a joining, on the space.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let linked = { act: 'linked' as const, from: 'g1', name: 'Ada' }
 * equal(joinAsked([operatorJoin('s1', linked)]), linked)
 * equal(joinAsked([{ entity: { eid: 's1' }, operatorJoin: { act: 'handover' } }]), undefined)
 * equal(joinAsked([{ entity: { eid: 's1' }, doc: {} }]), undefined)
 * ```
 */
export let operatorJoin = (space: string, joining: Joining): Bundle => ({
  entity: { eid: space },
  operatorJoin: joining,
})

/** What `bundles` join, when they are one joining and nothing else. */
export let joinAsked = (bundles: Bundle[]): Joining | undefined => {
  let [b, ...rest] = bundles
  let { act, from, name } = (b?.operatorJoin ?? {}) as Record<
    string,
    unknown
  >
  if (
    rest.length ||
    !Object.keys(b ?? {}).every((k) => k == 'entity' || k == 'operatorJoin')
  ) return undefined
  if (typeof from != 'string' || !from) return undefined
  return act == 'linked'
    ? { act: 'linked', from, name: String(name ?? '') }
    : act == 'handover'
    ? { act: 'handover', from }
    : undefined
}

/** The row a joining is answered with. */
export let joinedRow = (space: string, joined: Joined): Bundle => ({
  entity: { eid: space },
  operatorJoin: joined,
})

/** What came of a joining, off that row. */
export let joinedOf = ([row]: Bundle[]): Joined => row.operatorJoin as Joined
