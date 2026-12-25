// A builder may name a tool its host registers before anything has called it,
// so before the tool has a row (@yaks/tools/stand). Every door that builds
// stands it up first.

import type { Bundle, Eid } from '@yaks/graph'
import type { Stand } from '@yaks/tools/stand'

/** Stand up the tool a builder names, when it has no row yet. */
export let standUp = async (
  tx: { get: (eids: Eid[]) => Bundle[] | Promise<Bundle[]> },
  to: Eid,
  stand?: Stand,
): Promise<void> => {
  if (to && stand && !(await tx.get([to]))[0]?.tool) await stand(to)
}
