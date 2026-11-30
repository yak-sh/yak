// The public module's JSON receipt door, not a second implementation of the
// outbox. The package tests own disk recovery and ordering.
import { assert, assertEquals, assertRejects } from '@std/assert'
import { stub } from '@std/testing/mock'
import { clock, test } from '@yaks/testing'
import { store } from '@yaks/platform/client'

let receipt = {
  ok: true,
  aliases: { $note: 'note' },
  bundles: [{ entity: { eid: 'note' }, $alias: '$note' }],
}
let words = [{
  $defs: {
    doc: { component: true, properties: { body: { type: 'string' } } },
  },
}]
let payload = { entity: { eid: '$note' }, doc: { body: 'precious' } }
let json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
let wire = (
  send: (key: string, body: string) => Response,
  identity = () => json({ person: 'jo' }),
) =>
  stub(globalThis, 'fetch', (url, init) => {
    if (String(url).endsWith('/who')) return Promise.resolve(identity())
    if (String(url).endsWith('/vocab.json')) return Promise.resolve(json(words))
    assert(String(url).endsWith('/apply'))
    return Promise.resolve(
      send(
        new Headers(init?.headers).get('idempotency-key')!,
        String(init?.body),
      ),
    )
  })
let settled = async (ready: () => boolean) => {
  for (let i = 0; i < 100 && !ready(); i++) await Promise.resolve()
  assert(ready(), 'outbox did not settle')
}
let base = 'https://outbox-client.test/notes/api/'

// A store past the rows it may write keeps the write and says how long to
// wait (@yaks/api/receipts `door`): the outbox sends it again no sooner.
let waitsAsAsked = await (async () => {
  let calls = 0
  let time = clock()
  using _fetch = wire(() =>
    ++calls == 1
      ? new Response(
        JSON.stringify({ error: 'Pending', message: 'kept', pending: 1 }),
        { status: 202, headers: { 'retry-after': '5' } },
      )
      : json(receipt)
  )
  let client = store(base, { clock: time })
  try {
    await client.outbox.ready
    let writing = client.apply(payload)
    await settled(() => time.pending() == 1)
    await time.advance(4_999)
    let early = calls
    await time.advance(1)
    assertEquals(await writing, receipt)
    await settled(() => client.outbox.pending().length == 0)
    return [early, calls]
  } finally {
    client.outbox.close()
  }
})()
test('a kept write is sent again no sooner than its retry-after', () => {
  assertEquals(waitsAsAsked, [1, 2])
})

let retriesPreserveReceipt = await (async () => {
  let calls: { key: string; body: string }[] = []
  // The store's own clock: the outbox waits on it after each answer that was
  // no receipt.
  let time = clock()
  let response = json(
    { ok: true, pending: true, aliases: {}, bundles: [] },
    202,
  )
  using _fetch = wire((key, body) => {
    calls.push({ key, body })
    return response.clone()
  })
  let client = store(base, { clock: time })
  let changed = 0
  let off = client.outbox.onPending(() => changed++)
  try {
    await client.outbox.ready
    let writing = client.apply(payload)
    let answered = false
    void writing.then(() => answered = true)
    await settled(() => time.pending() == 1)
    let [pending] = client.outbox.pending()
    assertEquals(pending.state, 'pending')
    assertEquals(pending.sent, { entities: [payload] })
    assert(pending.key.startsWith('outbox:'))
    response = json({ bundles: [] }) // An incomplete 200 is no acceptance either.
    await settled(() => time.pending() == 1)
    await time.advance(1000)
    await settled(() => time.pending() == 1)
    assertEquals(calls.length, 2)
    assertEquals(client.outbox.pending().length, 1)
    response = json(receipt)
    assertEquals(answered, false)
    await time.advance(2000)
    assertEquals(await writing, receipt)
    await settled(() => client.outbox.pending().length == 0)
    assertEquals(calls.length, 3)
    assert(calls.every((c) => c.key == calls[0].key && c.body == calls[0].body))
    assert(changed >= 2)
    assertEquals(await client.apply(payload), receipt)
  } finally {
    off()
    client.outbox.close()
  }
  return true
})()
test(
  'public apply preserves receipts and retries unknown JSON with the same write identity',
  () => assertEquals(retriesPreserveReceipt, true),
)

test('public apply retains deliberate refusal until explicitly retried or forgotten', async () => {
  let response = json({ error: { message: 'precondition changed' } }, 409)
  using _fetch = wire(() => response)
  let client = store(base)
  try {
    await assertRejects(
      () => client.apply(payload),
      Error,
      'precondition changed',
    )
    await settled(() => client.outbox.pending()[0]?.state == 'refused')
    let [pending] = client.outbox.pending()
    assertEquals(pending.refusal?.message, 'precondition changed')
    response = json(receipt)
    await client.outbox.retry(pending.key)
    await settled(() => client.outbox.pending().length == 0)
    response = json({ error: { message: 'not allowed' } }, 403)
    await assertRejects(() => client.apply(payload), Error, 'not allowed')
    await settled(() => client.outbox.pending()[0]?.state == 'refused')
    await client.outbox.forget(client.outbox.pending()[0].key)
    assertEquals(client.outbox.pending(), [])
  } finally {
    client.outbox.close()
  }
})

// A store that names nobody answers `who` with null (@yaks/api `/who`), as
// `yak release serve` does for a page: nobody's writes still go out.
test('public apply writes for nobody when who answers null', async () => {
  using _fetch = wire(() => json(receipt), () => json(null))
  let client = store(base)
  try {
    assertEquals((await client.apply(payload)).aliases, receipt.aliases)
  } finally {
    client.outbox.close()
  }
})

test('public outbox never sends when identity fails or changes under the cookie', async () => {
  let person = 'jo', fail = true, sends = 0, checks = 0
  using _fetch = wire(() => {
    sends++
    return json(receipt)
  }, () => {
    checks++
    return fail ? json({}, 503) : json({ person })
  })
  let time = clock()
  let failed = store(base, { clock: time }),
    changed = store(base, { clock: time })
  try {
    void failed.apply(payload).catch(() => {})
    await settled(() => checks === 1)
    assertEquals(sends, 0)
    fail = false
    await changed.outbox.ready
    person = 'al'
    void changed.apply(payload).catch(() => {})
    await settled(() =>
      checks === 3 && changed.outbox.pending()[0]?.state === 'pending'
    )
    assertEquals(sends, 0)
  } finally {
    failed.outbox.close()
    changed.outbox.close()
  }
})

test('public outbox fails closed when browser IndexedDB cannot open', async () => {
  let before = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  let reports: unknown[] = []
  using _reported = stub(globalThis, 'reportError', (error) => {
    reports.push(error)
  })
  let sends = 0
  using _fetch = wire(() => {
    sends++
    return json(receipt)
  })
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        throw new Error('disk unavailable')
      },
    },
  })
  let client = store(base)
  try {
    await assertRejects(() => client.outbox.ready, Error, 'disk unavailable')
    await assertRejects(() => client.apply(payload), Error, 'disk unavailable')
    assertEquals(sends, 0)
    assertEquals(client.outbox.pending(), [])
    assert(
      reports.some((error) =>
        error instanceof Error && error.message === 'disk unavailable'
      ),
    )
  } finally {
    client.outbox.close()
    if (before) Object.defineProperty(globalThis, 'indexedDB', before)
    else delete (globalThis as { indexedDB?: unknown }).indexedDB
  }
})

// Closing a page while its pre-send identity request is in flight cannot
// begin a write later, under a replacement page's cookie or transport.
test('public outbox closed during identity recheck never starts the write', async () => {
  let identity = Promise.withResolvers<Response>()
  let checking = Promise.withResolvers<void>()
  let client = store(base), checks = 0, sends = 0
  using _fetch = stub(globalThis, 'fetch', (url) => {
    if (String(url).endsWith('/vocab.json')) return Promise.resolve(json(words))
    if (String(url).endsWith('/who')) {
      if (++checks == 1) return Promise.resolve(json({ person: 'jo' }))
      checking.resolve()
      return identity.promise
    }
    sends++
    return Promise.resolve(json(receipt))
  })
  try {
    void client.apply(payload).catch(() => {})
    await checking.promise
    client.outbox.close()
    identity.resolve(json({ person: 'jo' }))
    await settled(() => checks === 2)
    await clock().advance(0)
    assertEquals(sends, 0)
  } finally {
    client.outbox.close()
    identity.resolve(json({ person: 'jo' }))
  }
})
