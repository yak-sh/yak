import { equal, ok, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { STATUS } from '@yaks/graph/errors'
import { rejectedBy } from './store-reach.ts'

test('a write on a value that moved says how to read it again, in its app', async () => {
  let eid = mint()
  let body = { error: 'Stale', message: 'player.claimed moved', eid }
  let error = await rejectedBy(
    Response.json(body, { status: STATUS.Stale }),
    'jeff/idler',
    true,
  ) as Error
  ok(error.message.includes('jeff/idler: player.claimed moved'))
  equal(error.message.match(/q: "([^"]+)"/)?.[1], `id=${eid}&.in=jeff/idler`)
})
