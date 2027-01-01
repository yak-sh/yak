// The person wearing a phone number: the one the platform knows by it, or one
// minted wearing it when nobody does. A text's sender and a call's caller are
// both the person their number is worn by, so each gets the same person.
import { derivedEid } from '@yaks/graph/identity'
import type { Directory } from '@yaks/platform/directory-client'
import { KERNEL, type Meta } from '@yaks/store/meta'

/** The person wearing `number`, minted wearing it when nobody does. */
export let personWearing = async (
  dir: Pick<Directory, 'phoned'>,
  meta: Meta,
  number: string,
): Promise<string> => {
  let known = await dir.phoned(number)
  if (known) return known
  let person = derivedEid('phoned|' + number)
  await meta.apply([
    { entity: { eid: person }, person: {}, phone: { number } },
  ], KERNEL)
  return person
}
