import { assert, assertEquals, assertObjectMatch } from '@std/assert'
import { derivedEid } from '@yaks/graph/identity'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { cleanup, test } from '@yaks/testing'
import { resolvers } from '@yaks/fp'
import { owed } from '@yaks/mail'
import { appStore, stamp } from './directory.ts'
import { platform } from './directory-rows-probe.ts'
import { Store } from './graph.ts'
import { KERNEL, metaOf } from './meta.ts'
import { putBack } from './recover.ts'
import { apply, orderEid } from './sell.ts'
import { ADA, SECRET, seeded } from './serving-data-probe.ts'
import { state } from './testing.ts'

let NAME = 'ada/cookbook.aaa111'
let SENT = '2026-09-06T14:20:00.000Z'
let receipt = (session: string) => derivedEid(`${orderEid(session)}-letter`)

let { env, dir, files } = platform(SECRET)
let states: ReturnType<typeof state>[] = []
let open = (
  checkpoint?: ReturnType<typeof states[number]['storage']['checkpoint']>,
) => {
  let context = state(NAME, checkpoint)
  states.push(context)
  return { context, store: new Store(context, env) }
}
let current = open()
let during = resolvers<void>()
let release = resolvers<void>()
let arrived = resolvers<void>()
let pausing = false
let directory = env.STORE
env.STORE = {
  ...directory,
  get: (id, options) =>
    id == NAME
      ? {
        fetch: (request: Request) => {
          let response = current.store.fetch(request)
          let query = new URL(request.url).searchParams.get('q')
          if (pausing && query?.includes(orderEid('during'))) {
            arrived.resolve()
          }
          return response
        },
      }
      : directory.get(id, options),
}
let { app, space } = await seeded(env, 'public', dir)
let door = appStore(env.STORE, space, app, env)
let graph = metaOf(door, {
  ...KERNEL,
  'x-yak-person': app.eid,
  'x-yak-role': 'editor',
})
await stamp(env, {
  entities: [{
    entity: { eid: space.eid },
    seller: { via: 'stripe', account: 'acct_seller', ready: true },
  }],
})
let payment = (checkout: string) =>
  apply(env, {
    account: 'acct_seller',
    about: 'sale',
    sale: {
      checkout,
      payment: `pi_${checkout}`,
      total: 1200,
      paid: true,
      status: 'paid',
      email: 'buyer@example.com',
      tags: { app: app.slug, buyer: ADA, items: '[]' },
    },
  })
let note = mint(), refund = mint()
await payment('first')
await graph.apply([{
  entity: { eid: note },
  doc: { title: 'before the rewind' },
}])
let checkpoint = current.context.storage.checkpoint()
await payment('later')
await graph.apply([
  { entity: { eid: note }, doc: { title: 'edit after the bookmark' } },
  {
    entity: { eid: orderEid('first') },
    order: { status: 'partially_refunded', refunded_cents: 500 },
  },
  {
    entity: { eid: refund },
    refund_request: { order: orderEid('first'), amount: 500 },
    refund_sent: { reference: 're_first', amount: 500 },
    completed: { at: SENT },
    sale_access: { buyer: ADA },
  },
  ...['first', 'later'].map((session) => ({
    entity: { eid: receipt(session) },
    deliver: { tried: SENT },
    delivered: { at: SENT },
  })),
])

let historical = new Date(Date.now() - 1000)
let rewind = (pause = false) => {
  let { context } = current
  let schedule = context.storage.onNextSessionRestoreBookmark
  context.storage.onNextSessionRestoreBookmark = async (bookmark) => {
    if (pause) {
      during.resolve()
      await release.promise
    }
    return await schedule(bookmark)
  }
  context.abort = () => {
    current = open(checkpoint)
    throw Object.assign(new Error('rewound'), { durableObjectReset: true })
  }
  return putBack(
    door,
    () => Promise.resolve(),
    historical,
    ADA,
    new Date(),
    true,
  )
}

test('an app rewind keeps the paid orders, refund marks and sent receipts while a new payment arrives', async () => {
  cleanup(async () => {
    for (let { storage, settled } of states) {
      await settled()
      storage[Symbol.dispose]()
    }
  })
  let first = rewind(true)
  await Promise.race([
    during.promise,
    first.then(() => {
      throw new Error('The rewind finished without reaching the pause')
    }),
  ])
  pausing = true
  let paid = payment('during')
  try {
    await Promise.race([
      arrived.promise,
      paid.then(() => {
        throw new Error('The payment answered before reaching the store')
      }),
    ])
  } finally {
    release.resolve()
  }
  assertEquals((await first).orders, 2)
  await paid

  let [keptNote] = await graph.query(line`.entity.eid=${note}`)
  assertObjectMatch(keptNote, { doc: { title: 'before the rewind' } })
  let [keptRefund] = await graph.query(line`.entity.eid=${refund} *`)
  assertObjectMatch(keptRefund, {
    refund_sent: { reference: 're_first' },
    completed: { at: SENT },
  })
  let [firstOrder] = await graph.query(line`.entity.eid=${orderEid('first')} *`)
  assertObjectMatch(firstOrder, {
    order: { refunded_cents: 500 },
    sale_access: { buyer: ADA },
  })
  for (let session of ['first', 'later']) {
    let [letter] = await graph.query(line`.entity.eid=${receipt(session)} *`)
    assertObjectMatch(letter, { delivered: { at: SENT } })
    assert(!owed(letter))
  }

  assertEquals((await rewind()).orders, 3)
  for (let session of ['first', 'later', 'during']) {
    assertEquals(await payment(session), 'unchanged')
  }
  assertEquals((await graph.query('.order')).length, 3)
  assertEquals((await graph.query('.mail .deliver')).length, 3)
  assertEquals(
    [...files.held.keys()].filter((key) => key.startsWith('.store-rewinds/')),
    [],
  )
})
