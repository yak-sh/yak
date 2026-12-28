// Work a store finds owed is taken by its worker, however much there is, and a
// run put off stays put off, with what queues behind it.
import { clock, equal, test } from '@yaks/testing'
import { takingBells } from '../../packages/effects/testing.ts'
import { bells } from './config.ts'
import { Store } from './graph.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { INSTALLS, platform, state } from './testing.ts'

let time = clock(Date.now())
let p = platform('effect-alarm', { CLOCK: time })
let name = 'ada/cookbook', ctx = state()
let took = 0
let store: Store = p.register(
  name,
  ctx,
  () =>
    new Store(
      ctx,
      takingBells(
        Object.values(bells),
        () => store,
        [...INSTALLS, 'delete_upload'],
        (effect) => void (took += +(effect == 'delete_upload')),
      ),
      undefined,
      { now: time.now },
    ),
)
let headers = {
  ...ADA_OWNS,
  'x-store': name,
  'x-yak-app': crypto.randomUUID(),
}
// More runs than one claim looks at (32). Their targets are gone, but each run
// still has to be settled.
let rows = Array.from({ length: 33 }, () => ({
  entity: { eid: crypto.randomUUID() },
  effect: {
    handler: 'delete_upload',
    target: crypto.randomUUID(),
    kind: 'removed',
    comp: 'blob',
    state: 'pending',
    attempts: 0,
  },
}))
let wrote = await store.fetch(
  new Request('http://store/apply', {
    method: 'POST',
    headers: { ...headers, 'x-yak-kernel': '1' },
    body: JSON.stringify(rows),
  }),
)
let unsettled = async () =>
  await (await store.fetch(
    new Request('http://store/query?q=.effect.handler=delete_upload', {
      headers,
    }),
  )).json()

await p.settled()
let drained = await unsettled()

test('a backlog longer than one claim reads is taken whole without advancing time', () => {
  equal(wrote.status, 200)
  equal([drained, took], [[], rows.length])
})

test('a deferred FIFO head holds back later work until it is due', async () => {
  let time = clock(Date.now())
  await using p = platform('fifo-effect-alarm', { CLOCK: time })
  let ctx = state()
  let took = 0
  let store: Store = p.register(
    name,
    ctx,
    () =>
      new Store(
        ctx,
        takingBells(
          Object.values(bells),
          () => store,
          [...INSTALLS, 'metadata_extract'],
          (effect) => void (took += +(effect == 'metadata_extract')),
        ),
        undefined,
        { now: time.now },
      ),
  )
  let now = time.now(), retry = now + 120_000
  let queued = [now - 2000, now - 1000].map((at, i) => ({
    entity: { eid: crypto.randomUUID() },
    effect: {
      handler: 'metadata_extract',
      state: 'pending',
      at: new Date(at).toISOString(),
      ...i == 0 ? { next: new Date(retry).toISOString() } : {},
    },
  }))
  let response = await store.fetch(
    new Request('http://store/apply', {
      method: 'POST',
      headers: { ...headers, 'x-yak-kernel': '1' },
      body: JSON.stringify(queued),
    }),
  )
  equal(response.status, 200)
  await p.settled()
  await time.advance(retry - now - 1)
  await p.settled()
  equal(took, 0)
  await time.advance(60_000)
  await p.settled()
  equal(took, 2)
  let left = await store.fetch(
    new Request(
      'http://store/query?q=.effect.handler=metadata_extract',
      { headers },
    ),
  )
  equal(await left.json(), [])
})
