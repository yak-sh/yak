// A space's blockers as the directory answers them (side.ts `personRows`,
// @yaks/platform/blockers): computed from its needs, its connections and its
// seller, to an owner only, and gone once what fulfils each arrives.
import { equal, test } from '@yaks/testing'
import { link } from '@yaks/edge'
import { blockers, blockersHeld } from '@yaks/platform/blockers'
import { ownedBy } from './directory-fixture.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { KERNEL, meta } from './meta.ts'
import { personRows } from './side.ts'
import { platform } from './testing.ts'

let p = platform('blockers')
let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
let ann = crypto.randomUUID(), bob = crypto.randomUUID()
let space = await ownedBy(dir, ann, 'grove')
let made = await dir.apply({
  entities: ['give', 'mail'].map((slug) => ({
    entity: { eid: `$${slug}` },
    app: {
      slug,
      version: 1,
      space: space.eid,
      store: `grove/${slug}.123456`,
      access: 'public',
    },
    doc: { title: slug == 'give' ? 'Give' : 'Mail' },
  })),
})
let [give, mail] = made.map((b) => b.entity.eid)
let gmail = crypto.randomUUID()
await meta(p.env).apply([
  {
    entity: { eid: crypto.randomUUID() },
    need: { space: space.eid, app: give, of: 'payments' },
    directions: { body: 'Then apply for nonprofit pricing.' },
  },
  {
    entity: { eid: gmail },
    connection: { integration: 'gmail', owner: space.eid, status: 'needed' },
  },
  link(mail, 'uses', gmail),
], KERNEL)

let seen = async (person: string) =>
  blockersHeld(
    await personRows(dir, person, blockers(space.eid), p.env),
    space.eid,
  ).map((b) => [b.title, b.unblocks, b.state, b.directions])

test('an owner sees each open request as a blocker, and nobody else does', async () => {
  equal(await seen(ann), [
    [
      'Connect Stripe',
      ['Give'],
      'unstarted',
      'Then apply for nonprofit pricing.',
    ],
    ['Connect Gmail', ['Mail'], 'needed', undefined],
  ])
  equal(await seen(bob), [])
})

test('a blocker goes once what fulfils it arrives', async () => {
  await meta(p.env).apply([
    { entity: { eid: gmail }, connection: { status: 'connected' } },
  ], KERNEL)
  equal((await seen(ann)).map(([title]) => title), ['Connect Stripe'])
  await meta(p.env).apply([{
    entity: { eid: space.eid },
    seller: { via: 'stripe', account: 'acct_1', ready: true, submitted: true },
  }], KERNEL)
  equal(await seen(ann), [])
})
