// What a space's kernel asks its Operator by `/operator/*`: who is let in, and
// that a write's alarm is kept before it is answered.
import type { Space } from '@yaks/platform/directory-types'
import { cleanup, equal, test, until } from '@yaks/testing'
import { installPair, made } from '../workerd/testing.ts'
import type { Lent } from './routes.ts'
import { operatorMemory } from './testing.ts'

let space = { eid: crypto.randomUUID(), slug: 'ada' } as unknown as Space
let writer = crypto.randomUUID()

// A store of its own for each case, and what its host was asked in order.
let opened = (own: Partial<Lent> = {}) => {
  let store = operatorMemory()
  let did: string[] = []
  store.lend({
    store,
    armed: () => {
      did.push('armed')
      return Promise.resolve()
    },
    at: (eid) => Promise.resolve(eid == space.eid ? space : null),
    seat: (_space, person) => ({
      space,
      role: person == writer ? 'owner' : null,
    }),
    takes: () => Promise.resolve(true),
    threaded: () => false,
    tell: (_space, event) => {
      did.push(`told ${event.words}`)
      return Promise.resolve()
    },
    heard: (held) => {
      did.push(`heard ${held.role}`)
      return Promise.resolve(Response.json({}, { status: 202 }))
    },
    call: () => Promise.resolve(void did.push('called')),
    ...own,
  } as Lent)
  let ask = async (
    name: string,
    headers: Record<string, string> = {},
    body: unknown = {},
  ) => {
    let answer = await store.handler!(
      new Request(`https://store/operator/${name}`, {
        method: 'POST',
        headers: { 'x-yak-kernel': '1', 'x-space-eid': space.eid, ...headers },
        body: JSON.stringify(body),
      }),
    )
    await answer.body?.cancel()
    return answer.status
  }
  return { ask, did }
}

let refusals = opened()
test('a door answers only the kernel, for a space it names', async () => {
  let { ask, did } = refusals
  equal(await ask('tell', { 'x-yak-kernel': '' }), 403)
  equal(await ask('tell', { 'x-space-eid': '' }), 403)
  equal(did, [])
})

let telling = opened()
test("a write's alarm is kept before the write is answered", async () => {
  let { ask, did } = telling
  equal(await ask('tell', {}, { to: writer, words: 'Bo joined.' }), 200)
  equal(did, ['told Bo joined.', 'armed'])
})

let seats = opened()
test('words asked for a person need their seat in the space', async () => {
  let { ask, did } = seats
  let words = { say: 'Hello', request: { channel: 'email' } }
  equal(await ask('receive', {}, words), 401)
  let other = { 'x-yak-person': crypto.randomUUID() }
  equal(await ask('receive', other, words), 403)
  equal(did, [])
  equal(await ask('receive', { 'x-yak-person': writer }, words), 202)
  equal(did, ['heard owner'])
})

let calls = opened()
test('a call is carried for a space that stands, and the line of any other is closed', async () => {
  cleanup(installPair())
  let { ask, did } = calls
  equal(await ask('call'), 101)
  await until(() => did.length == 1)
  equal(did, ['called'])
  equal(await ask('call', { 'x-space-eid': crypto.randomUUID() }), 101)
  let line = made.at(-1)![1]
  await until(() => line.closed != undefined)
  equal(line.closed, 1011)
  equal(did, ['called'])
})

test('a browser call is answered only on a socket', async () => {
  equal(await calls.ask('voice', { 'x-yak-person': writer }), 426)
})
