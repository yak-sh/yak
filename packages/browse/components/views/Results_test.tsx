/** @jsxImportSource react */
// A search is saved as a board where it is shown, and results show as a
// list, a table of chosen columns or a grid of cards.
import { test } from '@yaks/testing'
import '../../testing.ts'
import { assert, assertEquals } from '@std/assert'
import { act } from '@yaks/react/testing'
import type { Bundle } from '@yaks/graph'
import { applyLocal, cache, config, ent, owner } from '../../live.ts'
import { host, reader } from '../../host_testing.ts'
import { until } from '../../testing.ts'
import { uuid, vocab } from '../../types.ts'
import { webOrigin } from '../../hosting.ts'
import { labeled } from '@yaks/query'
import { offerPlaces } from '../offers.ts'
import { menu, route } from '../nav.tsx'
import { fields } from '../fields.tsx'
import '../../domain-host.tsx'

// Enter through the registry, as the app does (Board_test.tsx).
await import('../Entity.tsx')
let { BoardGrid, BoardTable, naming, saved, Saving } = await import(
  './Results.tsx'
)
let { Search, searchOpen } = await import('../Search.tsx')
let { AppSidebar } = await import('../places.tsx')
let { mount } = await import('../mount.ts')

let goal = (n: number): Bundle => ({
  entity: {
    eid: `eeee4047-0000-4000-8000-${String(n).padStart(12, '0')}`,
    num: n,
  },
  doc: { title: `goal ${n}` },
  goal: {},
  ...n == 1 ? { filed: { priority: 1 } } : {},
})
let goals = [1, 2, 3].map(goal)

// A page with a host that answers every read from `goals`, and a board.
let page = (comp: Record<string, unknown>) => {
  let prior = config.host
  config.host = 'browser.test'
  cache.value = {}
  let read = reader(goals)
  let wire = host(({ subscribe }) =>
    subscribe.endsWith('.count') ? { tally: { '': 3 } } : {
      bundles: read(subscribe),
    }
  )
  let board = uuid()
  applyLocal([
    { eid: board, name: 'entity', comp: { eid: board, num: 100 } },
    { eid: board, name: 'board', comp: { query: '.goal', ...comp } },
    { eid: board, name: 'doc', comp: { title: 'Goals' } },
  ])
  return {
    board,
    asked: () => wire.asked().map((a) => a.subscribe),
    free: () => {
      wire.free()
      cache.value = {}
      config.host = prior
    },
  }
}

// An event as a person's would arrive.
let fire = (el: Element, type: string, props: object = {}) =>
  act(() => {
    let ev = new el.ownerDocument!.defaultView!.Event(type, {
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(Object.assign(ev, props))
  })

let boards = () =>
  Object.keys(cache.value).map(ent).filter((e) => e.board && !e.num)
// A query as a person reads it: the graph keeps a query's components by id.
let read = (query: unknown) => labeled(String(query), vocab)

test("a search's name line saves it as a board, and says what it was saved as", async () => {
  let p = page({})
  naming.value = '.goal'
  let shown = mount(
    <Saving search={{ query: '.goal', view: 'Grid', columns: [] }} />,
  )
  try {
    let box = shown.root.querySelector('textarea')!
    assertEquals(box.getAttribute('placeholder'), 'Name this search (.goal)')
    box.value = 'My goals'
    await fire(box, 'input')
    await fire(box, 'keydown', { key: 'Enter' })
    let made = await until(() => boards()[0])
    assertEquals(read(made.board?.query), '.goal')
    assertEquals(made.board?.view, 'Grid')
    assertEquals(made.doc?.title, 'My goals')
    assertEquals(naming.value, null)
    assertEquals(saved.value?.eid, made.eid)
    await until(() => shown.root.textContent?.startsWith('Saved as'))
  } finally {
    shown.free()
    saved.value = null
    p.free()
  }
})

test("the palette saves its line from its button and from its link's menu", async () => {
  fields.set('search', '.goal')
  searchOpen.value = true
  let shown = mount(<Search open={() => {}} />)
  try {
    let link = shown.root.querySelector('a.Palette_Page')!
    await fire(link, 'contextmenu', { clientX: 1, clientY: 1 })
    let acts = menu.value?.acts ?? []
    assertEquals(acts.map((a) => a.label), ['save as a board'])
    await act(() => acts[0].run())
    assertEquals(naming.value, '.goal')
    assert(shown.root.querySelector('form[aria-label="Save search"]'))
    naming.value = null
    await fire(shown.root.querySelector('[aria-label="Save search"]')!, 'click')
    assertEquals(naming.value, '.goal')
  } finally {
    shown.free()
    menu.value = null
    naming.value = null
    searchOpen.value = false
    fields.set('search', '')
  }
})

test('a board shows its results as a grid of cards', async () => {
  let p = page({ view: 'Grid' })
  let shown = mount(<BoardGrid e={ent(p.board)} />)
  try {
    let titles = () =>
      [...shown.root.querySelectorAll('.Cards .Card .Card_Title')].map((t) =>
        t.textContent
      )
    await until(() => titles().length == 3)
    assertEquals(titles().toSorted(), ['goal 1', 'goal 2', 'goal 3'])
  } finally {
    shown.free()
    p.free()
  }
})

test("a board's table shows the columns it keeps, a choice is kept on the board, and a heading sorts in place", async () => {
  let p = page({ view: 'Table', columns: ['doc'] })
  let shown = mount(<BoardTable e={ent(p.board)} />)
  try {
    let heads = () =>
      [...shown.root.querySelectorAll('[role=columnheader]')].map((h) =>
        h.textContent
      )
    await until(() => heads().length > 0)
    assertEquals(heads(), ['id', 'doc'])
    let choices = [
      ...shown.root.querySelectorAll('[data-columns] [role=menuitemcheckbox]'),
    ]
    assertEquals(
      choices.map((c) => [c.textContent, c.getAttribute('aria-checked')]),
      [['✓ doc', 'true'], [' goal', 'false'], [' filed', 'false']],
    )
    await fire(choices[2], 'click')
    await until(() => ent(p.board).board?.columns?.length == 2)
    assertEquals(ent(p.board).board?.columns, ['doc', 'filed'])
    let at = route.value
    await fire(
      shown.root.querySelector('[role=columnheader] button.Table_Sort')!,
      'click',
    )
    await until(() => p.asked().some((l) => l.includes('.order')))
    assertEquals(route.value, at)
  } finally {
    shown.free()
    p.free()
  }
})

test('a search link dropped on the saved searches or the favorites saves it there', async () => {
  let p = page({})
  owner.value = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  offerPlaces({
    places: [{
      href: '/?page=searches',
      label: 'Saved searches',
      icon: [],
      page: { query: '.board *' },
    }],
  })
  let shown = mount(<AppSidebar />)
  let line = (name: string) =>
    [...shown.root.querySelectorAll('.SideNav_Link')].find((a) =>
      a.textContent == name
    )!
  let carrying = (url: string) => ({
    dataTransfer: {
      types: ['text/uri-list'],
      getData: (k: string) => k == 'text/uri-list' ? url : '',
    },
  })
  try {
    let at = `${webOrigin()}/?.goal&v=Grid`
    await fire(line('Saved searches'), 'dragover', carrying(at))
    assert(line('Saved searches').classList.contains('SideNav_Link-over'))
    await fire(line('Saved searches'), 'drop', carrying(at))
    assert(!line('Saved searches').classList.contains('SideNav_Link-over'))
    await fire(line('Favorites'), 'drop', carrying(`${webOrigin()}/?.task`))
    await fire(line('Favorites'), 'drop', carrying('https://else.test/?.x'))
    await until(() => boards().length == 2)
    let made = boards()
    assertEquals(
      made.map((b) => [read(b.board?.query), b.board?.view, !!b.favorite])
        .toSorted(),
      [['.goal', 'Grid', false], ['.task', 'List', true]],
    )
  } finally {
    shown.free()
    offerPlaces({})
    owner.value = undefined
    saved.value = null
    p.free()
  }
})
