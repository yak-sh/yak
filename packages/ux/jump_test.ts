import { clock, equal, test } from '@yaks/testing'
import { type Destination, jump } from './jump.ts'

let top = { title: 'Notes', href: '/notes', group: 'App' }
let page = { title: 'Take notes', href: '/help', group: 'Docs' }
let task = { title: 'File minutes', href: '/meeting', group: 'Task' }

test('a page description enriches its shortcut in place and is searchable', async () => {
  let shortcut = { ...page, group: 'On this page' }
  let guide = { ...page, subtitle: 'Capture decisions during meetings' }
  let search = jump([
    { list: () => [shortcut, top] },
    { list: () => Promise.resolve([guide]) },
  ])()
  let hits: Destination[] = []
  let find = (q: string) =>
    search(q, new AbortController().signal, (rows) => hits = rows)
  let opening = find('')
  equal(hits, [shortcut, top])
  await opening
  equal(hits, [guide, top])
  await find('notes decisions')
  equal(hits, [guide])
})

test('listed links appear immediately, names win over mentions and a full-text hit keeps its place', async () => {
  let time = clock()
  let search = jump([
    { list: () => [page, { ...top, title: 'Read notes' }] },
    { list: () => Promise.resolve([top]) },
    { find: () => Promise.resolve([task]) },
  ], time)()
  let rows: Destination[] = []
  let done = search('notes', new AbortController().signal, (all) => rows = all)
  equal(rows.map((d) => d.href), ['/help', '/notes'])
  await time.advance(500)
  await done
  equal(rows, [top, page, task])
})

test('a cancelled query skips remote reads, and reopening renews the visible links', async () => {
  let time = clock(), lists = 0, calls: string[] = []
  let open = jump([
    { list: () => ++lists == 1 ? [page] : [] },
    {
      find: (q) => {
        calls.push(q)
        return Promise.resolve({ rows: [task], partial: true })
      },
    },
  ], time)
  let search = open()
  let rows: Destination[] = []
  let show = (all: Destination[]) => rows = all
  let first = new AbortController(), second = new AbortController()
  let old = search('no', first.signal, show)
  first.abort()
  await old
  let next = search('docs notes', second.signal, show)
  equal(rows, [page])
  await time.advance(500)
  equal(await next, 'partial')
  equal(rows, [page, task])
  equal(calls, ['docs notes'])
  await open()('', second.signal, show)
  equal(rows, [])
})
