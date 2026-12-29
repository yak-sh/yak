import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { routes } from './routes.ts'
import { boxSource, PATH } from './sent-box.ts'
import { sentTo } from './sent.ts'
import { clubhouse } from './testing.ts'

let address = 'ana@books.example'
let local = clubhouse().g
let hosted = clubhouse().g
let letter = (eid: string, to: string, day: number, sent = true): Bundle => ({
  entity: { eid },
  mail: { from: 'hello@books.example', to, at: `2026-12-${day}T12:00:00Z` },
  doc: { body: eid },
  ...sent ? { delivered: {} } : {},
})
await local.apply([
  letter('box', address, 12),
  letter('someone-else', 'bo@books.example', 13),
  letter('draft', address, 14, false),
  {
    ...letter('code', address, 15),
    doc: { title: '123456 is your yaks.app code' },
  },
], { trusted: true })
await hosted.apply([letter('operator', address, 15)], { trusted: true })
let route = routes({ graph: local }, { sentBridge: { secret: 'bridge' } })
  .find((r) => r.path == PATH)!
let source = boxSource({
  url: 'https://box.example',
  secret: 'bridge',
  fetch: (input, init) =>
    Promise.resolve(route.handle(new Request(input, init))),
}, [address])

test('the verified recipient gets their delivered box letters in the Operator history', async () => {
  let history = await sentTo([hosted, source], [address])
  equal(history.rows.map((b) => [b.entity.eid, b.doc]), [
    ['box', { body: 'box' }],
    ['operator', { body: 'operator' }],
  ])
})

test('the box does not read history for an unsigned request', async () => {
  let response = await route.handle(
    new Request(`https://box.example${PATH}`, {
      method: 'POST',
      body: JSON.stringify({ to: address }),
    }),
  )
  equal(response.status, 401)
})
