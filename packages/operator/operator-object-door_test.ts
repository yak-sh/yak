// What a space's Operator's object answers at its one door: the kernel's own
// paths only at its word, and what an answer says of the work still owed.
import { queryMemory } from '@yaks/durable-object'
import { WAKE, WARM } from '@yaks/store/door'
import { equal, test } from '@yaks/testing'
import { refuse } from '@yaks/tools/arguments'
import { state } from '../durable-object/testing.ts'
import { incarnation, OWED } from './operator-incarnation.ts'
import { objectDoor, type ObjectLent } from './operator-object-door.ts'
import { spaceOf } from './operator-root.ts'
import { CLAIM } from './operator-worker-door.ts'
import { operatorMemory } from './testing.ts'

// An object's door over a store of its own, and what the object was asked.
let opened = (own: Partial<ObjectLent> = {}) => {
  let store = operatorMemory(), ctx = state(), did: string[] = []
  let life = incarnation({
    stands: () => Promise.resolve(true),
    hold: ctx.waitUntil,
    report: (e) => {
      throw e
    },
  })
  let door = objectDoor({
    ctx: () => ctx,
    opened: () => false,
    open: () => {
      did.push('open')
      return Promise.resolve({ store })
    },
    warm: () => Promise.resolve(void did.push('warm')),
    people: {
      answer: () => {
        did.push('person')
        return Promise.resolve(Response.json([]))
      },
      stirred: () => {},
    },
    reads: queryMemory(() => ctx, (answer) => answer),
    life: () => life,
    stands: () => Promise.resolve(false),
    armed: () => Promise.resolve(void did.push('armed')),
    clock: () => ({
      renew: () => Promise.resolve(void did.push('renewed')),
      arm: () => Promise.resolve(void did.push('rung')),
    }),
    stop: () => undefined,
    revived: () => void did.push('revived'),
    wipe: () => Promise.resolve(void did.push('wiped')),
    came: () => {},
    version: () => undefined,
    ...own,
  } as unknown as ObjectLent)
  let ask = async (
    path: string,
    body: unknown = {},
    headers: Record<string, string> = { 'x-yak-kernel': '1' },
  ) => {
    let answer = await door.fetch(
      new Request(`https://builder${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
    let text = await answer.text()
    return { status: answer.status, text, headers: answer.headers }
  }
  return { ask, did, life, store, ctx }
}

let shut = opened()
test("the object's own paths answer nobody without the kernel's word", async () => {
  let { ask, did } = shut
  let paths = [WAKE, WARM, '/revive', '/wipe', '/restore', '/restart', '/copy']
  let said = await Promise.all(paths.map((path) => ask(path, {}, {})))
  equal(said.map((s) => s.status), paths.map(() => 403))
  equal((await ask(CLAIM, {}, {})).status, 404)
  equal(did, [])
})

let warmed = opened()
test('a warm start opens no store', async () => {
  equal((await warmed.ask(WARM)).status, 204)
  equal(warmed.did, ['warm'])
})

let trashed = opened()
test('workers claim no run of a space that is gone', async () => {
  equal((await trashed.ask(CLAIM)).text, '[]')
  equal(trashed.did, [])
})

let written = opened()
test("a worker's write keeps its space and its alarm before it is answered", async () => {
  let { ask, did, store } = written
  let space = crypto.randomUUID(), eid = crypto.randomUUID()
  let answer = await ask('/apply', [{
    entity: { eid },
    doc: { title: 'Kept' },
  }], {
    'x-yak-kernel': '1',
    'x-space-eid': space,
  })
  equal([answer.status, did], [200, ['open', 'armed']])
  equal(await spaceOf(store), space)
})

let revived = opened()
test('a restored object schedules its alarm again', async () => {
  equal((await revived.ask('/revive')).status, 204)
  equal(revived.did, ['revived', 'renewed', 'rung'])
})

let owing = opened()
test('an answer says the object owes work until a wake takes it up', async () => {
  let { ask, life, did, ctx } = owing
  life.owe(() => void did.push('ran'))
  let first = await ask('/api/query')
  equal([first.status, first.headers.get(OWED)], [200, '1'])
  await ask(WAKE)
  await ctx.settled()
  equal(did, ['person', 'open', 'ran'])
  equal((await ask('/api/query')).headers.get(OWED), null)
})

let failing = opened({
  people: {
    answer: () => Promise.reject(refuse('arguments', 'Say which.')),
    stirred: () => {},
  },
})
test('a refused read tells its person why, and an unknown path is no route', async () => {
  let said = await failing.ask('/api/query')
  equal([said.status, JSON.parse(said.text)], [400, {
    error: 'Refused',
    message: 'Say which.',
  }])
  equal((await failing.ask('/nowhere')).status, 404)
})
