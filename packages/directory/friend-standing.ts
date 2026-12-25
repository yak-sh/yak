import {
  othersOf,
  seenSides,
  sidesOf,
  type Stand,
  standings,
} from './friend-relationship.ts'
import type { Directory } from '@yaks/platform/directory-client'
import type { Bundle } from '@yaks/graph'

// Every friend side `person` is at either end of, and the people at their
// ends, in one read, as `person` sees them (`seenSides`).
export let sidesRead = async (
  dir: Directory,
  person: string,
): Promise<Bundle[]> => {
  let rows = await dir.read(sidesOf(person))
  let others = othersOf(person, rows)
  if (!others.length) return rows
  return seenSides(person, rows, await dir.bots([person, ...others]))
}

/** Where everyone stands with `person`, unnamed. */
export let standingsOf = async (
  dir: Directory,
  person: string,
): Promise<Map<string, Stand>> =>
  standings(person, await sidesRead(dir, person))
