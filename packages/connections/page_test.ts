// What the Connections page's script watches and writes, over the server's one
// page door.
import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import {
  actedOf,
  connectionsPage,
  pageOf,
  pageRow,
} from './connections-page.ts'
import {
  connections,
  connectionsViewOf,
  SPACE,
} from './connections_fixture_test.ts'
import { pageClient, type Send } from './page.ts'

let row = (ask: string, on = true) =>
  pageRow(SPACE, ask, { ...connections(), on })
let first = { view: { ...connectionsViewOf(), ask: '' }, rows: [row('')] }

test('the first answer is shown without asking again, and another ask is read', async () => {
  let sent: unknown[] = []
  let send: Send = (body) => {
    sent.push(body)
    return Promise.resolve({ ...first, rows: [row('q=mail')] })
  }
  let client = pageClient(first, send)
  equal(client.watch(connectionsPage(SPACE, '')).value, first.rows)
  equal(sent, [])
  let found = client.watch(connectionsPage(SPACE, 'q=mail'))
  let heard = new Promise<Bundle[]>((done) => found.subscribe(done))
  equal(await heard, [row('q=mail')])
  equal(sent, [{ ask: 'q=mail' }])
})

test('a press answers what came of it and redraws the page it was made on', async () => {
  let client = pageClient(
    first,
    () =>
      Promise.resolve({
        ...first,
        rows: [row('', false)],
        acted: { say: 'Disconnected.' },
      }),
  )
  let watch = client.watch(connectionsPage(SPACE, ''))
  let answer = await client.mutate([{
    entity: { eid: 'press' },
    connectionAct: { space: SPACE, page: '/connections', form: { do: 'x' } },
  }])
  equal(actedOf(answer)?.say, 'Disconnected.')
  equal(pageOf(watch.value)?.on, false)
})

test('a read the server refuses keeps the last rows and says so', async () => {
  let client = pageClient(first, () => Promise.reject(new Error('Away')))
  let watch = client.watch(connectionsPage(SPACE, ''))
  await client.reread()
  equal([watch.value, watch.refused], [first.rows, 'Away'])
})
