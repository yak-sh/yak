import { clock, equal, test } from '@yaks/testing'
import { type Destination, jump, ranked } from './jump.ts'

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
  equal(hits, [guide, top])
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

test('quoted phrases stay whole and unquoted phrases outrank scattered and partial matches', async () => {
  let time = clock()
  let rows: Destination[] = []
  let links = [
    'Updates',
    'Updates for all',
    'All updates',
    'All',
    'Small updates',
    'All updatesDaily',
  ]
    .map((title) => ({ ...page, title, href: '/' + title }))
  let chat = { ...task, subtitle: 'Read \x01all updates\x02 today' }
  let search = jump([
    { list: () => links },
    {
      find: (q) => {
        equal(q, query)
        return Promise.resolve([chat])
      },
    },
  ], time)()
  let query = '"all updates"'
  let run = async () => {
    let done = search(query, new AbortController().signal, (all) => rows = all)
    await time.advance(500)
    await done
    return rows.map((d) => d.title)
  }
  equal(await run(), ['All updates', chat.title])
  query = 'all updates'
  equal(await run(), [
    'All updates',
    chat.title,
    'All updatesDaily',
    'Updates for all',
    'Updates',
    'All',
    'Small updates',
  ])
})

test('choices boost current links on reopening, without disclosing old permissions', () => {
  let now = new Date('2026-12-16').getTime()
  let choose = (link: Destination, q: string, days = 0) => ({
    href: link.href,
    q,
    at: new Date(now - days * 86400000).toISOString(),
  })
  let guide = { ...page, title: 'Notes guide' }
  let first = { ...top, title: 'Notes app' }
  let choices = [
    choose(first, 'notes'),
    choose(first, 'notes'),
    choose(guide, 'guide'),
    choose(task, 'notes'),
  ]
  let hits = (q: string) => ranked(q, [guide, first], { choices, now })
  equal(hits(''), [first, guide])
  choices.push(choose(guide, 'notes'))
  equal(hits('notes'), [first, guide])
  choices.push(choose(guide, 'guide'), choose(guide, 'guide'))
  equal(hits(''), [guide, first])
  equal(hits('note'), [first, guide])
  choices.splice(
    0,
    choices.length,
    choose(guide, '', 90),
    choose(guide, '', 90),
    choose(first, ''),
  )
  equal(hits(''), [first, guide])
})

test('a shared action prefers a named space, the open space, then the most used space', async () => {
  let invite = (title: string, slug: string): Destination => ({
    title: 'Invite someone',
    href: '/' + slug + '/invite',
    group: 'Action',
    subtitle: title,
    space: { title, slug },
    family: 'invite',
  })
  let here = invite('Home', 'home')
  let there = invite('Loved First', 'loved')
  let elsewhere = { ...task, space: there.space }
  let open = (current?: string) =>
    jump(
      [
        { list: () => [here, there, elsewhere] },
      ],
      undefined,
      {
        current: () => current,
        choices: () =>
          Promise.resolve([{
            href: task.href,
            q: 'minutes',
            at: new Date().toISOString(),
          }]),
      },
    )()
  let results: Destination[] = []
  let find = async (q: string, current?: string) => {
    await open(current)(
      q,
      new AbortController().signal,
      (hits) => results = hits,
    )
    return results
  }
  equal(await find('invite'), [there])
  equal(await find('invite', 'home'), [here])
  equal(await find('invite loved first', 'home'), [there])
})

test('shortcuts stay together above the ranked content matches', () => {
  let full = { ...task, title: 'Notes', fullText: true }
  equal(ranked('notes', [full, page, top]), [top, page, full])
})
