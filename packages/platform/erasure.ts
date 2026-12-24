// What stays of a thing erased for good: which it was and when, never its name
// or anything it held. Written in the commit that buries it, at an eid derived
// from its own, so an erasure finished on a later try is recorded once.
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'

/** The record that `eid` was erased from `space`. */
export let erasure = (
  what: 'app' | 'space' | 'number',
  eid: string,
  space: string,
  now: number,
  trashed?: { at: string } | null,
): Bundle => ({
  entity: { eid: derivedEid(`erasure|${eid}`) },
  erasure: {
    what,
    thing: eid,
    space,
    at: new Date(now).toISOString(),
    ...trashed?.at ? { deleted: trashed.at } : {},
  },
})
