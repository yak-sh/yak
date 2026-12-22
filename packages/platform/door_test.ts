// What the kernel's door says about a request ends in Workers Logs: the trace
// of an Operator step, and a stalled request's pending waits.
import { equal, test } from '@yaks/testing'
import { spansOf, type Tally, tallying, traced } from '@yaks/workerd/hops'
import { doorOf } from './door.ts'

test('a traced store read names what was asked and none of the values', async () => {
  let tally: Tally = new Map()
  traced(tally)
  let door = doorOf(() => Promise.resolve(new Response('[]')), 'yak/platform')
  let q = encodeURIComponent('.phone_line.number=+15550100&.limit=1')
  await tallying(tally, () => door(`/query?q=${q}&names=0`))
  equal(spansOf(tally).map(([, , , what]) => what), [
    'yak/platform /query?q=.phone_line.number=?&.limit=1&names=?',
  ])
})
