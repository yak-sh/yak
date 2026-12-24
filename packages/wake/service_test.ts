// The service looks at a subscription because something it reads was written,
// in this process or, through the host's feed, in another.
import { equal, test, until } from '@yaks/testing'
import { type Feed, service } from './service.ts'
import { store, woken } from './testing.ts'
import { moved } from './watch.ts'

test('a commit fires the subscription whose rows it changed, and no other', async () => {
  let g = woken(store())
  await g.apply([
    { entity: { eid: 'plants' }, wake: {}, watch: { query: '.plant' } },
    { entity: { eid: 'entries' }, wake: {}, watch: { query: '.entry' } },
  ])
  let feed: Feed = () => () => {}
  let stop = new AbortController()
  let running = service({ graph: g, feed }, {}, stop.signal)
  try {
    await g.apply([{ entity: { eid: 'fern' }, plant: { name: 'fern' } }])
    equal([...await moved(g)], ['plants'])
    await until(async () => !!(await g.get(['plants']))[0].fired)
    equal((await g.get(['entries']))[0].fired, undefined)
    equal([...await moved(g)], [])
  } finally {
    stop.abort()
    await running
  }
})
