/** @jsxImportSource react */
// A board's list is a window the reader grows by scrolling: the next page
// lands below the rows already shown, and those rows stay while it loads.
import { test } from '@yaks/testing'
import '../../testing.ts'
import { assertEquals } from '@std/assert'
import { act } from '@yaks/react/testing'
import type { Bundle } from '@yaks/graph'
import { applyLocal, cache, config, ent } from '../../live.ts'
import { host, reader } from '../../host_testing.ts'
import { entityPath } from '../../url.ts'
import { ranking } from '@yaks/project/views'
import { offerPlaces } from '../offers.ts'
import { until } from '../../testing.ts'
import { idOf, uuid } from '../../types.ts'

// Enter through the registry, as the app does (Board_test.tsx).
await import('../Entity.tsx')
let { BoardList, ListEntry, QueryList } = await import('./List.tsx')
let { mount } = await import('../mount.ts')

// Twelve tasks, newest last; the oldest was edited most recently.
let task = (n: number): Bundle => ({
  entity: {
    eid: `eeee4045-0000-4000-8000-${String(n).padStart(12, '0')}`,
    num: n,
  },
  doc: { title: `task ${n}` },
  task: {},
  created: { at: `2026-09-${String(n).padStart(2, '0')}T00:00:00Z` },
  ...n == 1 ? { updated: { at: '2026-09-26T00:00:00Z' } } : {},
})
let read = reader(Array.from({ length: 12 }, (_, i) => task(i + 1)))
let titles = (root: Element) =>
  [...root.querySelectorAll('.Row_Title')].map((n) => n.textContent)

test('a list grows by appending, and keeps its rows while it loads', async () => {
  let prior = config.host
  config.host = 'browser.test'
  cache.value = {}
  let wire = host()
  let board = uuid()
  applyLocal([
    { eid: board, name: 'entity', comp: { eid: board, num: 100 } },
    { eid: board, name: 'board', comp: { query: '.doc' } },
  ])
  let mounted = mount(<BoardList e={ent(board)} />)
  // The nth page the list asks for, and its answer as the server gives it.
  let pages = () => wire.asked().filter((a) => a.subscribe.includes('.limit'))
  let page = async (n: number) => {
    await until(() => pages().length >= n)
    let ask = pages()[n - 1]
    return () =>
      act(() => wire.say({ id: ask.id, bundles: read(ask.subscribe) }))
  }
  try {
    let first = await page(1)
    assertEquals(
      mounted.root.querySelector('[role=status]')?.textContent,
      'Loading…',
    )
    assertEquals(mounted.root.textContent?.includes('No results.'), false)
    await act(() => wire.say({ id: pages()[0].id, bundles: [] }))
    assertEquals(mounted.root.querySelector('[role=status]'), null)
    assertEquals(mounted.root.textContent, 'No results.')
    await first()
    assertEquals(mounted.root.querySelector('[role=status]'), null)
    let shown = titles(mounted.root)
    assertEquals(shown.length, 10)
    assertEquals(mounted.root.querySelector('.Rows_Kind'), null)
    assertEquals(
      mounted.root.querySelector('.Rows')?.classList.contains('Rows-ruled'),
      true,
    )
    let more = [...mounted.root.querySelectorAll('button')]
      .find((b) => /more/.test(b.textContent ?? ''))!
    assertEquals(more.textContent?.trim(), 'Load more')
    await act(() => more.click())
    let grown = await page(2)
    assertEquals(titles(mounted.root), shown)
    assertEquals(
      mounted.root.querySelector('[role=status]')?.textContent,
      'Loading more…',
    )
    await grown()
    assertEquals(mounted.root.querySelector('[role=status]'), null)
    assertEquals(titles(mounted.root).slice(0, 10), shown)
    assertEquals(titles(mounted.root).length, 12)
  } finally {
    mounted.free()
    wire.free()
    cache.value = {}
    config.host = prior
  }
})

test('a list of open tasks asks for them in the order to take them up', async () => {
  let prior = config.host
  config.host = 'browser.test'
  cache.value = {}
  let wire = host()
  offerPlaces({ ranking })
  let mounted = mount(<QueryList eid='tasks' query='.task.status=open' />)
  try {
    await until(() =>
      wire.asked().some((a) => a.subscribe.includes('.order=queue'))
    )
  } finally {
    mounted.free()
    wire.free()
    offerPlaces({})
    cache.value = {}
    config.host = prior
  }
})

// A session has no numbered handle. Its secondary text is part of the same
// navigable entry as its heading, and a native link can open it in a new tab.
let favoriteSession = uuid()
applyLocal([
  { eid: favoriteSession, name: 'entity', comp: { eid: favoriteSession } },
  { eid: favoriteSession, name: 'session', comp: {} },
  {
    eid: favoriteSession,
    name: 'doc',
    comp: { title: 'Investigating the problem' },
  },
  { eid: favoriteSession, name: 'brief', comp: { text: 'Found the cause' } },
  { eid: favoriteSession, name: 'favorite', comp: {} },
])

let favoriteEntry = ent(favoriteSession)
let favoriteHref = entityPath(idOf(favoriteEntry))
let favoriteMount = mount(<ListEntry e={favoriteEntry} />)
test('a favorite session opens from its whole entry, without a numbered handle', () => {
  let mounted = favoriteMount
  try {
    let brief = mounted.root.querySelector<HTMLElement>('.Rows_Link')!
    assertEquals(
      brief.closest('a')?.getAttribute('href'),
      favoriteHref,
    )
    assertEquals(mounted.root.querySelectorAll('a a').length, 0)
  } finally {
    mounted.free()
  }
})

let feedRead = reader([
  task(1),
  ...Array.from(
    { length: 20 },
    (_, i): Bundle => ({
      entity: {
        eid: `eeeee045-0000-4000-8000-${String(i + 20).padStart(12, '0')}`,
        num: i + 20,
      },
      doc: { body: 'newest comment' },
      comment: { target: task(1).entity.eid },
    }),
  ),
])
let feedPrior = config.host
config.host = 'browser.test'
cache.value = {}
let feedWire = host()
let feedMounted = mount(<QueryList eid='app-browse' query='.doc' />)
await until(() => feedWire.asked().some((a) => a.subscribe.includes('.limit')))
let feedAsk = feedWire.asked().find((a) => a.subscribe.includes('.limit'))!
await act(() =>
  feedWire.say({ id: feedAsk.id, bundles: feedRead(feedAsk.subscribe) })
)
let feedText = feedMounted.root.textContent
feedMounted.free()
feedWire.free()
cache.value = {}
config.host = feedPrior
test('home feed excludes comments before taking its first window', () => {
  assertEquals(feedText?.includes('task 1'), true)
  assertEquals(feedText?.includes('No results.'), false)
})

test('a board says when its walk was cut, as a list, a table and in columns', async () => {
  let prior = config.host
  config.host = 'browser.test'
  let { Board } = await import('./Board.tsx')
  let { BoardTable } = await import('./Results.tsx')
  try {
    for (
      let [Face, cut] of [[BoardList, 1], [BoardTable, 1], [Board, 1], [
        Board,
        0,
      ]] as const
    ) {
      cache.value = {}
      let board = uuid(), project = uuid()
      let wire = host((a) =>
        a.subscribe.includes('.tally=') ? { tally: {} } : {
          bundles: cut && a.subscribe.includes('[cut]')
            ? [{ entity: { eid: project } }]
            : [],
        }
      )
      applyLocal([
        { eid: board, name: 'entity', comp: { eid: board, num: 100 } },
        {
          eid: board,
          name: 'board',
          comp: { query: `.filed.project->${project}` },
        },
      ])
      let mounted = mount(<Face e={ent(board)} />)
      let says = () =>
        !!mounted.root.textContent?.includes('Some results are missing')
      try {
        await until(() =>
          wire.asked().some((a) => a.subscribe.includes('[cut]'))
        )
        if (cut) await until(says)
        else await act(() => {})
        assertEquals(says(), !!cut)
      } finally {
        mounted.free()
        wire.free()
      }
    }
  } finally {
    cache.value = {}
    config.host = prior
  }
})
