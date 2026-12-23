// What each space's Operator is called: `operator{name}` on the space, the
// directory's copy of its persona's name. The names and how one is chosen are
// @yaks/persona's.
import type { Comp } from '@yaks/graph'
import { pick } from '@yaks/persona/name'

/** What a space's Operator is called: its `operator{name}`, or the name the
 * store mover gives a space it has not reached yet. */
export let calledOf = (
  row: { entity: { eid: string }; operator?: unknown },
): string =>
  String((row.operator as Comp | undefined)?.name || pick(row.entity.eid))
