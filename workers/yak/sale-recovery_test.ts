import { assert, assertEquals, assertObjectMatch } from '@std/assert'
import { backoff } from '@yaks/durable-object/resets'
import { derivedEid } from '@yaks/graph/identity'
import { mint } from '@yaks/graph/mint'
import { line } from '@yaks/query'
import { cleanup, clock, test } from '@yaks/testing'
import { resolvers } from '@yaks/fp'
import { owed } from '@yaks/mail'
import { appStore, stamp } from './directory.ts'
import { preparedPlatform as platform, state } from './testing.ts'
import { Store } from './graph.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { putBack, recorded } from '@yaks/store/store-recovery'
import { apply, orderEid } from './sell.ts'
import { seeded } from './serving-data-probe.ts'
import { ADA, SECRET } from '../../packages/identity/testing.ts'

let NAME = 'ada/cookbook.aaa111'
let SENT = '2026-09-06T14:20:00.000Z'
let receipt = (session: string) => derivedEid(`${orderEid(session)}-letter`)

let time = clock(Date.now())
let pause = backoff.pauses[0]!
let retrying = resolvers<void>()
let { env, dir, files } = platform(SECRET, {
  CLOCK: {
    now: time.now,
    after: (ms, callback) => {
      let stop = time.after(ms, callback)
      if (ms >= pause / 2 && ms <= pause) retrying.resolve()
      return stop
    },
  },
})
let states: ReturnType<typeof state>[] = []
let scheduled = new Map<ReturnType<typeof state>, number>()
let open = (
  checkpoint?: ReturnType<typeof states[number]['storage']['checkpoint']>,
) => {
  let context = state(NAME, checkpoint)
  // The runtime takes the alarm a new instance finds as scheduled already, and
  // schedules only a time that differs from it.
  let set = context.storage.setAlarm
  context.storage.setAlarm = async (at) => {
    if (at != await context.storage.getAlarm()) scheduled.set(context, at)
    await set(at)
  }
  states.push(context)
  return { context, store: new Store(context, env) }
}
let current = open()
let during = resolvers<void>()
let release = resolvers<void>()
let arrived = resolvers<void>()
let attempts: ReturnType<typeof state>[] = []
let duringOrder = line`.entity.eid=${orderEid('during')}`
let directory = env.STORE
env.STORE = {
  ...directory,
  get: (id, options) =>
    id == NAME
      ? {
        fetch: (request: Request) => {
          let { store, context } = current
          let response = store.fetch(request)
          let url = new URL(request.url)
          if (
            url.pathname == '/query' && url.searchParams.get('q') == duringOrder
          ) {
            attempts.push(context)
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
let sold = 'a'.repeat(64), soldName = mint()
await payment('first')
await graph.apply([{
  entity: { eid: note },
  doc: { title: 'before the rewind' },
}])
// An alarm already due, so nothing a starting store owes is sooner.
let due = time.now() - 1000
await current.context.storage.setAlarm(due)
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
  {
    entity: { eid: sold },
    artifact: { address: sold, media_type: 'application/pdf', size: 3 },
    sale_access: {},
  },
  {
    entity: { eid: soldName },
    attachment: { blob: sold, mime: 'application/pdf', name: 'book.pdf' },
  },
  {
    entity: { eid: mint() },
    sale_artifact: { artifact: sold },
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
  let id = mint()
  let reads = 0
  context.storage.getCurrentBookmark = () =>
    Promise.resolve(reads++ ? 'exclusive' : 'early')
  return putBack(
    door,
    async (r) => {
      assertEquals(r.from, 'early')
      await stamp(env, { entities: recorded({ app: app.eid }, r, id) })
    },
    historical,
    ADA,
    new Date(),
    true,
    undefined,
    id,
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
  assertEquals((await dir.restores(app))[0]?.from, 'exclusive')
  await Promise.race([
    retrying.promise,
    paid.then(() => {
      throw new Error('The payment answered without retrying')
    }),
  ])
  await time.advance(pause)
  assertEquals(attempts.map((context) => states.indexOf(context)), [0, 1])
  assertEquals(await paid, `${app.slug}: paid 1200`)

  let [keptNote] = await graph.query(line`.entity.eid=${note}`)
  assertObjectMatch(keptNote, { doc: { title: 'before the rewind' } })
  let [keptRefund] = await graph.query(line`.entity.eid=${refund} *`)
  assertObjectMatch(keptRefund, {
    refund_sent: { reference: 're_first' },
    completed: { at: SENT },
  })
  // A sold file keeps the row naming it, whatever that row's eid.
  let [keptFile] = await graph.query(line`.attachment.blob=${sold}`)
  assertObjectMatch(keptFile, {
    entity: { eid: soldName },
    attachment: { mime: 'application/pdf', name: 'book.pdf' },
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
  // Each restored store has the alarm that came back scheduled again.
  assertEquals(states.slice(1).map((s) => scheduled.get(s)), [due - 1, due - 1])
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
