import { equal, test } from '@yaks/testing'
import { clientOf, instrumentOf, minted } from './connector-request.ts'

let secret = 'test-secret'
let session = await minted({ name: 'claude ai' }, 'ada', secret)
await instrumentOf(session, 'ada', secret)

test("a session id names its client and writes for its own person's instrument", async () => {
  equal(clientOf(session), 'claude-ai')
  equal(!!await instrumentOf(session, 'ada', secret), true)
  equal(await instrumentOf(session, 'bo', secret), null)
  equal(await instrumentOf('claude-ai~invented', 'ada', secret), null)
})
