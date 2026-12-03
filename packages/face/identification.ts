import { derivedEid } from '@yaks/graph/identity'
import type { Bundle, Comp } from '@yaks/graph'

/** Remember a manual correction so matching cannot put the same tag back. */
export let rejectAutomatic = (
  face: Bundle,
  replacement?: string,
  group = false,
): Bundle[] => {
  let identified = face.identified as Comp | undefined
  let person = identified?.person
  if (
    (!group && identified?.score == null) || typeof person != 'string' ||
    person == replacement
  ) {
    return []
  }
  let eid = face.entity.eid
  return [{
    entity: { eid: derivedEid('face-rejection|' + eid + '|' + person) },
    face_rejection: { face: eid, person },
  }]
}
