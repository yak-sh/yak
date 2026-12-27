import { answering } from '@yaks/api/routed'
import { equal, test } from '@yaks/testing'
import { storeDoors, type StoreDoorsHost } from './store-doors.ts'

let ask = (method: string, path: string, kernel = true, body?: unknown) =>
  new Request(`http://store${path}`, {
    method,
    headers: kernel ? { 'x-yak-kernel': '1' } : {},
    ...body ? { body: JSON.stringify(body) } : {},
  })

let hosted = ({ name = 'ada/notes', owed = false } = {}) => {
  let did: string[] = []
  let act = (what: string) => () => {
    did.push(what)
    return Promise.resolve(new Response(what))
  }
  let host = {
    name: () => name,
    read: (key: string) => key == 'name' ? name : key == 'kind' ? 'app' : null,
    erase: act('erase'),
    recover: act('recover'),
    restart: act('restart'),
    arm: act('arm'),
    expiry: {
      read: () => undefined,
      keep: ({ at }: { at: number }) => act(`expires ${at}`)(),
    },
    move: {
      moves: () => ({
        owed: () => owed,
        standings: () => [],
        rehearsed: (mark: string | null) => ({ rules: [], next: mark }),
      }),
      owing: () => {},
      owed: () => false,
      wake: act('wake'),
      beside: () => [],
      alarm: () => Promise.resolve(0),
      mourned: () => Promise.resolve(null),
    },
  } as unknown as StoreDoorsHost
  let doors = storeDoors(host)
  return { did, answer: (request: Request) => answering(doors, request) }
}

test('a visitor reaches none of the doors that end, restore or move a store', async () => {
  let { did, answer } = hosted({ owed: true })
  for (
    let [method, path] of [
      ['DELETE', '/'],
      ['POST', '/restore'],
      ['POST', '/restart'],
      ['POST', '/alarm'],
      ['POST', '/move'],
      ['GET', '/writes'],
      ['POST', '/call'],
    ]
  ) equal((await answer(ask(method, path, false)))?.status, 404)
  equal(did, [])
})

test('the kernel ends a store, and a read of its root is left to the store', async () => {
  let { did, answer } = hosted()
  equal(await answer(ask('GET', '/')), null)
  await answer(ask('DELETE', '/'))
  equal(did, ['erase'])
})

test('a move wakes only a store that owes one', async () => {
  let idle = hosted(), owing = hosted({ owed: true })
  let said = await (await idle.answer(ask('POST', '/move')))?.json()
  equal(said, {
    store: 'ada/notes',
    kind: 'app',
    rules: [],
    alarm: '1970-01-01T00:00:00.000Z',
    mourned: null,
  })
  await owing.answer(ask('POST', '/move'))
  equal([idle.did, owing.did], [[], ['wake']])
})

test('a rehearsal names its rule and wakes nothing', async () => {
  let { did, answer } = hosted({ owed: true })
  let said = await answer(ask('POST', '/move?rehearse=1&rule=lens/1'))
  equal(await said?.json(), { store: 'ada/notes', rules: [], next: 'lens/1' })
  equal(did, [])
})

test('only a preview keeps an end', async () => {
  let app = hosted(), preview = hosted({ name: 'preview/ada' })
  let end = () => ask('POST', '/expires', true, { at: 5 })
  equal((await app.answer(end()))?.status, 404)
  equal((await preview.answer(end()))?.status, 200)
  equal([app.did, preview.did], [[], ['expires 5']])
})
