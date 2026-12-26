// What a person asks of their space's Operator through its object: their seat
// lets them in, only the kernel's mark sends words as theirs, and one read
// asked twice at once is drawn once.
import { queryMemory } from '@yaks/durable-object'
import type { Space } from '@yaks/platform/directory-types'
import { equal, test } from '@yaks/testing'
import { state } from '../durable-object/testing.ts'
import { type OperatorApi, operatorApi } from './operator-api.ts'
import { KEPT } from './operator-kernel-marks.ts'
import { personDoor, type PersonLent } from './operator-person-door.ts'
import { operatorSend } from './operator-send.ts'
import { operatorMemory } from './testing.ts'

let id = () => crypto.randomUUID()
let ada = id()
let space = { eid: id(), slug: 'ada' } as unknown as Space

// An object's door over a store of its own, and what its host was asked.
let opened = (own: Partial<PersonLent> = {}) => {
  let store = operatorMemory()
  let did: string[] = []
  let read = {
    store,
    named: () => Promise.resolve(null),
    door: operatorApi(store, state(), { seat: () => Promise.resolve('owner') }),
  }
  let memory = {}
  let door = personDoor({
    open: () => Promise.resolve(read),
    armed: () => undefined,
    seat: (_space, person) => ({
      space,
      role: person == ada ? 'owner' : null,
    }),
    reads: queryMemory(() => memory, (answer, release) => {
      release()
      return answer
    }),
    threaded: () => false,
    mentions: () => Promise.resolve(undefined),
    took: (turn) => void did.push(`took ${turn}`),
    ...own,
  } as PersonLent)
  let ask = (
    path: string,
    body: unknown,
    headers = {},
    person = ada,
    joined?: () => void,
  ) => {
    let request = new Request(`https://builder/api${path}`, {
      method: 'POST',
      headers: {
        'x-space-eid': space.eid,
        'x-yak-person': person,
        ...headers,
      },
      body: JSON.stringify(body),
    })
    // The door reads the signal as it joins a shared read.
    if (joined) {
      let { signal } = request
      Object.defineProperty(request, 'signal', {
        get: () => (joined(), signal),
      })
    }
    return door.answer(request, { arrived: 0, cold: false })
  }
  return { ask, did }
}

let sends = opened()
test("words are sent as a person's only on the kernel's own write", async () => {
  let { ask, did } = sends
  let sending = { id: id(), say: 'Hello', request: { channel: 'chat' } }
  let rows = operatorSend(ada, sending)
  equal((await ask('/apply', rows)).status, 403)
  equal(did, [])
  equal((await ask('/apply', rows, { [KEPT]: '1' })).status, 200)
  // The same words again are the ones already taken in.
  equal((await ask('/apply', rows, { [KEPT]: '1' })).status, 200)
  equal(did, [`took ${sending.id}`])
})

let drawn = 0
let gate = Promise.withResolvers<void>()
let reads = opened({
  // A door that only asks for the conversation, so nothing reads a request's
  // signal before the shared read it joins.
  open: () =>
    Promise.resolve({
      store: operatorMemory(),
      named: () => Promise.resolve(null),
      door: {
        answer: (_request, who) =>
          who.conversation!({ space: space.eid, page: true }),
      } as OperatorApi,
    }),
  draw: async () => {
    drawn++
    await gate.promise
    return Response.json({ title: 'Bread' })
  },
})
test('a conversation read twice at once is drawn once, for people let in', async () => {
  let { ask } = reads
  equal((await ask('/query', {}, {}, id())).status, 403)
  equal(drawn, 0)
  // The drawing ends only once both have asked for it.
  let asking = new Set<number>()
  let both = [1, 2].map((n) =>
    ask('/query', {}, {}, ada, () => {
      if (asking.add(n).size == 2) gate.resolve()
    })
  )
  let titles = await Promise.all(both.map(async (answer) => {
    return (await (await answer).json()).title
  }))
  equal(titles, ['Bread', 'Bread'])
  equal(drawn, 1)
})
