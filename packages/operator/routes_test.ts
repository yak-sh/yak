import { cleanup, equal, test } from '@yaks/testing'
import { SPACE } from './operator-seat.ts'
import { type Lent, routes } from './routes.ts'
import { operatorMemory } from './testing.ts'

let store = operatorMemory()
let ask = (path: string, body: unknown, headers: Record<string, string>) =>
  store.handler!(
    new Request(`https://store/result/${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  )
let as = (person: string) => ({ 'x-yak-kernel': '1', 'x-yak-person': person })
let ada = crypto.randomUUID(), ben = crypto.randomUUID()
let kept = await (await ask('keep', { value: { n: [1, 2] } }, as(ada))).json()

test('a kept result is read by the person the kernel names, and nobody else', async () => {
  equal(await (await ask('read', { id: kept.id }, as(ada))).json(), {
    n: [1, 2],
  })
  equal(
    await (await ask('query', { id: kept.id, query: '.n[1]' }, as(ada))).json(),
    { values: [2] },
  )
  equal(await (await ask('has', { id: kept.id }, as(ben))).json(), false)
  // A reader named in the body is not believed.
  let other = await ask('read', { id: kept.id, reader: ada }, as(ben))
  equal(other.status, 403)
  await other.body?.cancel()
})

test('a request without the kernel, or naming nobody, is refused', async () => {
  let outside = await ask('read', { id: kept.id }, { 'x-yak-person': ada })
  let nobody = await ask('read', { id: kept.id }, { 'x-yak-kernel': '1' })
  equal([outside.status, nobody.status], [403, 403])
  await outside.body?.cancel()
  await nobody.body?.cancel()
})

test("the store's routes leave its raw graph doors shut", async () => {
  let answer = await store.handler!(
    new Request('https://store/query?q=.doc', { headers: as(ada) }),
  )
  equal(answer.status, 404)
})

test("a call's line is accepted before its space is read, and then carries the call", async () => {
  let space = Promise.withResolvers<unknown>()
  let carried = Promise.withResolvers<unknown[]>()
  let accepted = 0
  let wire = {
    accept: () => void accepted++,
    send: () => {},
    close: () => {},
    addEventListener: () => {},
  }
  let lent = {
    at: () => space.promise,
    call: (at: unknown, ticket: unknown) =>
      Promise.resolve(carried.resolve([at, ticket])),
  } as unknown as Lent
  let door = routes(undefined, { lent: () => lent })
    .find((r) => r.path == '/operator/call')!
  let runtime = globalThis as { WebSocketPair?: unknown }
  runtime.WebSocketPair = function () {
    return { 0: {}, 1: wire }
  }
  cleanup(() => void delete runtime.WebSocketPair)
  let request = new Request('http://builder/operator/call', {
    headers: { [SPACE]: 's1', 'x-yak-call': '{"call":"c1"}' },
  })
  let answer = await (door.handle as (r: Request) => Promise<Response>)(request)
  equal([answer.status, accepted], [101, 1])
  space.resolve({ eid: 's1' })
  equal(await carried.promise, [{ eid: 's1' }, { call: 'c1' }])
})
