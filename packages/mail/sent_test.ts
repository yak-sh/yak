// What a person was sent: the read every send path shows its writer first.

import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { clubhouse } from './testing.ts'
import { review, seal, seen, sentTo, told } from './sent.ts'

let NOW = '2026-12-12T21:00:00.000Z'

// A letter to Ana's address row, `hours` before NOW.
let to = (eid: string, hours: number, o: Record<string, unknown> = {}) => ({
  entity: { eid },
  doc: { title: eid, body: `about ${eid}` },
  mail: { from: 'hello@books.example', at: ago(hours), ...o },
  deliver: { to: 'ana-at' },
})
let from = (eid: string, hours: number): Bundle => ({
  entity: { eid },
  doc: { title: `Re: ${eid}`, body: 'thanks' },
  mail: {
    from: 'ana@x.example',
    to: 'hello@books.example',
    at: ago(hours),
    message_id: `${eid}@x.example`,
  },
})
let ago = (hours: number) =>
  new Date(Date.parse(NOW) - hours * 36e5).toISOString()

let shelf = async (rows: Bundle[]) => {
  let { g } = clubhouse()
  await g.apply([
    { entity: { eid: 'ana-at' }, email: { address: 'ana@x.example' } },
    // a second row wearing her address, as an app's own copy of her
    { entity: { eid: 'ana' }, email: { address: 'ana@x.example' } },
    { entity: { eid: 'bo' }, email: { address: 'bo@x.example' } },
    ...rows,
  ], { trusted: true })
  return g
}
let eids = (h: { rows: Bundle[] }) => h.rows.map((b) => b.entity.eid)

test('a history is what she was sent, with replies, oldest first, across every row wearing her address', async () => {
  let g = await shelf([
    to('old', 24 * 30),
    to('b', 5),
    from('reply', 4),
    to('a', 50),
    { ...to('bos', 1), deliver: { to: 'bo' } },
    { ...to('by-address', 2), deliver: { to: 'ana' } },
  ])
  let h = await sentTo(g, ['ana'], { now: NOW })
  equal(eids(h), ['old', 'a', 'b', 'reply', 'by-address'])
  equal(eids(await sentTo(g, ['ana@x.example'], { now: NOW })), eids(h))
})

test('a history reaches back a week, or to her tenth-last message if that is further', async () => {
  let span = (n: number, every: number) =>
    Array.from({ length: n }, (_, i) => to(`m${i}`, every * (n - i)))
  let quiet = span(12, 24 * 3)
  equal(
    eids(await sentTo(await shelf(quiet), ['ana'], { now: NOW })),
    quiet.slice(2).map((b) => b.entity.eid),
  )
  let busy = [to('old', 24 * 8), ...span(12, 1)]
  equal(
    eids(await sentTo(await shelf(busy), ['ana'], { now: NOW })),
    busy.slice(1).map((b) => b.entity.eid),
  )
})

test('a previously stored RFC 5322 date is normalized for history display and ordering', async () => {
  let history = await sentTo(
    await shelf([
      to('old-raw', 20, { at: 'Tue, 17 Nov 2026 08:49:44 -0500' }),
      to('new', 5),
    ]),
    ['ana'],
    { now: NOW },
  )
  equal(eids(history), ['old-raw', 'new'])
  equal(told(history).startsWith('2026-11-17 13:49'), true)
})

test('a stored RFC 5322 date older than the span is left out of a busy history', async () => {
  let busy = Array.from({ length: 12 }, (_, i) => to(`busy-${i}`, 12 - i))
  let raw = to('old-raw', 0, { at: 'Tue, 17 Nov 2026 08:49:44 -0500' })
  equal(
    eids(await sentTo(await shelf([raw, ...busy]), ['ana'], { now: NOW })),
    busy.map((b) => b.entity.eid),
  )
})

test('nothing sent is nothing to read; a history is read once its seal comes back', async () => {
  let g = await shelf([to('b', 5)])
  let empty = await sentTo(g, ['bo'], { now: NOW })
  equal([eids(empty), seen(empty, undefined)], [[], true])
  let h = await sentTo(g, ['ana'], { now: NOW })
  equal([seen(h, undefined), seen(h, seal(h))], [false, true])
  let text = review(h, 'to ana · hi')
  // A long history reaches a model shortened to its opening (@yaks/context
  // keeps 256 characters of a string), so the mark leads.
  equal(text.slice(0, 256).includes(`seen="${seal(h)}"`), true)
  equal(
    text.includes('to them · letter b · from hello@books.example · b'),
    true,
  )
})

let credentials = await shelf([
  to('notice', 1000),
  {
    ...to('marked', 2, { sign_in: true }),
    doc: { title: 'New sign-in template', body: 'private link' },
  },
  {
    ...to('legacy', 3),
    doc: { title: '123456 is your yaks.app code', body: 'old private link' },
  },
  {
    ...to('shop', 4),
    doc: { title: '234567 is your Shop sign-in code', body: 'shop link' },
  },
  {
    ...to('contact', 5),
    doc: {
      title: '345678 is your yaks.app contact code',
      body: 'contact code',
    },
  },
])

test('marked and legacy code letters never enter the history or count toward its window', async () => {
  let history = await sentTo(credentials, ['ana'], { now: NOW, last: 1 })
  equal(eids(history), ['notice'])
})
