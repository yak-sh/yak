// Whom a preview link's ticket still admits, as whom, and which draft it
// shows.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  admits,
  door,
  type Holding,
  seeding,
  shows,
  type Ticket,
  viewer,
} from './preview.ts'

let ticket: Ticket = {
  app: 'a1',
  space: 's1',
  person: 'ada',
  of: 'd1',
}
let holding: Holding = {
  space: { eid: 's1', slug: 'ada', trashed: null },
  app: { slug: 'menu', followed: null, trashed: null },
  role: 'editor',
}
let at = { host: 'ada.yaks.app', app: 'menu' }

test("a preview shows the chat widget without opening the writer's conversation", () => {
  let open = (path: string, method = 'GET') =>
    door({ path, method, reads: false, waiting: false })
  assertEquals(open('/api/operator-chat.js').to, 'api')
  for (let method of ['GET', 'POST']) {
    assertEquals(open('/api/operator/chat', method).to, 'nothing')
  }
})

test('a preview asks the released app’s router for every door, known here or not', () => {
  for (let at of ['/env', '/drafts', '/pay/references/ready', '/added-later']) {
    assertEquals(
      door({ path: '/api' + at, method: 'GET', reads: false, waiting: false }),
      { to: 'api', door: at },
    )
  }
})

test('a ticket opens its link only where it was sealed, for a writer', () => {
  let cases: [string, Partial<Ticket>, Partial<Holding>, object, boolean][] = [
    ['as sealed', {}, {}, {}, true],
    ['another space', { space: 's2' }, {}, {}, false],
    ['another host', {}, {}, { host: 'bob.yaks.app' }, false],
    ['another slug', {}, {}, { app: 'soup' }, false],
    ['a reader', {}, { role: 'viewer' }, {}, false],
    ['nobody there', {}, { role: null }, {}, false],
    ['app trashed', {}, { app: { ...holding.app, trashed: {} } }, {}, false],
    [
      'space trashed',
      {},
      { space: { ...holding.space, trashed: {} } },
      {},
      false,
    ],
    ['naming no draft', { of: undefined }, {}, {}, false],
    ['screen still paired', { screen: 'tv' }, {}, { paired: 'ada' }, true],
    ['screen unpaired', { screen: 'tv' }, {}, { paired: null }, false],
    [
      'screen paired to another',
      { screen: 'tv' },
      {},
      { paired: 'bob' },
      false,
    ],
  ]
  for (let [name, t, h, a, want] of cases) {
    assertEquals(
      admits({ ...ticket, ...t }, { ...holding, ...h }, { ...at, ...a }),
      want,
      name,
    )
  }
})

test('a link carries standing but no person or browser claims', () => {
  let as = {
    person: null,
    guest: true as const,
    role: 'owner' as const,
    via: 'link',
    browsers: [],
  }
  assertEquals(viewer(ticket, 'owner', true, 'link'), as)
  assertEquals(viewer(ticket, 'owner', false, 'link'), {
    ...as,
    role: 'viewer',
  })
  assertEquals(viewer({ ...ticket, screen: 'tv' }, 'owner', true, 'link'), {
    ...as,
    role: 'viewer',
  })
})

test('a ticket shows the draft it names, none once that draft is closed', () => {
  let drafts = [{ eid: 'd1', by: 'ada' }, { eid: 'd0', by: null }]
  assertEquals(shows(ticket, drafts)?.eid, 'd1')
  assertEquals(shows({ ...ticket, of: 'gone' }, drafts), null)
})

test('a release seeds from the files that moved since the last one', () => {
  let files = { 'seed.json': 'a2', 'seed/more.json': 'b', 'page.js': 'c2' }
  let before = { 'seed.json': 'a', 'seed/more.json': 'b', 'page.js': 'c' }
  assertEquals(seeding(files, before), ['seed.json'])
  assertEquals(seeding(files, files), [])
  assertEquals(seeding(files, null), ['seed.json', 'seed/more.json'])
})
