// A space's blockers as the directory answers them (@yaks/operator/person-rows `personRows`,
// @yaks/connections/blockers): computed from its needs, its connections and its
// seller, to an owner only, and gone once what fulfils each arrives.
import { equal, test } from '@yaks/testing'
import { link } from '@yaks/edge'
import { blockers, blockersHeld } from '@yaks/connections/blockers'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { personRows } from './side.ts'
import { heldConnection, heldEid, platform, vaulted } from './testing.ts'

let p = platform('blockers', vaulted())
let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
let ann = crypto.randomUUID(), bob = crypto.randomUUID()
let space = await ownedBy(dir, ann, 'ridge')
let made = await dir.apply({
  entities: ['give', 'mail'].map((slug) => ({
    entity: { eid: `$${slug}` },
    app: {
      slug,
      version: 1,
      space: space.eid,
      store: `ridge/${slug}.123456`,
      access: 'public',
    },
    doc: { title: slug == 'give' ? 'Give' : 'Mail' },
  })),
})
let [give, mail] = made.map((b) => b.entity.eid)
let gmail = heldEid('connection:gmail')
let paying = crypto.randomUUID(), pricing = crypto.randomUUID()
await meta(p.env).apply([
  {
    entity: { eid: paying },
    need: { space: space.eid, app: give, of: 'payments' },
    directions: { body: 'Use the church’s EIN.' },
  },
  {
    entity: { eid: pricing },
    need: {
      space: space.eid,
      app: give,
      of: 'marked',
      title: 'Apply for nonprofit pricing',
      requires: paying,
    },
  },
  {
    entity: { eid: gmail },
    connection: { integration: 'gmail', owner: space.eid },
    secret: { name: 'connection:gmail' },
  },
  link(mail, 'uses', gmail),
], KERNEL)

let seen = async (person: string) =>
  blockersHeld(
    await personRows(dir, person, blockers(space.eid), p.env),
    space.eid,
  ).map((b) => [b.title, b.unblocks, b.state, b.directions])

test('an owner sees each open request as a step, and nobody else does', async () => {
  equal(await seen(ann), [
    ['Set up Stripe', ['Give'], 'unstarted', 'Use the church’s EIN.'],
    ['Connect Gmail', ['Mail'], 'needed', undefined],
    ['Apply for nonprofit pricing', ['Give'], 'waiting', undefined],
  ])
  equal(await seen(bob), [])
})

test('a step is done once what fulfils it arrives, or a person marks it', async () => {
  await meta(p.env).apply([
    heldConnection(
      { integration: 'gmail', owner: space.eid },
      'connection:gmail',
    ),
  ], KERNEL)
  equal((await seen(ann)).map(([title]) => title), [
    'Set up Stripe',
    'Apply for nonprofit pricing',
  ])
  await meta(p.env).apply([{
    entity: { eid: space.eid },
    seller: { via: 'stripe', account: 'acct_1', ready: true, submitted: true },
  }], KERNEL)
  equal((await seen(ann)).map(([, , state]) => state), ['done', 'unmarked'])
  await meta(p.env).apply([{
    entity: { eid: pricing },
    done: { at: new Date().toISOString(), by: ann },
  }], KERNEL)
  equal((await seen(ann)).map(([, , state]) => state), ['done', 'done'])
})
