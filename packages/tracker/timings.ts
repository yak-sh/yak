// Bounded reads of the Operator turn timings the platform tracker holds.
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'
import type { TurnPart } from '@yaks/timing/operator'
import { type Reached, refused, request } from './remote.ts'

/** One turn's parts in order, or, naming none, the newest parts that say how
 * long a turn took: its intake, its first word and its end. At most 100. */
export let timings = async (
  { remote, fetch }: Reached,
  turn?: string,
): Promise<TurnPart[]> => {
  let q = turn
    ? line`.turn_part.turn=${turn}&.order=turn_part.at&.limit=100`
    : line`.turn_part.phase=${[
      'first word',
      'turn end',
      'edge intake',
    ]}&.order=-turn_part.at&.limit=100`
  let answer = await request(
    remote,
    'query',
    new URLSearchParams({ q }),
    {},
    fetch,
  )
  if (!answer.ok) {
    await answer.body?.cancel()
    throw refused(
      answer,
      `Tracker could not read Operator timings (${answer.status})`,
    )
  }
  let rows: Bundle[] = await answer.json()
  return rows.map((row) => row.turn_part as TurnPart)
}
