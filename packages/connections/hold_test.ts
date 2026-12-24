// A brokered grant held for the account that approved it (`settle`) lapses a
// day after it was held, whether or not anyone reads the connection again:
// its expiry is stored work written with the hold, and a press of the mailed
// link after the day connects nothing.

import { line } from '@yaks/query'
import { clock, test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Comp, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { effectDoc, effects as pool } from '@yaks/effects'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { brokerKey } from './brokers.ts'
import { holds } from './answers.ts'
import {
  approve,
  connectionsDoc,
  type Ctx,
  disconnect,
  install,
  type Integration,
  need,
  settle,
} from './mod.ts'
import { effects, purgingCredential } from './effects.ts'

let DAY = 86_400_000

let here: VocabDoc = {
  $defs: {
    space: { component: true, type: 'object', properties: {} },
    person: { component: true, type: 'object', properties: {} },
    app: { component: true, type: 'object', properties: {} },
  },
}
let vocab = loadVocab(
  [here, edgeDoc, secretsDoc, effectDoc, connectionsDoc],
  [edgeKeywords],
)

let MAIL: Integration = {
  name: 'mail',
  authorize: 'https://auth.example/authorize',
  token: 'https://auth.example/token',
  client: 'example',
  broker: { name: 'nango', integration: 'google-mail' },
  hosts: ['mail.example'],
}

// Nango holding grant n1, approved by bob for a connect ann began, as much of
// it as `settle` and `approve` ask; `asked` lists each request it was sent,
// and `down` makes it answer 503 to each.
let nango = (eid: () => string) => {
  let asked: string[] = [], at = { down: false, unnamed: false }
  let routes = (): Record<string, [number, unknown]> => ({
    'GET /connections?': [200, {
      connections: [{
        connection_id: 'n1',
        provider_config_key: 'google-mail',
        tags: { end_user_id: eid(), end_user_email: 'ann@example.com' },
      }],
    }],
    'GET /connections/n1': [200, {
      connection_config: at.unnamed ? {} : { emailAddress: 'bob@example.com' },
      credentials: { access_token: 'T1' },
    }],
    'DELETE /connections/n1': [200, {}],
  })
  let fetch = (url: RequestInfo | URL, init?: RequestInit) => {
    let u = new URL(String(url))
    let said = `${init?.method ?? 'GET'} ${u.pathname}${u.search}`
    asked.push(said)
    let all = routes()
    let route = Object.keys(all).find((r) => said.startsWith(r))
    let [status, body] = at.down ? [503, {}] : route ? all[route] : [404, {}]
    return Promise.resolve(Response.json(body, { status }))
  }
  return { fetch: fetch as typeof globalThis.fetch, asked, at }
}

let FORGOT = 'DELETE /connections/n1?provider_config_key=google-mail'

// A connection held for bob, in a graph that keeps a durable effect pool on
// a clock the test moves.
let held = async (owner: 'space' | 'person' = 'space') => {
  let time = clock(Date.parse('2026-12-01T00:00:00Z'))
  let vault = ramVault()
  let eid = ''
  let broker = nango(() => eid)
  let writer = pool(vocab, { owes: 'declared' })
  let g = graph({
    storage: ram(vocab),
    vocab,
    plugins: [
      secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
      edges(vocab),
      writer,
    ],
  })
  await g.apply([{ entity: { eid: owner }, [owner]: {} }, {
    entity: { eid: 'app' },
    app: {},
  }])
  await g.apply([...await install(g.read, [MAIL]), brokerKey('nango', 'nk')], {
    trusted: true,
  })
  let [made] = await g.apply(
    await need(g.read, { owner, app: 'app', integration: 'mail' }),
  )
  eid = made.entity.eid
  let c: Ctx = { graph: g, vault, fetch: broker.fetch, now: time.now }
  let [hold] = await settle(c, eid)
  assertEquals((hold.approving as Comp).id, 'n1')
  let worker = pool(vocab, {
    defer: true,
    clock: { now: time.now, after: time.after },
    write: (bs) => g.apply(bs, { trusted: true }),
    report: () => {},
  })
  worker.handle(
    effects({ graph: g, vault, fetch: broker.fetch, now: time.now }),
  )
  let row = async () => (await g.read(line`.entity.eid=${eid}&*`))[0]
  let mark = async () => (await row()).approving
  let holding = async () => holds(await row())
  let work = () => worker.work(g, undefined, 1)
  return { g, c, eid, time, worker, work, vault, broker, mark, holding }
}

test('a held grant nobody reads is forgotten at the broker a day after it was held', async () => {
  let { time, work, broker, mark } = await held()
  await work()
  await time.advance(DAY - 1)
  await work()
  assert(!broker.asked.includes(FORGOT))
  await time.advance(1)
  await work()
  assert(broker.asked.includes(FORGOT))
  assertEquals(await mark(), undefined)
})

test('disconnecting during a hold forgets the held grant at the broker', async () => {
  let { g, c, eid, broker } = await held()
  await disconnect(c, eid)
  assertEquals(await g.read(line`.entity.eid=${eid}&.connection`), [])
  assert(broker.asked.includes(FORGOT))
})

test('a broker that does not answer is asked again an hour later', async () => {
  let { time, work, broker, mark } = await held()
  await work()
  broker.at.down = true
  await time.advance(DAY)
  await work()
  assert(broker.asked.includes(FORGOT))
  assert(await mark())
  broker.at.down = false
  await time.advance(3_600_000)
  await work()
  assertEquals(await mark(), undefined)
})

test('a hold written before its lapse was owed lapses once a process starts', async () => {
  let { g, time, worker, work, broker, mark } = await held()
  let owed = await g.read('.effect')
  await g.apply(owed.map((b) => ({ entity: b.entity, $delete: true })), {
    trusted: true,
  })
  await time.advance(DAY)
  await work()
  assert(await mark())
  await worker.startup(g)
  await work()
  await work()
  assert(broker.asked.includes(FORGOT))
  assertEquals(await mark(), undefined)
})

test('the mailed link pressed after the day connects nothing, and forgets the grant', async () => {
  let { c, eid, time, broker, mark, holding } = await held()
  await time.advance(DAY)
  assertEquals(await approve(c, eid, 'n1'), [])
  assertEquals(await holding(), false)
  assert(broker.asked.includes(FORGOT))
  assertEquals(await mark(), undefined)
})

test('a hold answered within the day connects', async () => {
  let { c, eid, time, holding } = await held()
  await time.advance(DAY - 1)
  assert((await approve(c, eid, 'n1')).length)
  assertEquals(await holding(), true)
})

// The service was asked whose the grant is when it was held; confirming it
// asks no second time, as reading Gmail's profile again cost a quarter of a
// second of the press (bug ba66235d).
test('a confirmed hold is connected as the account it was held for', async () => {
  let { g, c, eid, broker } = await held()
  broker.at.unnamed = true
  assert((await approve(c, eid, 'n1')).length)
  let [b] = await g.read(line`.entity.eid=${eid}&.connection`)
  assertEquals((b.connection as Comp).account, 'bob@example.com')
})

// A connection that goes for good takes what the broker holds for it: the
// held grant whenever its row dies, the kept one once nothing can restore it.
let erased = (g: Awaited<ReturnType<typeof held>>['g']) =>
  g.apply([{ entity: { eid: 'space' }, tombstone: {} }])
let forgot = (asked: string[]) => asked.filter((a) => a == FORGOT).length

test('erasing the space forgets the grant held for its approver', async () => {
  let { g, work, broker } = await held()
  await erased(g)
  await work()
  await work()
  assert(broker.asked.includes(FORGOT))
})

test('erasing the space forgets the grant its connection kept', async () => {
  let { g, c, eid, work, broker } = await held()
  assert((await approve(c, eid, 'n1')).length)
  await erased(g)
  await work()
  await work()
  assert(broker.asked.includes(FORGOT))
})

test('a disconnect keeps the grant its connection kept, for restoring', async () => {
  let { c, eid, work, broker } = await held()
  assert((await approve(c, eid, 'n1')).length)
  let since = broker.asked.length
  await disconnect(c, eid)
  await work()
  await work()
  let asked = broker.asked.slice(since)
  assert(asked.some((a) => a.startsWith('GET /connections?')))
  assert(!asked.includes(FORGOT))
})

test('a broker down during a disconnect forgets the held grant once it answers', async () => {
  let { g, c, eid, time, work, broker } = await held()
  broker.at.down = true
  await disconnect(c, eid)
  assertEquals(await g.read(line`.entity.eid=${eid}&.connection`), [])
  await work()
  await work()
  broker.at.down = false
  await time.advance(3_600_000)
  await work()
  await work()
  assertEquals(forgot(broker.asked), 2)
})

let disconnected = async (owner: 'space' | 'person' = 'space') => {
  let s = await held(owner)
  await approve(s.c, s.eid, 'n1')
  let saved = (await s.c.vault.read(s.eid))!
  await disconnect(s.c, s.eid)
  await s.work()
  await s.work()
  assertEquals(forgot(s.broker.asked), 0)
  let versions = () =>
    s.vault.trash().filter((t) => t.eid == s.eid).map((t) => t.id)
  let purge = (version: string) =>
    s.g.apply(purgingCredential(s.eid, version, saved, 'nango'), {
      trusted: true,
    })
  return { ...s, saved, versions, purge }
}

for (let owner of ['space', 'person'] as const) {
  test(`erasing a ${owner} forgets its previously disconnected grant`, async () => {
    let { g, work, broker, versions, vault, eid } = await disconnected(owner)
    assertEquals(versions().length > 0, true)
    await g.apply([{ entity: { eid: owner }, tombstone: {} }])
    await work()
    assertEquals(forgot(broker.asked), 1)
    // Nor does any version of its credential stay in the vault.
    assertEquals(versions(), [])
    assertEquals(vault.read(eid), undefined)
  })
}

test('a saved grant survives a partial purge and the final purge retries after the vault copy is gone', async () => {
  let { vault, eid, saved, versions, purge, work, broker, time } =
    await disconnected()
  vault.seal(eid, saved)
  vault.drop(eid)
  let [first, last] = versions()
  await purge(first)
  await work()
  assertEquals(versions(), [last])
  assertEquals(forgot(broker.asked), 0)

  broker.at.down = true
  await purge(last)
  await work()
  assertEquals(versions(), [])
  assertEquals(forgot(broker.asked), 1)
  broker.at.down = false
  await time.advance(3_600_000)
  await work()
  assertEquals(forgot(broker.asked), 2)
})

test('purging a saved version keeps the grant of a restored connection', async () => {
  let { g, eid, saved, versions, purge, work, broker } = await disconnected()
  let [version] = versions()
  // Deletions saved in one millisecond come in either order.
  let [row] = (await g.storage.trash!([eid])).flatMap((t) => t.bundles)
    .filter((b) => b.entity.eid == eid && b.connection)
  await purge(version)
  await g.apply([{
    entity: { eid },
    connection: row.connection,
    secret: { ...(row.secret as Comp), value: saved.value },
  }], { trusted: true })
  await work()
  assertEquals(versions(), [])
  assertEquals(forgot(broker.asked), 0)
})
