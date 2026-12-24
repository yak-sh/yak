import { d1Vault } from '@yaks/d1'
import { equal, test } from '@yaks/testing'
import { d1 } from '../d1/testing.ts'
import { d1Over } from './d1.ts'
import { d1Api } from './testing-d1.ts'

let key = crypto.subtle.generateKey(
  { name: 'AES-GCM', length: 256 },
  false,
  ['encrypt', 'decrypt'],
)
let db = d1()
let seen: string[] = []
let over = d1Over({
  account: 'a',
  database: 'b',
  token: 't',
  fetch: d1Api(db, seen),
})

test('a vault kept over the REST API reads back through a binding', async () => {
  let far = d1Vault(over, key)
  await far.seal('e1', { handle: 'h1', value: 'one' })
  let salt = await far.salt()
  let near = d1Vault(db, key)
  equal(await near.all(), [['e1', { handle: 'h1', value: 'one' }]])
  equal(await near.salt(), salt)
  equal([...new Set(seen)], [
    'POST https://api.cloudflare.com/client/v4/accounts/a/d1/database/b/query Bearer t',
  ])
})

test('a refused statement says what Cloudflare said', async () => {
  let e = await over.prepare('select * from nowhere').all().catch((e) => e)
  equal(/no such table: nowhere/.test(String(e)), true)
})
