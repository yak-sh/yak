// The D1 vault, handed to @yaks/secrets the way yaks.app hands it: the plugin
// seals into it, the value reads back, and the rows hold only ciphertext.

import { clock, test, until } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import {
  records,
  retryable,
  reveal,
  reveals,
  sealed,
  secretEid,
  secrets,
  secretsDoc,
  sentinelOf,
  unsealed,
  type Vault,
} from '@yaks/secrets'
import { exported, restored } from '@yaks/secrets/export'
import { loadVocab } from '@yaks/vocab'
import { generateIdentity, identityToRecipient } from 'age-encryption'
import { sleep } from '@yaks/fp'
import { provisionalDoc } from '@yaks/effects'
import { col, select, table } from '@yaks/sql'
import { prepare } from './d1.ts'
import { d1, interceptAll } from './testing.ts'
import { d1Vault } from './vault.ts'

// A value on its way to the vault wears @yaks/effects' `provisional` mark.
let vocab = loadVocab([secretsDoc, provisionalDoc])
let key = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])

let setup = (db = d1()) => {
  // The key still on its way, as one imported from a Worker secret is.
  let vault: Vault = d1Vault(db, key())
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [secrets(vault, (b) => g.apply(b, { trusted: true }), vocab)],
  })
  return { db, g, vault }
}

test('a vault read does not wait on another invocation’s unfinished setup', async () => {
  let db = d1()
  let first = Promise.withResolvers<void>()
  let batches = 0
  let vault = d1Vault({
    ...db,
    batch: async (statements) => {
      if (++batches == 1) await first.promise
      return db.batch(statements)
    },
  }, key())
  let abandoned = vault.read('gone')
  let next = vault.read('next')
  try {
    // Each invocation reaches D1 with work of its own, even while the first
    // has no answer. A cancelled Worker would never settle that first batch.
    await until(() => batches == 2)
    assertEquals(await next, undefined)
    await vault.read('again')
    assertEquals(batches, 2)
  } finally {
    first.resolve()
    await Promise.all([abandoned, next])
  }
})

test('a cold credential snapshot reads selected keys in one trip and isolates bad ciphertext', async () => {
  let db = d1()
  let k = await key()
  await d1Vault(db, k).seal(secretEid('known'), { handle: 'a', value: 'key' })
  await d1Vault(db, await key()).seal(secretEid('unreadable'), {
    handle: 'b',
    value: 'other key',
  })
  let reads = 0
  let batches = 0
  let cold = d1Vault(
    interceptAll({
      ...db,
      batch: (statements) => {
        batches++
        return db.batch(statements)
      },
    }, () => void reads++),
    k,
  )
  let snapshot = await reveals(cold, ['known', 'unreadable', 'absent'])
  assertEquals(snapshot.get('known'), { status: 'fulfilled', value: 'key' })
  assertEquals(snapshot.get('unreadable')?.status, 'rejected')
  assertEquals(snapshot.get('absent'), {
    status: 'fulfilled',
    value: undefined,
  })
  assertEquals({ reads, batches }, { reads: 1, batches: 0 })
})

test('a secret sealed through the graph is ciphertext in D1', async () => {
  let { db, g, vault } = setup()
  await g.apply([sealed('A', 'plain-value')])
  assertEquals(await reveal(vault, 'A'), 'plain-value')
  let { results } = await prepare(
    db,
    select({ cols: [col('k'), col('v')], from: table('yak_vault') }),
  ).all<{ k: string; v: string }>()
  assert(results.every((r) => !atob(r.v).includes('plain-value')))
  assertEquals((await vault.all()).map(([e]) => e), [secretEid('A')])
  await g.apply(unsealed('A'))
  assertEquals(await vault.all(), [])
})

test('a graph commit acknowledges both named secrets after one vault batch', async () => {
  let db = d1()
  let arrived = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  let batches = 0, holding = false
  let { g, vault } = setup({
    ...db,
    batch: async (stmts) => {
      if (holding) {
        batches++
        arrived.resolve()
        await release.promise
      }
      return db.batch(stmts)
    },
  })
  await vault.read('warm')
  holding = true
  let get = () => g.get([secretEid('A'), secretEid('B')], ['provisional'])
  let answered = false
  let writing = Promise.resolve(
    g.apply([sealed('A', 'first'), sealed('B', 'second')]),
  )
    .then(() => answered = true)
  try {
    await arrived.promise
    assertEquals((await get()).map((b) => b.provisional), [
      { note: 'saving the key' },
      { note: 'saving the key' },
    ])
    assertEquals(answered, false)
    assertEquals(await vault.all(), [])
  } finally {
    release.resolve()
    await writing
  }
  assertEquals(batches, 1)
  assertEquals((await get()).map((b) => b.provisional), [undefined, undefined])
  assertEquals([await reveal(vault, 'A'), await reveal(vault, 'B')], [
    'first',
    'second',
  ])
})

test('the salt is made once, and opens only under its key', async () => {
  let db = d1()
  let k = await key()
  let salt = await d1Vault(db, k).salt()
  assertEquals(await d1Vault(db, k).salt(), salt)
  await assertRejects(async () => await d1Vault(db, await key()).salt())
})

test('the lock holds a read, a change and the write back as one step', async () => {
  let { g, vault } = setup()
  let store = records<{ n?: number }>(g, vault, 'count ')
  await Promise.all(
    [1, 2, 3].map(() =>
      store.update('a', (r) => Promise.resolve(void (r.n = (r.n ?? 0) + 1)))
    ),
  )
  assertEquals(await store.read('a'), { n: 3 })
})

test('a lease held by another isolate is waited for', async () => {
  let db = d1()
  // Each ask for the lock, counted as it reaches D1.
  let asks = 0
  let counted = {
    ...db,
    prepare: (sql: string) => {
      if (/^insert into "yak_vault_lock"/.test(sql)) asks++
      return db.prepare(sql)
    },
  }
  let k = await key()
  let one = d1Vault(counted, k)
  let two = d1Vault(counted, k)
  let order: string[] = []
  let first = one.lock('x', async () => {
    order.push('one in')
    // Held until the other isolate has asked too, and been refused.
    await until(() => asks >= 2, { poll: 1, label: 'the second ask' })
    order.push('one out')
  })
  await until(() => order.length, { poll: 1 })
  await two.lock('x', () => Promise.resolve(void order.push('two')))
  await first
  assertEquals(order, ['one in', 'one out', 'two'])
})

test('a lock waits out D1 answering late, for its tables and then its ask', async () => {
  let time = clock()
  let db = d1()
  let late = (ms: number) => sleep(ms, undefined, time)
  let asks = 0
  // A cold isolate: the tables take 3 s, past an ask's own window, and the
  // first ask is never answered.
  let slow = interceptAll(
    {
      ...db,
      batch: async (s) => (await late(3_000), await db.batch(s)),
    },
    (sql) =>
      /^insert into "yak_vault_lock"/.test(sql) && !asks++
        ? new Promise<void>(() => {})
        : undefined,
  )
  let ran = false
  let held = d1Vault(slow, key(), time).lock('x', () => {
    ran = true
    return Promise.resolve()
  })
  for (let span of [3_000, 2_000, 5]) await time.advance(span)
  await held
  assert(ran)
  assertEquals(asks, 2)
})

let lost = () =>
  Object.assign(
    new Error('D1_ERROR: Network connection lost.'),
    { retryable: true },
  )

test('a D1 read recovers from lost and internal errors, then surfaces only an exhausted failure', async () => {
  let time = clock()
  let db = d1()
  let errors: Error[] = []
  let attempts = 0
  let vault = d1Vault(
    interceptAll(db, () => {
      attempts++
      let e = errors.shift()
      if (e) throw e
    }),
    key(),
    time,
  )
  let eid = secretEid('read retry')
  let kept = { handle: 'first', value: 'kept' }
  await vault.seal(eid, kept)

  errors = [
    lost(),
    Error(
      'D1_ERROR: internal error; reference = e_fPYqxG_4ba84904ef5a4221881e819cae58a493',
    ),
  ]
  let read = vault.read(eid)
  for (let i = 0; i < 2; i++) await time.advance(200)
  assertEquals(await read, kept)
  assertEquals(attempts, 3)

  let last = lost()
  errors = [lost(), lost(), lost(), last]
  let failure = vault.read(eid).catch((e) => e)
  for (let span of [50, 200, 800]) await time.advance(span)
  assert(await failure === last)
  assert(!retryable(last))
  assertEquals(attempts, 7)

  let typo = Error('D1_ERROR: no such table: yak_vault')
  errors = [typo, lost()]
  assert(await vault.read(eid).catch((e) => e) === typo)
  assertEquals(attempts, 8)
})

test('a lost reply to a vault write keeps one archive and preserves a later rotation', async () => {
  let db = d1()
  let k = await key()
  let other = d1Vault(db, k)
  let afterCommit: (() => Promise<void>) | undefined
  let vault = d1Vault({
    ...db,
    batch: async (statements) => {
      let answer = await db.batch(statements)
      if (afterCommit) {
        let later = afterCommit
        afterCommit = undefined
        await later()
        throw lost()
      }
      return answer
    },
  }, k)
  let eid = secretEid('write retry')
  let put = (handle: string) => vault.seal(eid, { handle, value: handle })
  await put('first')
  afterCommit = () => other.seal(eid, { handle: 'third', value: 'third' })
  await put('second')
  assertEquals((await vault.read(eid))?.value, 'third')
  assertEquals((await vault.trash()).map((v) => v.handle), ['second', 'first'])

  afterCommit = () => other.seal(eid, { handle: 'fourth', value: 'fourth' })
  await vault.drop(eid)
  assertEquals((await vault.read(eid))?.value, 'fourth')
  assertEquals((await vault.trash()).map((v) => v.handle), [
    'third',
    'second',
    'first',
  ])

  let first = (await vault.trash()).find((v) => v.handle == 'first')!
  afterCommit = () => other.seal(eid, { handle: 'fifth', value: 'fifth' })
  assertEquals(await vault.restore(first.id), true)
  assertEquals((await vault.read(eid))?.value, 'fifth')
  assertEquals((await vault.trash()).map((v) => v.handle), [
    'first',
    'fourth',
    'third',
    'second',
  ])
})

test('a lost vault batch reply cannot repeat either key’s rotation', async () => {
  let db = d1(), k = await key(), time = clock()
  let other = d1Vault(db, k, time)
  let afterCommit: (() => Promise<void>) | undefined
  let vault = d1Vault(
    {
      ...db,
      batch: async (statements) => {
        let answer = await db.batch(statements)
        if (afterCommit) {
          let later = afterCommit
          afterCommit = undefined
          await later()
          throw lost()
        }
        return answer
      },
    },
    k,
    time,
  )
  let entries = (value: string) =>
    ['first', 'second'].map((eid) => [eid, { handle: eid, value }] as const)
  await vault.sealMany(entries('original'))
  afterCommit = () => other.seal('first', { handle: 'first', value: 'later' })
  let saving = vault.sealMany(entries('rotation'))
  await until(time.pending)
  await time.advance(100)
  assertEquals((await saving).map((r) => r.status), ['fulfilled', 'fulfilled'])
  assertEquals((await vault.read('first'))?.value, 'later')
  assertEquals((await vault.read('second'))?.value, 'rotation')
  assertEquals((await vault.trash()).map((t) => t.eid).sort(), [
    'first',
    'first',
    'second',
  ])
})

test('a rejected vault statement leaves its independent peer saved', async () => {
  let db = d1()
  let vault = d1Vault({
    ...db,
    batch: (statements) =>
      db.batch(
        statements.map((s) =>
          s.params.includes('refused')
            ? db.prepare('select * from no_such_table')
            : s
        ),
      ),
  }, key())
  let results = await vault.sealMany([
    ['kept', { handle: 'one', value: 'first' }],
    ['refused', { handle: 'two', value: 'second' }],
  ])
  assertEquals(results.map((r) => r.status), ['fulfilled', 'rejected'])
  assertEquals((await vault.read('kept'))?.value, 'first')
  assertEquals(await vault.read('refused'), undefined)
})

test('D1 retains rotations and dropped credentials, restoring and purging only chosen versions', async () => {
  let { vault } = setup()
  let eid = secretEid('retained')
  await vault.seal(eid, { name: 'retained', handle: 'same', value: 'first' })
  await vault.seal(eid, { name: 'retained', handle: 'same', value: 'second' })
  await vault.drop(eid)
  assertEquals(await vault.read(eid), undefined)
  let trash = (await vault.trash()).reverse()
  assertEquals(trash.length, 2)
  assert(trash.every((v) => !('value' in v)))
  assertEquals((await vault.past(trash[0].id))?.value, 'first')
  assertEquals(await vault.past('unknown'), undefined)
  assertEquals(await vault.read(eid), undefined)
  assertEquals(await vault.trash(), [...trash].reverse())
  await vault.restore(trash[0].id)
  assertEquals((await vault.read(eid))?.value, 'first')
  await vault.restore(trash[1].id)
  assertEquals((await vault.read(eid))?.value, 'second')
  let [displaced] = await vault.trash()
  await vault.purge(displaced.id)
  assertEquals(await vault.trash(), [])
  assertEquals((await vault.read(eid))?.value, 'second')
})

// Everything a vault answers for its secrets, and the sentinel of each.
let whole = async (vault: Vault) => ({
  all: (await vault.all()).sort(([a], [b]) => a < b ? -1 : 1),
  sentinels: await Promise.all(['A', 'B'].map((n) => sentinelOf(vault, n))),
})

// A vault, its export to two owners, and what it held.
let drill = async () => {
  let db = d1()
  let was = await key()
  let vault = d1Vault(db, was)
  await vault.seal(secretEid('A'), {
    name: 'A',
    handle: 'yak_secret_a',
    value: 'first',
    terms: { hosts: ['api.example.com'] },
  })
  await vault.seal(secretEid('B'), {
    name: 'B',
    handle: 'yak_secret_b',
    value: 'sécond',
  })
  let owners = [await generateIdentity(), await generateIdentity()]
  let text = await exported(
    vault,
    await Promise.all(owners.map(identityToRecipient)),
  )
  return { db, was, owners, text, held: await whole(vault) }
}

let lostDatabase = await drill()
test('a vault whose database is lost comes back whole from its export', async () => {
  let { was, owners, text, held } = lostDatabase
  let vault = d1Vault(d1(), was)
  await restored(vault, text, owners[0])
  assertEquals(await whole(vault), held)
})

let lostKey = await drill()
test('a vault whose key is lost comes back whole under a new one, and the old key opens nothing', async () => {
  let { db: old, was, owners, text, held } = lostKey
  let now = await key()
  await assertRejects(() => d1Vault(old, now).all())
  // Into a new database: the old one's rows open under no key anyone has.
  let db = d1()
  await restored(d1Vault(db, now), text, owners[0])
  // As another isolate reads it, with nothing remembered.
  assertEquals(await whole(d1Vault(db, now)), held)
  await assertRejects(() => d1Vault(db, was).salt())
  await assertRejects(() => d1Vault(db, was).read(secretEid('A')))
  await assertRejects(() => d1Vault(db, was).read(secretEid('B')))
})

let lostBoth = await drill()
test('a vault whose database and key are lost comes back whole, for any one owner', async () => {
  let { was, owners, text, held } = lostBoth
  let db = d1()
  let now = await key()
  await restored(d1Vault(db, now), text, owners[1])
  assertEquals(await whole(d1Vault(db, now)), held)
  await assertRejects(() => d1Vault(db, was).salt())
  await assertRejects(() => d1Vault(db, was).read(secretEid('A')))
  await assertRejects(() => d1Vault(db, was).read(secretEid('B')))
})

test('an export opens for nobody but its recipients, and writes nothing for them', async () => {
  let { text } = lostBoth
  let vault = d1Vault(d1(), key())
  await assertRejects(async () =>
    await restored(vault, text, await generateIdentity())
  )
  assertEquals(await vault.all(), [])
})

let past = { handle: 'a', value: 'old' }
let later = { handle: 'a', value: 'new' }

// A vault whose batches can reach D1 late, or again, as a retry's do.
let resending = () => {
  let db = d1(), time = clock()
  let last: Parameters<typeof db.batch>[0], lost = false
  let vault = d1Vault(
    {
      ...db,
      batch: (statements) => {
        last = statements
        if (!lost) return db.batch(statements)
        lost = false
        return Promise.resolve([])
      },
    },
    key(),
    time,
  )
  return {
    vault,
    time,
    sent: () => last,
    resend: db.batch,
    // The next batch is still on its way when its caller goes on.
    lose: () => lost = true,
  }
}

let early = resending()
test('a seal begun before an erase cannot bring a reused eid back', async () => {
  let { vault, time, resend, sent, lose } = early
  await vault.salt()
  lose()
  await vault.seal('x', past, { reused: true })
  let begun = sent()
  await time.advance(1)
  await vault.erase(['x'])
  await resend(begun)
  assertEquals(await vault.read('x'), undefined)
  await vault.seal('x', later, { reused: true })
  assertEquals(await vault.read('x'), later)
})

let twice = resending()
test('an erase that arrives twice leaves what a reused eid was given since', async () => {
  let { vault, resend, sent } = twice
  await vault.seal('x', past, { reused: true })
  await vault.erase(['x'])
  let erase = sent()
  await vault.seal('x', later, { reused: true })
  await resend(erase)
  assertEquals(await vault.read('x'), later)
})

let named = d1Vault(d1(), key())
test('erasing named values leaves the one saved since', async () => {
  await named.seal('x', past)
  let values = await named.digests(['x'])
  await named.seal('x', later)
  await named.eraseValues(values)
  assertEquals(await named.trash(), [])
  assertEquals(await named.read('x'), later)
})
