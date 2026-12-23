// The implementations of the tools ./space.vocab.json declares: who a space or
// an app is for (./seats.ts), and the token that signs a terminal in
// (./grant.ts).
import type { Runs } from '@yaks/graph/tools'
import { type Granting, grantRuns } from './grant.ts'
import { type Named, type Row, type Seating, seatRuns } from './seats.ts'

/** What a host lends these tools, as their `reach` option. */
export type Reach<
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
> = {
  seats: Seating<S, A, M, G>
  grants: Granting<S>
}

export let runs = <
  S extends Named,
  A extends Named,
  M extends Row = Row,
  G extends { eid: string } = { eid: string },
>(
  _host: unknown,
  { reach }: { reach: Reach<S, A, M, G> },
): Runs => ({ ...seatRuns(reach.seats), ...grantRuns(reach.grants) })
