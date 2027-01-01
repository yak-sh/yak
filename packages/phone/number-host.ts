// What keeping a space's numbers takes from a host, beyond an order's
// (./number-tools.ts `Carrying`): the rows as they stand, whose seats may sign
// in, which ways a space's calls may go, and the charge for a line.
import type { Bundle } from '@yaks/graph'
import type { Built } from '@yaks/query'
import type { Carrying } from './number-tools.ts'
import type { PhoneLine, Ways } from './numbers.ts'
import type { Own } from './provider.ts'

/** A reference as a row holds it: the id, or the entity named. */
export let idOf = (v: string | { eid: string }): string =>
  typeof v == 'string' ? v : v.eid

/** Recent carrier record IDs and their reconciliation timestamps. */
export type CallMarks = { id: string; at: string }[]

/** What moves on a line as it is charged, and what it stood at. */
export type Mark = {
  mark: 'called' | 'charged'
  before?: string | null
  through: string
  calls?: { before?: CallMarks | null; through: CallMarks }
}

/** What a host lends the upkeep, the release and the softphone sign-ins. */
export type Keeping = Omit<Carrying, 'directory'> & {
  directory: Carrying['directory'] & {
    at: (space: string) => Promise<unknown>
    heldLine: (number: string) => Promise<{ line: PhoneLine } | null>
  }
  /** the directory's rows as they stand now, never a kept copy */
  query: (query: Built) => Promise<Bundle[]>
  /** a held number, in the trash or not */
  line: (eid: string) => Promise<PhoneLine | undefined>
  /** a space's owner seats, oldest first */
  seats: (space: string) => Promise<Bundle[]>
  /** the ways a space's calls may go at `now` */
  ways: (space: string, now: Date) => Promise<Ways>
  /** charge the space holding a line and move the line's mark in one write;
   * whether it was charged now */
  spendLine: (
    line: Pick<PhoneLine, 'eid' | 'space' | 'number'>,
    now: Date,
    dollars: number,
    mark: Mark,
  ) => Promise<boolean>
  /** forget what is in the trash for good */
  purge: (eids: string[]) => Promise<unknown>
  /** Mark the backup exclusion finished once the retained line is purged. */
  finishLine?: (eid: string) => Promise<void>
  /** where a provider sends a number's texts */
  callback: (via: string, own: Own, number: string) => Promise<string>
}
