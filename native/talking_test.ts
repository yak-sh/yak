import { equal, test } from '@yaks/testing'
import { createElement as h, useEffect, useState } from 'react'
import { disclosed } from '@yaks/ux/conversation'
import { mount, type Node } from '@yaks/native/paint'
import {
  drawnFrom,
  Talk,
  type TalkRead,
} from '@yaks/operator/operator-conversation'
import type { Lines } from '@yaks/operator/operator-draw'
import { inputOf } from '@yaks/session/intake'
import { filling, rowsOf, talking } from './talking.ts'

let beside = {
  tools: {},
  steps: {},
  details: {},
  offers: {},
  instructions: {},
  helpers: [],
}
let words = (eid: string, seq: number) => ({
  entity: { eid },
  entry: { session: 'T', seq },
  output: {},
  content: { body: `Said ${eid}` },
})
let read = (ids: string[], from: number, more = {}): TalkRead => ({
  task: 'T',
  from: String(from),
  now: '',
  pending: false,
  earlier: 0,
  lines: ids.map((id, i) => ({ id, uses: [id], seq: from + 1 + i })),
  beside,
  entries: ids.map((id, i) => words(id, from + 1 + i)),
  ...more,
})
let sent = (id: string, seq: number): Lines => ({
  ...beside,
  lines: [{ id, uses: [id] }],
  entries: [words(id, seq)],
})
let settle = () => new Promise((done) => setTimeout(done))
let saying = (n: Node): string =>
  n.kind == 'box'
    ? n.children.map(saying).join('')
    : n.kind == 'text'
    ? n.runs.map((r) => typeof r == 'string' ? r : saying(r as Node)).join('')
    : ''

test('a painted conversation is its rows, newest first, what it is doing under them', async () => {
  let talk = talking()
  talk.read(read(['a', 'b'], 0))
  talk.step({ task: 'T', lines: sent('c', 3), now: 'Thinking…' })
  let { beside: _, ...held } = talk.held()!
  let painted: Node | null = null
  let stop = mount(
    h(
      'main',
      null,
      h(Talk, {
        ...held,
        lines: drawnFrom(talk.held()!, talk.ent),
        e: talk.reader(),
        onChange: talk.change,
      }),
    ),
    { tags: {}, classes: {} } as never,
    (n) => painted = n,
  )
  await settle()
  let rows = rowsOf(painted).map(saying)
  stop()
  equal(rows.length, 4)
  equal(
    ['Thinking…', 'Said c', 'Said b', 'Said a'].map((s, i) =>
      rows[i].includes(s)
    ),
    [true, true, true, true],
  )
})

test('scrolling back reads the lines before those it holds, once', async () => {
  let talk = talking(), asked: object[] = []
  let fill = filling(talk, (q) => {
    asked.push(q)
    return Promise.resolve({ read: read(['a', 'b'], 0) })
  }, (e) => {
    throw e
  })
  talk.on(fill)
  talk.read(read(['c'], 2, { more: true }))
  // It holds fewer lines than it draws, so the earlier ones are read at once.
  await settle()
  equal(asked, [{ before: 3 }])
  equal(talk.held()!.lines.map((l) => l.id), ['a', 'b', 'c'])
  talk.more()
  await settle()
  equal(asked.length, 1)
})

test('a line sent as HTML is painted, and its folds open as the phone holds them', async () => {
  let talk = talking()
  let html = '<details data-disclosure="f"><summary>Ran it</summary>' +
    '<p>All &amp; done</p></details>'
  talk.read(read(['a'], 0, { lines: [{ id: 'a', seq: 1, html }] }))
  let View = () => {
    let [, again] = useState(0)
    useEffect(() => talk.on(() => again((n) => n + 1)), [])
    let { beside: _, ...held } = talk.held()!
    return h(Talk, {
      ...held,
      lines: drawnFrom(talk.held()!, talk.ent),
      e: talk.reader(),
      state: talk.ent,
      onChange: talk.change,
    })
  }
  let painted: Node | null = null
  let stop = mount(
    h('main', null, h(View)),
    { tags: {}, classes: {} } as never,
    (n) => painted = n,
  )
  await settle()
  let shut = rowsOf(painted).map(saying).join()
  talk.change(disclosed({ entity: { eid: 'f' } }, true))
  await settle()
  await settle()
  let open = rowsOf(painted).map(saying).join()
  stop()
  equal([shut.includes('Ran it'), shut.includes('All & done')], [true, false])
  equal(open.includes('All & done'), true)
})

test('what a lazy fold holds is read once it opens, and again after a read leaves it out', async () => {
  let talk = talking(), asked: object[] = [], failed = 0
  let answer = () => Promise.reject(new Error('no network')) as Promise<object>
  let fill = filling(
    talk,
    (q) => (asked.push(q), answer() as never),
    () => failed++,
  )
  talk.on(fill)
  let closed = read(['a'], 0, {
    lines: [{ id: 'a', seq: 1, html: '<p>a</p>' }],
  })
  talk.read(closed)
  await settle()
  equal(asked.length, 0)
  talk.unfold('a')
  await settle()
  equal([asked.length, failed], [1, 1])
  answer = () => Promise.resolve({ lines: sent('a', 1) })
  talk.unfold('a')
  await settle()
  equal([asked, talk.closed().length], [[{ line: 'a' }, { line: 'a' }], 0])
  talk.read(closed)
  await settle()
  equal([asked.length, talk.held()!.lines[0].uses], [3, ['a']])
})

test('a message waiting is a line of the conversation, until its own line comes', async () => {
  let talk = talking()
  let m = {
    request: 'r1',
    space: 'ada',
    to: 'operator' as const,
    say: 'And the bread?',
    files: [{
      uri: 'file:///soup.pdf',
      name: 'soup.pdf',
      type: 'application/pdf',
    }],
    at: 0,
  }
  let View = () => {
    let [, again] = useState(0)
    useEffect(() => talk.on(() => again((n) => n + 1)), [])
    let drawn = talk.drawn()
    if (!drawn) return null
    let { beside: _, ...held } = drawn.held
    return h(Talk, {
      ...held,
      lines: drawnFrom(drawn.held, talk.ent, drawn.files),
      e: talk.reader(),
      state: talk.ent,
      onChange: talk.change,
    })
  }
  let painted: Node | null = null
  let stop = mount(
    h('main', null, h(View)),
    { tags: {}, classes: {} } as never,
    (n) => painted = n,
  )
  let shown = async () => {
    await settle()
    await settle()
    return rowsOf(painted).map(saying).join('|')
  }
  // Waiting before anything was read, as at the start of a conversation.
  talk.sent([m], false)
  let said = await shown()
  equal(
    ['Waiting for the network', 'And the bread?'].map((s) => said.includes(s)),
    [true, true],
  )
  talk.read(read(['a'], 0))
  talk.sent([{ ...m, refused: 'Too big.' }])
  said = await shown()
  equal(
    ['Said a', 'And the bread?', 'Too big.', 'Try again', 'Delete', 'Sending…']
      .map((s) => said.includes(s)),
    [true, true, true, true, true, false],
  )
  talk.sent([m])
  equal((await shown()).includes('Sending…'), true)
  // Taken, it stays drawn until the store's line for it comes, once.
  talk.sent([])
  equal((await shown()).includes('And the bread?'), true)
  talk.step({
    task: 'T',
    now: '',
    lines: {
      ...sent(inputOf('r1'), 2),
      entries: [{
        entity: { eid: inputOf('r1') },
        entry: { session: 'T', seq: 2 },
        content: { body: 'And the bread?' },
      }],
    },
  })
  said = await shown()
  stop()
  equal(said.split('And the bread?').length, 2)
  equal(talk.drawn()!.held.lines.map((l) => l.id), ['a', inputOf('r1')])
})
