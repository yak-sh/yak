import { equal, test } from '@yaks/testing'
import { token } from '@yaks/graph'
import * as apps from './apps.ts'
import { appStore } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'

let p = platform()
let { space, app } = await seeded(p.env, 'private')
let graph = appStore(p.env.STORE, space, app)
let id = crypto.randomUUID()
await graph('/apply', {
  method: 'POST',
  body: JSON.stringify([{ entity: { eid: id }, doc: { title: 'Kept' } }]),
}, ADA_OWNS)
let cookie = await as(ADA)

test('an app write preserves the stale error name for recoverable compare-and-set claims', async () => {
  let response = await apps.fetch(
    visit('/cookbook/api/apply', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        entities: [{
          entity: { eid: id },
          doc: { title: 'Overwritten' },
          $was: { doc: { title: token('Before') } },
        }],
      }),
    }),
    p.env,
  )
  equal(response.status, 409)
  let body = await response.json()
  equal(body.error.code, 'refused')
  equal(body.error.name, 'Stale')
  let kept = await graph(
    '/query?q=' + encodeURIComponent('.entity.eid=' + id),
    {},
    ADA_OWNS,
  )
  equal((await kept.json())[0].doc.title, 'Kept')
})

test('an app imports a large JSON write and returns the same aliases on retry', async () => {
  let body = 'x'.repeat(900_000)
  let bundles = Array.from({ length: 5 }, (_, i) => ({
    entity: { eid: `$record${i}` },
    doc: { title: `Chunked ${i}`, body },
  }))
  let write = async () => {
    let res = await apps.fetch(
      visit('/cookbook/api/apply', {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/json',
          'idempotency-key': 'outbox:large-import',
        },
        body: JSON.stringify({ bundles }),
      }),
      p.env,
    )
    equal(res.status, 200)
    return (await res.json()).aliases
  }
  let aliases = await write()
  equal(Object.keys(aliases), bundles.map((b) => b.entity.eid))
  equal(await write(), aliases)
})
