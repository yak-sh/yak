import { equal, test, throws } from '@yaks/testing'
import { line } from '@yaks/query'
import { receive } from './operator-receive.ts'
import { operatorMemory } from './testing.ts'

let store = operatorMemory()
let [space, person, id] = [0, 1, 2].map(() => crypto.randomUUID())
let from = { space, person, channel: 'chat' as const }

test('words received are kept as one arrival, however often the request is sent', async () => {
  equal(
    await receive(store, from, 'Call the dentist\nbefore Friday', { id }),
    id,
  )
  await receive(store, from, 'Call the dentist twice', { id })
  let kept = await store.g.read(line`.operator_arrival&?doc`)
  equal(kept.map((b) => [b.entity.eid, b.doc]), [
    [id, {
      title: 'Call the dentist',
      body: 'Call the dentist\nbefore Friday',
    }],
  ])
})

test('a request with no words and no document is refused', async () => {
  await throws(() => receive(store, from, '  '), 'Say what you want done')
})
