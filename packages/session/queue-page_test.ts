// The Queue page drawn through the inspector contract Browse uses.
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import { equal, ok, test } from '@yaks/testing'
import type { Answer, Bundle, Io } from '@yaks/inspect'
import { loadVocab } from '@yaks/vocab'
import { sessionDoc } from './comp.ts'
import { queueViews } from './queue-page.ts'

let now = Date.now()
let wait = (eid: string, urgency: number, seen = now): Bundle => ({
  entity: { eid },
  session: { task: `${eid}-task` },
  room_wait: {
    at: new Date(now - 60_000).toISOString(),
    seen: new Date(seen).toISOString(),
    lane: 'strong code',
    urgency,
    reason: 'No subscription has verified room.',
  },
})
let drawn = (waits: Answer) => {
  let io = {
    vocab: loadVocab([sessionDoc]),
    ask: () => ({}),
    get: () => undefined,
    link: (id: string) => `/${id}`,
    name: (id: string) => id,
    when: (at: string) => at,
  } as unknown as Io
  let e = { entity: { eid: 'queue' } }
  let page = h(queueViews[0].Render, { e, got: { waits }, io, ctx: {} })
  return parseHTML(`<main>${renderToStaticMarkup(page)}</main>`).document
}
let full = drawn({
  ready: true,
  rows: [wait('later', 4), wait('bug', 0), wait('gone', 0, now - 3_600_000)],
})
let empty = drawn({ ready: true, rows: [] })
let loading = drawn({ ready: false, rows: [] })
let failed = drawn({ ready: true, rows: [], error: 'refused' })

test('the page lists what still waits, the next to start first', () => {
  let rows = [...full.querySelectorAll('[data-wait]')]
  equal(rows.map((r) => r.getAttribute('data-wait')), ['bug', 'later'])
  ok(rows[0].textContent?.includes('a bug a person met'))
})
test('an empty queue, a slow one and a refused one read differently', () => {
  ok(empty.querySelector('[role=status]'))
  equal(loading.querySelector('[role=alert]'), null)
  equal(failed.querySelector('[role=alert]')?.textContent, 'refused')
})
