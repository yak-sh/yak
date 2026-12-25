// The doors that mint a credential from their caller read the browser's session
// alone (identity.ts `browser`): a bearer is answered there as a stranger is.
import { assertEquals, assertStringIncludes } from '@std/assert'
import { ledger, mint } from '@yaks/identity/grants'
import { test } from '@yaks/testing'
import { asking } from './asking.ts'
import { directoryOf } from './directory.ts'
import { fetch } from './identity.ts'
import { platform } from './testing.ts'

let SECRET = 'identity-bearer'
let { env } = platform(SECRET)
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID()
await dir.stamp({ entities: [{ entity: { eid: person }, person: {} }] })
await dir.stamp({
  entities: [{ entity: { eid: person }, email: { address: 'a@yaks.test' } }],
})
let { token } = await mint(SECRET, ledger(env.OAUTH_KV, dir)!, { person })
let at = (path: string, init: RequestInit = {}) =>
  fetch(new Request(`https://yaks.app${path}`, init), env)

test('a bearer is a stranger at sign-in and consent', async () => {
  let headers = { authorization: `Bearer ${token}` }
  // The token is good: anywhere that takes a bearer, it is this person.
  let { who } = await asking(env, new Request('https://yaks.app/', { headers }))
  assertEquals(who?.person, person)
  let registered = await at('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      redirect_uris: ['https://probe.invalid/cb'],
      token_endpoint_auth_method: 'none',
    }),
  })
  let ask = new URLSearchParams({
    response_type: 'code',
    client_id: (await registered.json()).client_id,
    redirect_uri: 'https://probe.invalid/cb',
    code_challenge: 'c'.repeat(43),
    code_challenge_method: 'S256',
  })
  for (let path of ['/login', `/oauth/authorize?${ask}`]) {
    let res = await at(path, { headers })
    assertEquals([res.status, res.headers.get('set-cookie')], [200, null])
    assertStringIncludes(await res.text(), 'Sign in or sign up')
  }
})
