// An app's own worker serves its people's private rows (T-6781): it reads
// them as itself, writes the aspects it keeps on them (each asking a writing
// level), and never their owner's own; while a person, the app's owner
// included, reads only their own.
import { equal, test } from '@yaks/testing'
import { mint } from '@yaks/graph'
import type { Env } from './env.ts'
import { client, connector, fresh } from './probe.ts'
import { directoryOf, storeName } from './directory.ts'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/platform/app-worker-grant'

let env!: Env
let k = await fresh({}, (e) => env = e)
let [owner, customer] = [await k.account(), await k.account()]
let agent = connector(k, owner.cookie)
let app = 'prints'
await agent.answer('app_new', {
  blank: true,
  slug: app,
  title: 'Prints',
  access: 'open',
})
await agent.tool('app_files', {
  app,
  op: 'write',
  path: 'vocab.json',
  content: JSON.stringify({
    $defs: {
      book: {
        personal: 'owner',
        properties: {
          owner: { type: 'string', ref: 'entity', death: 'keep' },
          title: { type: 'string' },
        },
      },
      review: { floor: 'editor', properties: { verdict: { type: 'string' } } },
    },
  }),
})
await agent.tool('app_deploy', { app })
let host = `${owner.name}.${k.host}`
let book = mint()
await client(k, host, app, customer.cookie).applied([
  { entity: { eid: book }, book: { title: 'Snowy Cabin' } },
])
let dir = directoryOf(env.STORE)
let space = (await dir.space(owner.name))!
let stored = (await dir.app(space, app))!
let itself = async (path: string, init: RequestInit = {}) =>
  await k.at(host, `/${app}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      [GRANT]: await owning(k.secret, storeName(space, stored), stored),
    },
  })
let review = (row: object) =>
  itself('/api/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: book }, ...row }]),
  })
type Titled = { book?: { title: string } }
let titles = async (rows: Response | unknown[]) =>
  ((rows instanceof Response ? await rows.json() : rows) as Titled[])
    .map((r) => r.book?.title)

test("the app's own worker reads a customer's private book", async () =>
  equal(await titles(await itself('/api/query?.book')), ['Snowy Cabin']))
test('a person reads only their own, the app owner included', async () => {
  equal(
    await titles(await client(k, host, app, customer.cookie).get('.book')),
    ['Snowy Cabin'],
  )
  equal(
    await titles(await client(k, host, app, owner.cookie).get('.book')),
    [],
  )
})
test("the app writes the review it keeps on a customer's book", async () => {
  let r = await review({ review: { verdict: 'print it' } })
  equal(r.status, 200, await r.clone().text())
  await r.body?.cancel()
  let [row] = await client(k, host, app, customer.cookie).get(
    '.book&?review',
  ) as { review?: { verdict: string } }[]
  equal(row.review, { verdict: 'print it' })
})
test("the app never writes its customer's own aspect", async () => {
  let r = await review({ book: { title: 'Renamed' } })
  equal(r.status >= 400, true, await r.clone().text())
  await r.body?.cancel()
})
