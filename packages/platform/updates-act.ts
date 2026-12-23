/**
 * What a person does with an update of theirs: `updateAct{act, …}` written on
 * it through their space's Operator store's `/apply` (yaks.app's
 * operator-api.ts), which does it as theirs and answers the row again, saying
 * what came of it. `seen` is written on the space, and names the updates a
 * page drew. `opened` is written on a conversation the person opened: what
 * came from it is read now, and the row counts what is left.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import type { UpdateCounts } from './operator-updates.ts'

const ACTS = [
  'seen',
  'opened',
  'dismiss',
  'snooze',
  'unsnooze',
  'choose',
  'reply',
]

/** An act: the update (or for `seen`, the space), and what it says: until
 * when, the choice, the words and the id their request takes, or the updates
 * seen. */
export type Acting = {
  update: string
  act:
    | 'seen'
    | 'opened'
    | 'dismiss'
    | 'snooze'
    | 'unsnooze'
    | 'choose'
    | 'reply'
  until?: string
  choice?: string
  say?: string
  id?: string
  seen?: string[]
}

/** What came of it: the request its words began, if they did, or why it was
 * refused, in words for the person. */
export type Acted = {
  request?: string
  /** once a conversation is `opened`: how many wait, and how many of those
   * need the person */
  counts?: UpdateCounts
  refused?: { code: string; message: string }
}

/** The write of an act.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let act = { update: 'u1', act: 'choose' as const, choice: 'Warm' }
 * equal(actAsked([updateAct(act)]), act)
 * let seen = { update: 's1', act: 'seen' as const, seen: ['u1', 'u2'] }
 * equal(actAsked([updateAct(seen)]), seen)
 * equal(actAsked([updateAct(act), updateAct(act)]), undefined)
 * equal(actAsked([{ entity: { eid: 'u1' }, updateAct: { act: 'erase' } }]), undefined)
 * equal(actAsked([{ entity: { eid: 'u1' }, doc: {} }]), undefined)
 * ```
 */
export let updateAct = ({ update, ...act }: Acting): Bundle => ({
  entity: { eid: update },
  updateAct: act,
})

/** What `bundles` do, when they are one act and nothing else. */
export let actAsked = (bundles: Bundle[]): Acting | undefined => {
  let [b, ...rest] = bundles
  let said = (b?.updateAct ?? {}) as Record<string, unknown>
  if (
    rest.length || !b?.entity?.eid || !ACTS.includes(String(said.act)) ||
    !Object.keys(b).every((k) => k == 'entity' || k == 'updateAct')
  ) return undefined
  let words = ['until', 'choice', 'say', 'id'].flatMap((k) =>
    typeof said[k] == 'string' ? [[k, said[k]]] : []
  )
  return {
    update: b.entity.eid,
    act: said.act as Acting['act'],
    ...Object.fromEntries(words),
    ...Array.isArray(said.seen) ? { seen: said.seen.map(String) } : {},
  }
}

/** The row an act is answered with. */
export let actedRow = (update: string, acted: Acted): Bundle => ({
  entity: { eid: update },
  updateAct: acted,
})

/** What came of an act, off that row. */
export let actedOf = ([row]: Bundle[]): Acted => row.updateAct as Acted
