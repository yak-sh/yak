// STOP said to one number, kept by the pair of numbers, so it survives without
// granting a first-time texter any announcement consent.
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Arrival, keyword } from './text.ts'

type Ends = Pick<Arrival, 'from' | 'to'>

let optOutEid = ({ from, to }: Ends) =>
  derivedEid(JSON.stringify(['text-consent', from, to]))

/** What STOP or START writes; nothing for any other text. */
export let textControl = (arrival: Arrival): Bundle[] => {
  let word = keyword(arrival.text)
  return word == 'stop' || word == 'start'
    ? [{
      entity: { eid: optOutEid(arrival) },
      cancelled: word == 'stop' ? {} : null,
    }]
    : []
}

/** Whether `from` last said STOP to `to`. */
export let textStopped = async (
  g: Pick<Graph, 'get'>,
  ends: Ends,
): Promise<boolean> =>
  !!(await g.get([optOutEid(ends)], ['cancelled']))[0]?.cancelled
