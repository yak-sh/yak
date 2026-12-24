import { assert as ok } from '@std/assert'
import { equal, test } from '@yaks/testing'
import { AGENT_PREFIX, agentOf, agentToken } from './agent-token.ts'
import { opened } from '@yaks/platform/token'

let approval = {
  app: 'ideas',
  person: 'ada',
  via: 'phone',
  session: 'login',
  until: 10_000,
}
let secret = 'a test secret'

test('an agent bearer names one app and expires at the earlier of one hour or sign-out', async () => {
  let token = await agentToken(secret, approval, false, 0)
  let read = await agentOf(secret, token, 'ideas', 1)
  ok(read)
  equal(read.person, 'ada')
  equal(read.session, 'login')
  equal(read.write, false)
  ok(read.instrument != read.via)
  equal(await agentOf(secret, token, 'other', 1), null)
  equal(await agentOf(secret, token, 'ideas', 3600_000), null)
  equal(await opened('session', token.slice(AGENT_PREFIX.length), secret), null)
  equal(await agentOf(secret, token + 'x', 'ideas', 1), null)

  token = await agentToken(secret, { ...approval, until: 10 }, true, 0)
  equal((await agentOf(secret, token, 'ideas', 9_999))?.write, true)
  equal(await agentOf(secret, token, 'ideas', 10_000), null)
})
