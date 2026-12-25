// Whether someone else's words may be steering a turn, so that a privileged
// act it asks for waits for its person's tap.
import type { Bundle } from '@yaks/graph'
import { steered } from '@yaks/session'

/** Whether a call's privileged act waits for the person's tap: only where
 * someone else's words may be asking for it. The person's own words, by a
 * proven channel with nothing heard since, ask nothing. A call with no
 * transcript to read is asked. */
export let steering = (
  turn: { texted?: unknown; relayed?: unknown; person?: string },
  entries?: Bundle[],
): boolean =>
  !!turn.texted || !!turn.relayed || !entries ||
  steered(entries, turn.person)
